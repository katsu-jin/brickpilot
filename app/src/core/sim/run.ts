// Sim page runs (04-APP §5.7, T6.5): VirtualMule alone in an arena, driven in simulated time by a
// script, its SP1 output parsed and mapped as the app does, then judged by a check. Framework-free.
// Simulated time means 8× and Max never starve the watchdog: the run sends its own `H` every
// 250 sim-ms, as the app does in real time (02-PROTOCOL `H`).
import { MapModel } from '../map/mapModel';
import { parse, type HubEvent } from '../protocol/codec';
import { LineSplitter } from '../protocol/lineSplitter';
import { arenaBounds, toWorld, type ArenaSpec } from './arenas';
import { COLOR_X_MM, COLOR_Y_MM } from './geometry';
import { VirtualMule } from './virtualMule';
import { wrapf } from './behaviours';

export type RunKind = 'scan' | 'fetch' | 'line' | 'home' | 'script';

export const RUN_KINDS: { id: RunKind; label: string }[] = [
  { id: 'scan', label: 'Scan' },
  { id: 'fetch', label: 'Fetch' },
  { id: 'line', label: 'Line' },
  { id: 'home', label: 'Home' },
  { id: 'script', label: 'Drive script' },
];

/** Every run starts the same way: telemetry on, odometry zeroed at the start. */
const PRELUDE = ['C hz 20', 'Z'];

export const SCRIPTS: Record<Exclude<RunKind, 'script'>, string[]> = {
  scan: ['A SCAN', 'wait done'],
  fetch: ['A FETCH', 'wait done'],
  line: ['A LINE', 'wait done'],
  home: [
    'A MOVE 600',
    'wait done',
    'A TURN 120',
    'wait done',
    'A MOVE 400',
    'wait done',
    'A HOME',
    'wait done',
  ],
};

export const DEFAULT_DRIVE_SCRIPT = [
  '# SP1 lines; wait <ms>; wait done',
  'D 50 0',
  'wait 1500',
  'D 0 60',
  'wait 700',
  'D 50 0',
  'wait 1200',
  'S',
].join('\n');

/** Scan passes when its nearest is within this of the true nearest bearing. */
export const SCAN_TOL_DEG = 10;
export const HOME_TOL_MM = 50;
export const HOME_TOL_DEG = 10;
/** Fetch passes when the crate ends up this close to the start. */
export const FETCH_HOME_MM = 300;
/** A run that hasn't finished after this much simulated time fails. */
export const RUN_LIMIT_MS = 90_000;
const HEARTBEAT_MS = 250;
const TICK_MS = 10;
const LOG_CAP = 400;

type Step =
  { n: number; send: string } | { n: number; waitMs: number } | { n: number; waitDone: true };

/** Script text → steps, or the first bad line. Blank lines and `#` comments are skipped. */
export function parseScript(text: string): { steps: Step[] } | { error: string } {
  const steps: Step[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const s = (lines[i] ?? '').trim();
    if (!s || s.startsWith('#')) continue;
    const w = /^wait\s+(.*)$/i.exec(s);
    if (w) {
      const arg = (w[1] ?? '').trim();
      if (arg === 'done') steps.push({ n, waitDone: true });
      else if (/^\d+$/.test(arg) && +arg <= 60000) steps.push({ n, waitMs: +arg });
      else return { error: `line ${n}: wait takes ms (0–60000) or done` };
      continue;
    }
    if (!/^[A-Z]( |$)/.test(s)) return { error: `line ${n}: "${s}" is not an SP1 command` };
    if (s.length > 47) return { error: `line ${n}: longer than 47 characters` };
    if (!/^[\x20-\x7e]+$/.test(s)) return { error: `line ${n}: printable ASCII only` };
    steps.push({ n, send: s });
  }
  if (!steps.length) return { error: 'the script is empty' };
  return { steps };
}

type XY = [number, number];

