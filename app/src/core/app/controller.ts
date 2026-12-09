// The app's one live link: builds a Session over BLE or Demo, wires it into the store, and is the
// only path the UI uses to send motion (04-APP §5.1, §6). Framework-free.
import { effect, signal } from '@preact/signals-core';
import { Session } from '../link/session';
import { checkRaw, type RawCheck } from './console';
import { logFileName, TelemetryLog } from './telemetryLog';
import { autoLabel, resultText } from './auto';
import type { Behaviour, Command } from '../protocol/codec';
import { VirtualMule } from '../sim/virtualMule';
import type { TruthSource } from '../map/truth';
import type { SceneSource } from '../scene/pose';
import { toSessionSettings, SPEED_VMAX, type Settings } from '../state/settings';
import { createStore, type Store } from '../state/store';
import { SimTransport } from '../transport/sim';
import type { Transport } from '../transport/types';
import { WebBluetoothTransport } from '../transport/webBluetooth';
import { hapticFor, vibrate as defaultVibrate, type Buzz } from '../platform/haptics';
import {
  MacroRecorder,
  makeMacro,
  MAX_MACROS,
  newId,
  nextName,
  parseMacro,
  shareJson,
  type Macro,
} from './macro';
import {
  PrecisePlayer,
  TimedPlayer,
  type MacroEnd,
  type MacroPort,
  type Player,
} from './macroPlayer';

export type LinkKind = 'ble' | 'demo';

/** Demo transport, a stop hook for the simulator's timers, its world for the Map and its pose for 3D. */
export interface DemoSim {
  transport: Transport;
  stop(): void;
  truth?: TruthSource;
  scene?: SceneSource;
}

export interface ControllerOptions {
  store?: Store;
  makeBle?: () => Transport;
  makeDemo?: () => DemoSim;
  vibrate?: (pattern: Buzz) => void;
  /** Clock for the E-STOP buzz dedupe (tests). */
  now?: () => number;
}

export const ESTOP_BUZZ_MS = 200;
/** The hub's `E ESTOP` echo of an app E-STOP lands within this; it does not buzz twice. */
export const ESTOP_ECHO_MS = 1000;

/** Commands a Generic button may send (`Controller.command`). */
export type OneShot = Extract<Command, { c: '?' | 'B' | 'S' | 'Z' | 'L' | 'G' }>;

/** Why a macro ended, in words (its end toast). */
const MACRO_REASONS: Record<string, string> = {
  aborted: 'aborted',
  stick: 'you took the controls. Driving by hand always wins',
  stopped: 'E-STOP',
  link: 'link lost',
  refused: 'the link refused a step',
  timeout: 'a step timed out',
  blocked: 'blocked by an obstacle',
  grab_empty: 'the claw closed on nothing',
  grab_timeout: 'the claw timed out',
  lift_stall: 'the lift stalled',
  missing_lift: 'no lift on this build',
  missing_claw: 'no claw on this build',
  missing_drive: 'no drive on this build',
};

function clock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export type LogView = { mode: 'idle' } | LogRunning | LogDone;
export interface LogRunning {
  mode: 'logging';
  startedAt: number;
  rows: number;
}
export interface LogDone {
  mode: 'done';
  rows: number;
  /** From Record to the last row. */
  ms: number;
  file: string;
}

export class Controller {
  readonly store: Store;
  /** Which kind of link the current session uses; null before the first connect. */
  readonly kind = signal<LinkKind | null>(null);
  /** Demo only: the simulator's real arena, drawn under the Map when Truth is on. */
  readonly truth = signal<TruthSource | null>(null);
  /** Demo only: the simulator itself, which Drive's 3D view follows. */
  readonly scene = signal<SceneSource | null>(null);
  session: Session | null = null;
  private stopSim: (() => void) | null = null;
  /**
   * Set by any E-STOP (app, tilt, button). Any `D` ends the hub's ESTOP, so after a stop the stick
   * and the tilt pad send nothing (not even `D 0 0` on release) until a new touch.
   */
  private estopLatch = false;
  /**
   * Counts stops (app E-STOP or the hub's mode going to ESTOP). A held control (jog, lift drag)
   * takes the count as a token on press and sends nothing more once it has moved on.
   */
  private stops = 0;
  private readonly makeBle: () => Transport;
  private readonly makeDemo: () => DemoSim;
  private readonly vibrate: (pattern: Buzz) => void;
  private readonly now: () => number;
  private lastEstopBuzz = -Infinity;
  /** Set when the stick was touched during a run: the hub's `aborted` is then the stick's doing. */
  private stickAborted: string | null = null;
  /** The macro being recorded, or played (04-APP §5.4). Never both. */
  private recorder: MacroRecorder | null = null;
  private player: Player | null = null;
  /** The behaviour a precise macro started: its result is the macro's, not a toast of its own. */
  private macroBehaviour: string | null = null;
  /** The telemetry log being recorded, or the last one finished (04-APP §5.2 Log). */
  private tlog: TelemetryLog | null = null;
  /** What the Sensors screen shows of the telemetry log. */
  readonly log = signal<LogView>({ mode: 'idle' });