/** What the page draws on the sheet where the run was judged (world mm). */
export type Mark =
  | {
      k: 'scan';
      from: XY;
      measured: XY;
      truth: XY;
      hMeasured: number;
      hTrue: number;
      dMeasured: number;
      dTrue: number;
    }
  | { k: 'ring'; at: XY; r: number }
  | { k: 'box'; at: XY; half: number };

export interface Verdict {
  pass: boolean;
  title: string;
  detail: string;
  marks: Mark[];
}

export interface LogLine {
  t: number;
  dir: 'in' | 'out';
  text: string;
}

export interface RunOptions {
  arena: ArenaSpec;
  kind: RunKind;
  /** The drive script (kind 'script'). */
  script?: string;
  /** VirtualMule's noise seed (default 1). */
  seed?: number;
  noise?: number;
}

/** One run: an arena, VirtualMule, a script and its check. */
export class SimRun {
  readonly mule: VirtualMule;
  readonly map = new MapModel();
  readonly events: HubEvent[] = [];
  readonly log: LogLine[] = [];
  readonly kind: RunKind;
  readonly bounds: [number, number, number, number];
  verdict: Verdict | null = null;
  /** The script's line running now (1-based, in the user's text for a drive script). */
  line = 0;

  private readonly steps: Step[];
  private readonly scriptError: string | null;
  private i = 0;
  private waitUntil = -1;
  private waitingDone = false;
  private lastSend = -Infinity;
  private doneEvent: HubEvent | null = null;
  private scanFrom: { x: number; y: number; h: number } | null = null;
  private readonly crates0: XY[];

  constructor(opts: RunOptions) {
    this.kind = opts.kind;
    this.bounds = arenaBounds(opts.arena);
    this.mule = new VirtualMule({
      world: toWorld(opts.arena),
      seed: opts.seed ?? 1,
      noise: opts.noise ?? 0.02,
    });
    this.crates0 = this.mule.world.crates.map((c) => [c.x, c.y]);
    const split = new LineSplitter((l) => this.onLine(l));
    this.mule.onOutput((b) => split.push(b));
    this.mule.hostConnected(true);
    const body =
      opts.kind === 'script'
        ? (opts.script ?? DEFAULT_DRIVE_SCRIPT)
        : SCRIPTS[opts.kind].join('\n');
    const parsed = parseScript(body);
    if ('error' in parsed) {
      this.steps = [];
      this.scriptError = parsed.error;
      this.verdict = { pass: false, title: 'Script error', detail: parsed.error, marks: [] };
    } else {
      this.scriptError = null;
      const pre = PRELUDE.map((send) => ({ n: 0, send }));
      this.steps = [...pre, ...parsed.steps];
    }
  }

  /** What it is doing now: the running behaviour's step, or the script line. */
  get doing(): string {
    const b = this.mule.beh;
    if (b?.step) return `${label(b.name)}: ${b.step.toLowerCase().replace(/_/g, ' ')}`;
    return this.kind === 'script' && this.line ? `script line ${this.line}` : 'starting';
  }

  /** Simulated ms since the run began. */
  get t(): number {
    return this.mule.t;
  }

  get done(): boolean {
    return this.verdict !== null;
  }

  /** Run `ms` of simulated time (or until the run ends). */
  step(ms: number): void {
    const end = this.t + ms;
    while (!this.done && this.t + TICK_MS <= end) {
      this.script();
      if (this.done) break;
      if (this.t - this.lastSend >= HEARTBEAT_MS) this.send('H');
      this.mule.tick();
      if (this.t >= RUN_LIMIT_MS)
        this.finish({
          pass: false,
          title: 'Fail',
          detail: `Timed out: the run was still going after ${RUN_LIMIT_MS / 1000} s.`,
          marks: [],
        });
    }
  }

  /** Run to the end (tests, Max speed). */
  runToEnd(): Verdict {
    while (!this.done) this.step(1000);
    return this.verdict as Verdict;
  }

  /** The page's Stop: end the run where it stands. */
  abort(): void {
    if (this.done) return;
    this.send('X');
    this.finish({ pass: false, title: 'Stopped', detail: 'You stopped the run.', marks: [] });
  }

  private send(s: string): void {
    this.mule.input(new TextEncoder().encode(s + '\n'));
    this.lastSend = this.t;
    if (s !== 'H') this.pushLog('out', s);
  }

  private pushLog(dir: 'in' | 'out', text: string): void {
    this.log.push({ t: this.t, dir, text });
    if (this.log.length > LOG_CAP) this.log.splice(0, this.log.length - LOG_CAP);
  }

  private onLine(raw: string): void {
    const l = parse(raw);
    if (l.kind !== 'telemetry') this.pushLog('in', raw);
    switch (l.kind) {
      case 'telemetry':
        this.map.onTelemetry(l);
        break;
      case 'radar':
        this.map.onRadar(l.h, l.d);
        break;
      case 'event':
        this.events.push(l);
        this.map.onEvent(l.code, l.kv);
        if (l.code === 'AUTO_START' && l.kv.name === 'SCAN') this.scanFrom = { ...this.mule.pose };
        if ((l.code === 'AUTO_DONE' || l.code === 'AUTO_FAIL') && this.waitingDone) {
          this.waitingDone = false;
          this.doneEvent = l;
        }
        break;
      default:
        break;
    }
  }

  /** Feed the script up to its next wait. */
  private script(): void {
    if (this.scriptError) return;
    if (this.waitingDone) return;
    if (this.waitUntil >= 0) {
      if (this.t < this.waitUntil) return;
      this.waitUntil = -1;
    }
    // A behaviour that failed ends the run at once: later steps would only run on a stopped robot.
    if (this.doneEvent?.code === 'AUTO_FAIL') return this.judge();
    while (this.i < this.steps.length) {
      const s = this.steps[this.i++] as Step;
      if (s.n) this.line = s.n;
      if ('send' in s) this.send(s.send);
      else if ('waitMs' in s) {
        this.waitUntil = this.t + s.waitMs;
        return;
      } else {
        this.doneEvent = null;
        this.waitingDone = true;
        return;
      }
    }
    this.judge();
  }

  private finish(v: Verdict): void {
    this.verdict = v;
  }

  private judge(): void {
    if (this.done) return;
    const ev = this.doneEvent;
    if (ev?.code === 'AUTO_FAIL') {
      const name = ev.kv.name ?? '';
      return this.finish({
        pass: false,
        title: 'Fail',
        detail: `${label(name)} failed: ${reasonWords(ev.kv.reason)}.`,
        // Where it gave up: a ring round the robot.
        marks: [{ k: 'ring', at: [this.mule.pose.x, this.mule.pose.y], r: 90 }],
      });
    }
    switch (this.kind) {
      case 'scan':
        return this.finish(this.checkScan(ev));
      case 'fetch':
        return this.finish(this.checkFetch());
      case 'line':
        return this.finish(this.checkLine(ev));
      case 'home':
        return this.finish(this.checkHome());
      case 'script':
        return this.finish(this.checkScript());
    }
  }

  private checkScan(ev: HubEvent | null): Verdict {
    const from = this.scanFrom;
    const h = Number(ev?.kv.min_h);
    const d = Number(ev?.kv.min_d);
    if (!from || !ev || !Number.isFinite(h) || !(d >= 0))
      return { pass: false, title: 'Fail', detail: 'Scan saw nothing in range.', marks: [] };
    const truth = trueNearest(this.mule, from);
    const zero = this.mule.odomOrigin;
    const hMeasured = wrapf(h + zero.h);
    const verdict = scanVerdict(hMeasured, d, truth);
    const sensorX = this.mule.sensorX();
    const at = (hd: number, dd: number): XY => {
      const r = (hd * Math.PI) / 180;
      const sx = from.x + sensorX * Math.cos(r);
      const sy = from.y + sensorX * Math.sin(r);
      return [sx + dd * Math.cos(r), sy + dd * Math.sin(r)];
    };
    return {
      ...verdict,
      marks: truth
        ? [
            {
              k: 'scan',
              from: [from.x, from.y],
              measured: at(hMeasured, d),
              truth: at(truth.h, truth.d),
              hMeasured,
              hTrue: truth.h,
              dMeasured: d,
              dTrue: truth.d,
            },
          ]
        : [],
    };
  }