  constructor(opts: ControllerOptions = {}) {
    this.store = opts.store ?? createStore();
    this.makeBle = opts.makeBle ?? (() => new WebBluetoothTransport());
    this.makeDemo =
      opts.makeDemo ??
      (() => {
        const mule = new VirtualMule().start();
        return {
          transport: new SimTransport(mule),
          stop: () => mule.stop(),
          truth: mule,
          scene: mule,
        };
      });
    const buzz = opts.vibrate ?? defaultVibrate;
    this.now = opts.now ?? (() => Date.now());
    this.vibrate = (p) => {
      if (this.store.settings.peek().haptics) buzz(p);
    };
    // One buzz per hub event that has a pattern (04-APP §7). Each line is its own batch, so the
    // newest event is the only new one.
    let seen = this.store.events.peek().at(-1);
    effect(() => {
      const last = this.store.events.value.at(-1);
      if (!last || last === seen) return;
      seen = last;
      const p = hapticFor(last.code);
      if (!p) return;
      if (last.code === 'ESTOP' && this.now() - this.lastEstopBuzz < ESTOP_ECHO_MS) return;
      this.vibrate(p);
    });
    // Behaviour results as toasts (04-APP §5.4, §7; E-02).
    let seenResult = this.store.events.peek().at(-1);
    effect(() => {
      const last = this.store.events.value.at(-1);
      if (!last || last === seenResult) return;
      seenResult = last;
      if (last.code !== 'AUTO_DONE' && last.code !== 'AUTO_FAIL') return;
      const name = last.kv.name ?? '';
      if (name === this.macroBehaviour) {
        this.macroBehaviour = null;
        return;
      }
      const r = this.store.behaviour.peek().results[name];
      const label = autoLabel(name);
      if (last.code === 'AUTO_FAIL' && last.kv.reason === 'aborted' && this.stickAborted === name)
        this.store.toast(
          `${label} aborted: you took the stick. Driving by hand always wins.`,
          'warn',
        );
      else if (r) this.store.toast(`${label}: ${resultText(r)}`, r.ok ? 'ok' : 'warn');
      this.stickAborted = null;
    });
    let was = this.store.estop.peek().on;
    effect(() => {
      const on = this.store.estop.value.on;
      if (on && !was) {
        this.estopLatch = true;
        this.stops++;
        this.player?.abort('stopped', true);
        this.stopRecording('E-STOP');
      }
      was = on;
    });
    // Macros: hub events and telemetry feed the player and the recorder; a link that leaves
    // `ready` ends both. Registered after the result toasts, so a precise step's result is skipped.
    let seenMacroEvent = this.store.events.peek().at(-1);
    effect(() => {
      const last = this.store.events.value.at(-1);
      if (!last || last === seenMacroEvent) return;
      seenMacroEvent = last;
      if (last.code === 'ZEROED') this.recorder?.zeroed();
      this.player?.onEvent(last.code, last.kv);
      this.syncStep();
    });
    effect(() => {
      const t = this.store.telemetry.value;
      if (!t) return;
      this.recorder?.sample(t);
      this.player?.onTelemetry(t);
      this.syncStep();
    });
    effect(() => {
      if (this.store.link.value === 'ready') return;
      this.player?.abort('link', true);
      this.stopRecording('link lost');
    });
    // Telemetry log: every T line, the events between them, and link changes as app notes.
    let seenLogEvent = this.store.events.peek().at(-1);
    effect(() => {
      const last = this.store.events.value.at(-1);
      if (!last || last === seenLogEvent) return;
      seenLogEvent = last;
      if (this.logging()) this.tlog?.event(last.raw);
    });
    effect(() => {
      const t = this.store.telemetry.value;
      if (!t || !this.logging() || !this.tlog) return;
      if (!this.tlog.sample(t.kv, this.now())) this.stopLog('30 min or 36,000 rows reached');
      else this.log.value = { ...(this.log.peek() as LogRunning), rows: this.tlog.rows.length };
    });
    let linkWas = this.store.link.peek();
    effect(() => {
      const s = this.store.link.value;
      if (s === linkWas) return;
      linkWas = s;
      if (this.logging()) this.tlog?.event(`link ${s}`);
    });
  }

  /** User tap on "Connect MULE" or "Reconnect". Reuses a lost BLE session (same device). */
  async connectBle(): Promise<void> {
    if (this.kind.value !== 'ble' || !this.session) await this.open('ble', this.makeBle());
    await this.session?.connect();
  }

  /** User tap on "Try Demo mode". */
  async startDemo(): Promise<void> {
    await this.close();
    const sim = this.makeDemo();
    await this.open('demo', sim.transport);
    this.stopSim = () => sim.stop();
    this.truth.value = sim.truth ?? null;
    this.scene.value = sim.scene ?? null;
    await this.session?.connect();
  }

  async disconnect(): Promise<void> {
    await this.close();
  }

  /** E-STOP: banner first, then `X` on the priority lane, then a long buzz. Works in any state. */
  estop(): void {
    this.estopLatch = true;
    this.stickAborted = null;
    this.stops++;
    this.store.markEstop('app');
    this.session?.queue.estop();
    this.lastEstopBuzz = this.now();
    this.vibrate(ESTOP_BUZZ_MS);
  }

  /** A new touch on the stick or the tilt pad is fresh intent: it ends the E-STOP latch. */
  stickPressed(): void {
    this.estopLatch = false;
    this.humanTakes();
  }

  /** True when a Start may be sent: the link is ready, nothing runs and no macro records or plays. */
  canStartAuto(): boolean {
    return (
      !!this.session?.ready &&
      !this.store.behaviour.peek().name &&
      this.store.macroRun.peek().mode === 'idle'
    );
  }

  /** Start a behaviour (`A NAME [args]`). Refused unless ready and nothing else runs. */
  auto(name: Behaviour, args?: (string | number)[]): boolean {
    if (name === 'STOP' || !this.canStartAuto()) return false;
    return !!this.session?.queue.send({ c: 'A', name, args });
  }

  /** Zero odometry (`Z`) and start a new map; the hub's `E ZEROED` clears it too. */
  zero(): boolean {
    if (!this.session?.ready) return false;
    if (!this.session.queue.send({ c: 'Z' })) return false;
    this.store.map.clear();
    this.store.mapChanged();
    return true;
  }

  /** Wipe the app's map (path, hits, scans); the hub is not told. A toast offers Undo. */
  clearMap(): void {
    const snap = this.store.map.clear();
    this.store.mapChanged();
    this.store.toast('Map cleared', 'info', {
      label: 'Undo',
      run: () => {
        this.store.map.restore(snap);
        this.store.mapChanged();
      },
    });
  }

  /** Abort the running behaviour (`A STOP`). */
  abortAuto(): boolean {
    this.stickAborted = null;
    if (!this.session?.ready) return false;
    return this.session.queue.send({ c: 'A', name: 'STOP' });
  }

  /**
   * A hub config key from the Auto screen: saved (so every connect replays it after `I`) and sent
   * now when the link is ready. The hub's `K` reply is what the screen shows.
   */
  setConfig(key: string, value: number | string): boolean {
    const cfg = this.store.settings.peek().config;
    this.store.updateSettings({ config: { ...cfg, [key]: value } });
    if (!this.session?.ready) return false;
    return this.session.queue.send({ c: 'C', key, value });
  }

  /** Joystick output. Dropped unless the session is ready (motion controls are disabled). */
  drive(s: number, t: number): boolean {
    // Only a new touch (stickPressed) ends the latch: a thumb or a tilt passing through centre
    // while still down is not fresh intent.
    if (this.estopLatch) return false;
    if (!this.session?.ready) return false;
    if (s !== 0 || t !== 0) this.humanTakes();
    // The hub aborts a running behaviour on the first non-zero `D` (02 §3): say why when it does.
    const running = this.store.behaviour.peek().name;
    if (running && running !== this.macroBehaviour && (s !== 0 || t !== 0))
      this.stickAborted = running;
    return this.recorded({ c: 'D', s, t }, this.session.queue.drive(s, t));
  }