  private checkFetch(): Verdict {
    const z = this.mule.odomOrigin;
    let best: { i: number; d: number } | null = null;
    this.mule.world.crates.forEach((c, i) => {
      const [x0, y0] = this.crates0[i] as XY;
      if (Math.hypot(c.x - x0, c.y - y0) < 100) return; // never moved
      const d = Math.hypot(c.x - z.x, c.y - z.y);
      if (!best || d < best.d) best = { i, d };
    });
    const b = best as { i: number; d: number } | null;
    const home: Mark = { k: 'ring', at: [z.x, z.y], r: FETCH_HOME_MM };
    if (!b) return { pass: false, title: 'Fail', detail: 'No crate moved.', marks: [home] };
    const c = this.mule.world.crates[b.i] as { x: number; y: number };
    const marks: Mark[] = [home, { k: 'box', at: [c.x, c.y], half: 30 }];
    return b.d <= FETCH_HOME_MM
      ? {
          pass: true,
          title: 'Pass',
          detail: `Fetch brought a crate home: ${Math.round(b.d)} mm from the start.`,
          marks,
        }
      : {
          pass: false,
          title: 'Fail',
          detail: `The crate ended ${Math.round(b.d)} mm from the start (limit ${FETCH_HOME_MM} mm).`,
          marks,
        };
  }