  /** A token for a held control: pass it back to `held` / `jogStop` on each later send. */
  hold(): number {
    return this.stops;
  }

  /** True while no stop has happened since `token` was taken. */
  held(token: number): boolean {
    return token === this.stops;
  }

  /** Lift to `p` % (`L p`), clamped 0…100. A press is fresh intent; a drag passes its token. */
  lift(p: number, token?: number): boolean {
    if (token !== undefined && !this.held(token)) return false;
    if (!this.session?.ready || !Number.isFinite(p)) return false;
    this.humanTakes();
    const cmd: Command = { c: 'L', p: Math.round(Math.min(100, Math.max(0, p))) };
    return this.recorded(cmd, this.session.queue.send(cmd));
  }

  /** Jog press (`J v`). Returns the hold token for `jogStop`, or null if nothing was sent. */
  jog(v: number): number | null {
    if (!this.session?.ready) return null;
    this.humanTakes();
    const cmd: Command = { c: 'J', v: Math.round(Math.min(100, Math.max(-100, v))) };
    const ok = this.recorded(cmd, this.session.queue.send(cmd));
    return ok ? this.stops : null;
  }

  /**
   * Jog release (`J 0`). Sends nothing if a stop happened since the press: any lift command ends
   * the hub's ESTOP, so a release after a stop must stay silent (like the stick's latch).
   */
  jogStop(token: number | null): boolean {
    if (token === null || !this.held(token) || !this.session?.ready) return false;
    return this.recorded({ c: 'J', v: 0 }, this.session.queue.send({ c: 'J', v: 0 }));
  }

  /** Claw: Open, Close (grab) or Free (`G O|C|F`). */
  claw(mode: 'O' | 'C' | 'F'): boolean {
    if (!this.session?.ready) return false;
    this.humanTakes();
    return this.recorded({ c: 'G', mode }, this.session.queue.send({ c: 'G', mode }));
  }

  // -------------------------------------------------------------------------------------------
  // Macros (04-APP §5.4)

  /** Start recording what the human's controls send. Needs a ready link and nothing running. */
  startRecording(): boolean {
    if (!this.canStartAuto()) return false;
    if (this.store.macros.peek().length >= MAX_MACROS) {
      this.store.toast(`The library holds ${MAX_MACROS} macros: delete one first`, 'warn');
      return false;
    }
    this.recorder = new MacroRecorder(this.now);
    this.store.macroRun.value = { mode: 'recording', startedAt: this.now(), steps: 0 };
    return true;
  }

  /** Stop recording and save the macro (Undo on the toast). `why` names an automatic stop. */
  stopRecording(why?: string): Macro | null {
    const rec = this.recorder;
    if (!rec) return null;
    this.recorder = null;
    this.store.macroRun.value = { mode: 'idle' };
    const r = rec.finish();
    const lead = why ? `Recording stopped (${why}). ` : '';
    if (!r.steps.length) {
      this.store.toast(`${lead}Nothing was recorded.`, 'info');
      return null;
    }
    const list = this.store.macros.peek();
    const m = makeMacro(r, nextName(list), this.store.identity.peek()?.build ?? '', this.now());
    this.store.saveMacros([m, ...list]);
    this.store.toast(`${lead}Saved ${m.name}.`, why ? 'warn' : 'ok', {
      label: 'Undo',
      run: () => this.store.saveMacros(this.store.macros.peek().filter((x) => x.id !== m.id)),
    });
    return m;
  }

  /** Play a saved macro: timed (as recorded) or precise (MOVE/TURN steps). Same rule as Start. */
  playMacro(id: string, precise = false): boolean {
    const m = this.store.macros.peek().find((x) => x.id === id);
    if (!m || !this.canStartAuto() || !this.session) return false;
    if (precise ? !m.precise.length : !m.steps.length) return false;
    const token = this.stops;
    const port: MacroPort = {
      ok: () => this.held(token) && !!this.session?.ready,
      send: (cmd) => {
        const q = this.session?.queue;
        if (!q) return false;
        if (cmd.c === 'A' && cmd.name !== 'STOP') this.macroBehaviour = cmd.name;
        return cmd.c === 'D' ? q.drive(cmd.s, cmd.t) : q.send(cmd);
      },
    };
    const startedAt = this.now();
    const onEnd = (e: MacroEnd) => {
      this.player = null;
      this.store.macroRun.value = { mode: 'idle' };
      this.macroEnded(m.name, e, this.now() - startedAt);
    };
    this.macroBehaviour = null;
    const p = precise
      ? new PrecisePlayer(m.precise, port, onEnd)
      : new TimedPlayer(m.steps, port, onEnd, this.now);
    this.player = p;
    this.store.macroRun.value = {
      mode: 'playing',
      id,
      name: m.name,
      precise,
      startedAt,
      of: precise ? m.precise.length : (m.steps.at(-1)?.[0] ?? 0),
      step: 0,
    };
    p.start();
    return true;
  }

  /** The Abort button on the macro banner: stop what the macro set moving. */
  abortMacro(): void {
    this.player?.abort('aborted');
  }

  renameMacro(id: string, name: string): boolean {
    const list = this.store.macros.peek();
    const clean = name.replace(/\s+/g, ' ').trim();
    const next = parseMacro({ ...list.find((x) => x.id === id), name: clean });
    if (!next.ok || !list.some((x) => x.id === id)) return false;
    this.store.saveMacros(list.map((x) => (x.id === id ? { ...x, name: next.macro.name } : x)));
    return true;
  }

  /** Delete with an Undo toast that puts it back where it was. */
  deleteMacro(id: string): void {
    const list = this.store.macros.peek();
    const i = list.findIndex((x) => x.id === id);
    const m = list[i];
    if (!m) return;
    this.store.saveMacros(list.filter((x) => x.id !== id));
    this.store.toast(`Deleted ${m.name}`, 'info', {
      label: 'Undo',
      run: () => {
        const now = this.store.macros.peek().slice();
        now.splice(Math.min(i, now.length), 0, m);
        this.store.saveMacros(now);
      },
    });
  }

  /** Add a shared macro (JSON text). Returns the reason when it is refused. */
  importMacro(text: string): { ok: true; macro: Macro } | { ok: false; reason: string } {
    const p = parseMacro(text, this.now());
    if (!p.ok) return p;
    const list = this.store.macros.peek();
    if (list.length >= MAX_MACROS)
      return { ok: false, reason: `the library holds ${MAX_MACROS} macros` };
    const macro = { ...p.macro, id: newId(this.now()) };
    this.store.saveMacros([macro, ...list]);
    this.store.toast(`Imported ${macro.name}`, 'ok');
    return { ok: true, macro };
  }

  /** The shared JSON of a saved macro. */
  macroJson(id: string): string | null {
    const m = this.store.macros.peek().find((x) => x.id === id);
    return m ? shareJson(m) : null;
  }

  // -------------------------------------------------------------------------------------------
  // Telemetry log (04-APP §5.2 "Log", T8.3)

  /** Start a new log; it replaces the last one. Runs across screens, drops and reconnects. */
  startLog(): void {
    this.tlog = new TelemetryLog(this.now());
    this.log.value = { mode: 'logging', startedAt: this.now(), rows: 0 };
  }

  /** Stop the log and keep it to share. `why` names an automatic stop. */
  stopLog(why?: string): void {
    const log = this.tlog;
    if (!log || !this.logging()) return;
    log.finish(this.now());
    const rows = log.rows.length;
    const build = this.store.identity.peek()?.build ?? '';
    this.log.value = rows
      ? {
          mode: 'done',
          rows,
          ms: log.rows.at(-1)?.ms ?? 0,
          file: logFileName(build, log.startedAt),
        }
      : { mode: 'idle' };
    if (!rows) {
      this.tlog = null;
      this.store.toast('Nothing was logged: no telemetry arrived.', 'info');
    } else if (why)
      this.store.toast(
        `Log stopped (${why}). ${rows.toLocaleString('en')} rows ready to share.`,
        'warn',
      );
  }

  /** The finished log as CSV, or null while recording or with nothing logged. */
  logCsv(): string | null {
    return this.log.peek().mode === 'done' ? (this.tlog?.toCsv() ?? null) : null;
  }

  private logging(): boolean {
    return this.log.peek().mode === 'logging';
  }

  /** A human control was used: it wins over a playing macro. */
  private humanTakes(): void {
    this.player?.abort('stick', true);
  }

  /** Record a sent human command; a full recording stops itself. */
  private recorded(cmd: Command, sent: boolean): boolean {
    if (sent && this.recorder) {
      if (!this.recorder.record(cmd)) this.stopRecording('10 min or 3,000 steps reached');
      else this.syncStep();
    }
    return sent;
  }