  private checkLine(ev: HubEvent | null): Verdict {
    const p = this.mule.pose;
    const r = (p.h * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const at: XY = [p.x + COLOR_X_MM * c - COLOR_Y_MM * s, p.y + COLOR_X_MM * s + COLOR_Y_MM * c];
    const want = String(this.mule.cfg.lcol);
    const under = this.mule.world.floorAt(at[0], at[1]).color;
    const marks: Mark[] = [{ k: 'ring', at, r: 40 }];
    if (ev?.kv.reason !== 'color')
      return {
        pass: false,
        title: 'Fail',
        detail: 'Line ended without reaching its colour.',
        marks,
      };
    return under === want
      ? { pass: true, title: 'Pass', detail: `Line stopped on ${colourWord(want)}.`, marks }
      : {
          pass: false,
          title: 'Fail',
          detail: `Line stopped on ${colourWord(under)}, not ${colourWord(want)}.`,
          marks,
        };
  }

  private checkHome(): Verdict {
    const z = this.mule.odomOrigin;
    const p = this.mule.pose;
    const d = Math.hypot(p.x - z.x, p.y - z.y);
    const dh = Math.abs(wrapf(p.h - z.h));
    const marks: Mark[] = [{ k: 'ring', at: [z.x, z.y], r: HOME_TOL_MM }];
    const pass = d <= HOME_TOL_MM && dh <= HOME_TOL_DEG;
    return {
      pass,
      title: pass ? 'Pass' : 'Fail',
      detail: pass
        ? `Home ended ${Math.round(d)} mm and ${Math.round(dh)}° from the start.`
        : `Home ended ${Math.round(d)} mm and ${Math.round(dh)}° from the start (limits ${HOME_TOL_MM} mm, ${HOME_TOL_DEG}°).`,
      marks,
    };
  }

  private checkScript(): Verdict {
    const p = this.mule.pose;
    const stop = this.events.find((e) => e.code === 'ESTOP');
    const [x1, y1, x2, y2] = this.bounds;
    const inside = p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2;
    const at: XY = [p.x, p.y];
    if (stop) return { pass: false, title: 'Fail', detail: 'The hub stopped (E-STOP).', marks: [] };
    if (!inside)
      return {
        pass: false,
        title: 'Fail',
        detail: 'MULE ended off the arena (past the table edge).',
        marks: [{ k: 'ring', at, r: 90 }],
      };
    return {
      pass: true,
      title: 'Pass',
      detail: `The script ran to its end in ${(this.t / 1000).toFixed(1)} s, on the arena.`,
      marks: [],
    };
  }
}

/** The true nearest wall or crate as the distance sensor would see it from a scan pose (1° steps). */
export function trueNearest(
  mule: VirtualMule,
  from: { x: number; y: number },
): { h: number; d: number; ranges: number[] } | null {
  const ranges: number[] = [];
  const sensorX = mule.sensorX();
  let best: { h: number; d: number } | null = null;
  for (let h = -179; h <= 180; h++) {
    const r = (h * Math.PI) / 180;
    const sx = from.x + sensorX * Math.cos(r);
    const sy = from.y + sensorX * Math.sin(r);
    const d = mule.world.raycast(sx, sy, h);
    ranges.push(d ?? Infinity);
    if (d !== null && (!best || d < best.d)) best = { h, d };
  }
  return best ? { ...best, ranges } : null;
}

/**
 * Scan's check: the measured nearest bearing within SCAN_TOL_DEG of the true nearest. A near-tie
 * (another object within 3 % of the true minimum along the measured bearing) also passes: the
 * sensor's noise may pick either.
 */
export function scanVerdict(
  hMeasured: number,
  dMeasured: number,
  truth: { h: number; d: number; ranges: number[] } | null,
): Omit<Verdict, 'marks'> {
  if (!truth) return { pass: false, title: 'Fail', detail: 'Nothing in the arena to find.' };
  const off = Math.abs(wrapf(hMeasured - truth.h));
  const idx = Math.round(wrapf(hMeasured)) + 179;
  const along = truth.ranges[((idx % 360) + 360) % 360] ?? Infinity;
  const tie = along <= truth.d * 1.03 + 5;
  const deg = (v: number) => `${Math.round(v) < 0 ? '−' : ''}${Math.abs(Math.round(v))}°`;
  const said = `nearest ${Math.round(dMeasured)} mm at ${deg(hMeasured)}; true ${Math.round(truth.d)} mm at ${deg(truth.h)}`;
  if (off <= SCAN_TOL_DEG)
    return { pass: true, title: 'Pass', detail: `Scan: ${said} (${Math.round(off)}° off).` };
  if (tie)
    return {
      pass: true,
      title: 'Pass',
      detail: `Scan: ${said}. A near-tie: the measured bearing is within 3 % of the true minimum.`,
    };
  return {
    pass: false,
    title: 'Fail',
    detail: `Scan: ${said}, ${Math.round(off)}° off (limit ${SCAN_TOL_DEG}°).`,
  };
}

function label(name: string): string {
  return name ? name[0] + name.slice(1).toLowerCase() : 'The behaviour';
}

/** A hub fail reason (02-PROTOCOL `AUTO_FAIL reason=`) in plain words. */
const REASONS: Record<string, string> = {
  blocked: 'something was in the way',
  empty: 'the claw closed on nothing',
  lost: 'it lost the line',
  nothing: 'no crate within 600 mm',
  prep: 'the lift or claw was not ready',
  timeout: 'it ran out of time',
  aborted: 'aborted',
};

function reasonWords(r: string | undefined): string {
  if (!r) return 'no reason given';
  if (r.startsWith('missing_')) return `this arena's MULE has no ${r.slice(8)}`;
  return REASONS[r] ?? r.replace(/_/g, ' ');
}

function colourWord(c: string): string {
  return c === 'NONE' ? 'nothing (off the edge)' : c.toLowerCase();
}