  /** Mirror the recorder's step count or the precise player's step into `macroRun`. */
  private syncStep(): void {
    const r = this.store.macroRun.peek();
    if (r.mode === 'recording' && this.recorder && r.steps !== this.recorder.steps.length)
      this.store.macroRun.value = { ...r, steps: this.recorder.steps.length };
    else if (r.mode === 'playing' && r.precise && this.player && r.step !== this.player.index)
      this.store.macroRun.value = { ...r, step: this.player.index };
  }

  private macroEnded(name: string, e: MacroEnd, ms: number): void {
    if (e.ok) {
      this.store.toast(`${name}: done in ${clock(ms)}`, 'ok');
      return;
    }
    const why = MACRO_REASONS[e.reason ?? ''] ?? e.reason ?? 'stopped';
    this.store.toast(`${name} stopped: ${why}.`, e.reason === 'aborted' ? 'info' : 'warn');
  }

  /**
   * One command from a Generic profile button (04-APP §12). Refused unless ready. Only one-shot
   * commands: the stick (`D`), E-STOP (`X`) and behaviours (`A`) keep their own paths and latches.
   */
  command(cmd: OneShot): boolean {
    if (!this.session?.ready) return false;
    if (cmd.c === 'Z') return this.zero();
    return this.session.queue.send(cmd);
  }

  /**
   * Collision guard on/off (`C guard`). Live only: not saved, so every connect starts with the
   * hub's default (guard on).
   */
  setGuard(on: boolean): boolean {
    if (!this.session?.ready) return false;
    return this.session.queue.send({ c: 'C', key: 'guard', value: on ? 1 : 0 });
  }

  /**
   * A line typed in the Console. `X` is the E-STOP. `?` goes whenever the link is up; anything
   * else waits for `ready`, like every motion control. A refused line is logged with its reason.
   */
  sendRaw(input: string): RawCheck {
    const r = checkRaw(input);
    if (!r.ok) {
      if (input.trim()) this.store.reject(input.trim(), r.reason);
      return r;
    }
    if (r.line === 'X') {
      this.estop();
      return r;
    }
    const q = this.session?.queue;
    let reason: string | null = null;
    if (!q?.isRunning) reason = 'no link: connect or try Demo first';
    else if (r.line !== '?' && !this.session?.ready) reason = 'link not ready';
    else if (!q.sendLine(r.line + '\n')) reason = 'no link: connect or try Demo first';
    if (reason) {
      this.store.reject(r.line, reason);
      return { ok: false, reason };
    }
    return r;
  }

  /**
   * Change settings (saved at once). Rate and speed act on the hub now when the link is ready,
   * and every connect replays them after `I` (04-APP §5.6).
   */
  setSettings(patch: Partial<Settings>): void {
    const before = this.store.settings.peek();
    this.store.updateSettings(patch);
    this.sendLive(before);
  }

  resetSettings(): void {
    const before = this.store.settings.peek();
    this.store.resetSettings();
    this.sendLive(before);
  }

  private sendLive(before: Settings): void {
    const now = this.store.settings.peek();
    if (!this.session?.ready) return;
    const q = this.session.queue;
    if (now.hz !== before.hz) q.send({ c: 'C', key: 'hz', value: now.hz });
    if (now.speed !== before.speed) q.send({ c: 'C', key: 'vmax', value: SPEED_VMAX[now.speed] });
  }

  async startProgram(): Promise<void> {
    await this.session?.startProgram();
  }

  async stopProgram(): Promise<void> {
    if (this.session?.ready) this.session.queue.estop(); // stop motors before the program dies
    await this.session?.transport.stopProgram();
  }

  private async close(): Promise<void> {
    const s = this.session;
    if (s && s.state !== 'idle') await s.disconnect();
    this.stopSim?.();
    this.stopSim = null;
    this.truth.value = null;
    this.scene.value = null;
  }

  private async open(kind: LinkKind, transport: Transport): Promise<void> {
    await this.close();
    const session = new Session(transport, {
      settings: () => toSessionSettings(this.store.settings.peek()),
    });
    this.session = session;
    this.kind.value = kind;
    // The old session was closed (awaited) above and emits nothing more, so one attach per session is safe.
    this.store.attach(session);
    session.onSent((l) => {
      if (this.logging()) this.tlog?.sentLine(l);
    });
  }
}
