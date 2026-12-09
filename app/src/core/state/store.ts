// App state as signals (04-APP §4.6). Uses @preact/signals-core: no framework in src/core/.
import { batch, signal } from '@preact/signals-core';
import type { HubEvent, HubLine, Identity, Telemetry } from '../protocol/codec';
import type { Session, SessionState } from '../link/session';
import type { AutoResult } from '../app/auto';
import { MapModel } from '../map/mapModel';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings';

export { DEFAULT_SETTINGS, type Settings } from './settings';
import { loadMacros, MACROS_KEY, MAX_MACROS, type Macro, type MacroRun } from '../app/macro';

export const HISTORY_SECONDS = 10;
export const MAX_EVENTS = 200;
export const MAX_CONSOLE = 500;
export const HISTORY_KEYS = ['d', 'r', 'v', 'w', 'p', 'q', 'lp', 'bat'] as const;
export type HistoryKey = (typeof HISTORY_KEYS)[number];
export const SETTINGS_KEY = 'studio.settings.v1';

/** Fixed-size ring of numbers; NaN marks "no reading". */
export class Ring {
  private buf: Float64Array;
  private start = 0;
  private len = 0;

  constructor(readonly capacity: number) {
    this.buf = new Float64Array(Math.max(1, capacity));
  }

  push(v: number): void {
    const cap = this.buf.length;
    this.buf[(this.start + this.len) % cap] = v;
    if (this.len < cap) this.len++;
    else this.start = (this.start + 1) % cap;
  }

  get length(): number {
    return this.len;
  }

  /** Oldest first. */
  values(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.len; i++)
      out.push(this.buf[(this.start + i) % this.buf.length] ?? NaN);
    return out;
  }
}

export interface StoredEvent {
  at: number;
  code: string;
  kv: Record<string, string>;
  raw: string;
}

export interface ConsoleLine {
  at: number;
  dir: 'in' | 'out';
  text: string;
  /** Repeats folded into this row (consecutive `H` or `D` sends); 1 when absent. */
  n?: number;
  /** Set when the line was never sent: why (shown struck through in the Console). */
  void?: string;
}

/** Sent commands whose consecutive repeats fold into one Console row (heartbeat, drive). */
const FOLDED = /^(H|D)\b/;

export interface BehaviourState {
  name: string | null;
  step: string | null;
  startedAt: number | null;
  lastResult: { name: string; ok: boolean; reason?: string; kv: Record<string, string> } | null;
  /** The last result of each behaviour, by SP1 name (the Auto screen's rows). */
  results: Record<string, AutoResult>;
}

export const MAX_TOASTS = 3;

export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'warn' | 'info';
  /** One button on the toast (e.g. Undo); tapping it runs this and dismisses the toast. */
  action?: { label: string; run: () => void };
}

export interface EstopState {
  on: boolean;
  src?: string;
}

/** The subset of localStorage the store uses (injectable for tests). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function loadSettings(storage: StorageLike | undefined): Settings {
  try {
    const raw = storage?.getItem(SETTINGS_KEY);
    return raw ? sanitizeSettings(JSON.parse(raw)) : { ...DEFAULT_SETTINGS, config: {} };
  } catch {
    return { ...DEFAULT_SETTINGS, config: {} };
  }
}

function loadMacrosFrom(storage: StorageLike | undefined): Macro[] {
  try {
    return loadMacros(storage?.getItem(MACROS_KEY) ?? null);
  } catch {
    return [];
  }
}

function histories(hz: number): Record<HistoryKey, Ring> {
  const cap = HISTORY_SECONDS * Math.max(1, hz);
  return Object.fromEntries(HISTORY_KEYS.map((k) => [k, new Ring(cap)])) as Record<
    HistoryKey,
    Ring
  >;
}

function capped<T>(list: T[], item: T, max: number): T[] {
  const next = list.length >= max ? list.slice(list.length - max + 1) : list.slice();
  next.push(item);
  return next;
}

export function createStore(opts: { storage?: StorageLike; now?: () => number } = {}) {
  const storage = opts.storage ?? defaultStorage();
  const now = opts.now ?? Date.now;
  const settings = signal<Settings>(loadSettings(storage));

  let toastSeq = 0;
  const map = new MapModel();
  map.sensorOffsetMm = settings.value.sensorOffsetMm;
  const store = {
    link: signal<SessionState>('idle'),
    /** Reconnect attempt `n` of `of` while lost. */
    reconnect: signal<{ n: number; of: number }>({ n: 0, of: 0 }),
    hubStatus: signal(0),
    identity: signal<Identity | null>(null),
    config: signal<Record<string, number | string>>({}),
    /** When each config key's latest `K` reply landed (from `now()`): the Settings receipts' time. */
    configAt: signal<Record<string, number>>({}),
    telemetry: signal<Telemetry | null>(null),
    /** Ring buffers (10 s at the telemetry rate). Read them when `historyTick` changes. */
    histories: histories(settings.value.hz),
    historyTick: signal(0),
    /** When the newest history sample was taken (`now()`), for placing event ticks on the traces. */
    lastSampleAt: 0,
    events: signal<StoredEvent[]>([]),
    /** Everything but telemetry, so 10 Hz `T` lines never push events out of the last 500. */
    consoleLines: signal<ConsoleLine[]>([]),
    /** Raw `T` lines, last 500 (the Console's Telemetry filter). */
    telemetryLines: signal<ConsoleLine[]>([]),
    behaviour: signal<BehaviourState>({
      name: null,
      step: null,
      startedAt: null,
      lastResult: null,
      results: {},
    }),
    /** Short notes over the bottom nav (04-APP §7), newest last. */
    toasts: signal<Toast[]>([]),
    estop: signal<EstopState>({ on: false }),
    settings,
    /** Saved macros, newest first (04-APP §5.4). Change them with `saveMacros`. */
    macros: signal<Macro[]>(loadMacrosFrom(storage)),
    /** Recording, playing, or neither (the banners and the Macros rows read it). */
    macroRun: signal<MacroRun>({ mode: 'idle' }),
    /** Path, obstacle hits and scans in odometry mm (04-APP §4.8). Redraw when `mapTick` changes. */
    map,
    mapTick: signal(0),

    /** Call after changing `map` outside `apply()` (clear, undo). */
    mapChanged(): void {
      store.mapTick.value++;
    },

    /** Merge, sanitize (clamps every field) and persist. */
    updateSettings(patch: Partial<Settings>): void {
      settings.value = sanitizeSettings({ ...settings.value, ...patch });
      map.sensorOffsetMm = settings.value.sensorOffsetMm;
      try {
        storage?.setItem(SETTINGS_KEY, JSON.stringify(settings.value));
      } catch {
        /* private mode / quota: keep the in-memory value */
      }
    },

    /** Replace the macro library (capped) and persist it. */
    saveMacros(list: Macro[]): void {
      store.macros.value = list.slice(0, MAX_MACROS);
      try {
        storage?.setItem(MACROS_KEY, JSON.stringify(store.macros.value));
      } catch {
        /* private mode / quota: keep the in-memory list */
      }
    },

    resetSettings(): void {
      store.updateSettings({ ...DEFAULT_SETTINGS, config: {} });
    },

    /** The user pressed E-STOP: show the banner before the hub's `E ESTOP` arrives. */
    markEstop(src = 'app'): void {
      store.estop.value = { on: true, src };
    },

    toast(text: string, tone: Toast['tone'] = 'info', action?: Toast['action']): number {
      const id = ++toastSeq;
      const t: Toast = action ? { id, text, tone, action } : { id, text, tone };
      store.toasts.value = capped(store.toasts.value, t, MAX_TOASTS);
      return id;
    },

    dismissToast(id: number): void {
      store.toasts.value = store.toasts.value.filter((t) => t.id !== id);
    },

    /** The link went down: a run the app can no longer see is over (the hub stops it, 02 §8). */
    clearRun(): void {
      const b = store.behaviour.value;
      if (b.name) store.behaviour.value = { ...b, name: null, step: null, startedAt: null };
    },

    /** Log a line sent to the hub. Consecutive `H` / `D` sends fold into one row with a count. */
    out(line: string): void {
      const text = line.replace(/\n$/, '');
      const list = store.consoleLines.value;
      const last = list[list.length - 1];
      const cmd = FOLDED.exec(text)?.[1];
      if (cmd && last && last.dir === 'out' && !last.void && FOLDED.exec(last.text)?.[1] === cmd) {
        store.consoleLines.value = [
          ...list.slice(0, -1),
          { at: now(), dir: 'out', text, n: (last.n ?? 1) + 1 },
        ];
        return;
      }
      store.consoleLines.value = capped(list, { at: now(), dir: 'out', text }, MAX_CONSOLE);
    },

    /** Log a line the Console refused to send, with the reason. */
    reject(line: string, reason: string): void {
      store.consoleLines.value = capped(
        store.consoleLines.value,
        { at: now(), dir: 'out', text: line.replace(/\n$/, ''), void: reason },
        MAX_CONSOLE,
      );
    },

    /** Fold one parsed hub line into the state. */
    apply(line: HubLine): void {
      batch(() => {
        const mapV = map.version;
        const ring = line.kind === 'telemetry' ? store.telemetryLines : store.consoleLines;
        ring.value = capped(ring.value, { at: now(), dir: 'in', text: line.raw }, MAX_CONSOLE);
        switch (line.kind) {
          case 'identity':
            store.identity.value = line;
            break;
          case 'config': {
            store.config.value = { ...store.config.value, ...line.values };
            const at = now();
            const stamped = { ...store.configAt.value };
            for (const k of Object.keys(line.values)) stamped[k] = at;
            store.configAt.value = stamped;
            const hz = line.values.hz;
            if (typeof hz === 'number' && hz > 0) {
              const cap = HISTORY_SECONDS * hz;
              if (store.histories.d.capacity !== cap) store.histories = histories(hz);
            }
            break;
          }
          case 'telemetry':
            applyTelemetry(line);
            break;
          case 'event':
            applyEvent(line);
            map.onEvent(line.code, line.kv);
            break;
          case 'radar':
            map.onRadar(line.h, line.d);
            break;
          default:
            break;
        }
        if (map.version !== mapV) store.mapTick.value++;
      });
    },

    /** Wire a session's state, status, lines and sends into this store. */
    attach(session: Session): void {
      const syncLink = (s: SessionState) => {
        batch(() => {
          store.link.value = s;
          if (s !== 'ready') store.clearRun();
          store.reconnect.value = { n: session.attempt, of: session.maxAttempts };
        });
      };
      syncLink(session.state);
      session.onState(syncLink);
      session.onStatus((f) => (store.hubStatus.value = f));
      session.onLine((l) => store.apply(l));
      session.onSent((l) => store.out(l));
    },
  };

  function applyTelemetry(t: Telemetry): void {
    store.telemetry.value = t;
    store.lastSampleAt = now();
    map.onTelemetry(t);
    const h = store.histories;
    const val = (v: number | null | undefined) => (typeof v === 'number' ? v : NaN);
    h.d.push(val(t.d));
    h.r.push(val(t.r));
    h.v.push(val(t.v));
    h.w.push(val(t.w));
    h.p.push(val(t.p));
    h.q.push(val(t.q));
    h.lp.push(val(t.lp));
    h.bat.push(val(t.bat));
    store.historyTick.value++;
    const b = store.behaviour.value;
    if (t.a && t.st !== undefined && (b.name !== t.a || b.step !== t.st))
      store.behaviour.value = { ...b, name: t.a, step: t.st };
    const e = store.estop.value;
    if (t.m === 'ESTOP' && !e.on) store.estop.value = { on: true, src: e.src };
    else if (t.m && t.m !== 'ESTOP' && e.on) store.estop.value = { on: false };
  }

  function applyEvent(e: HubEvent): void {
    store.events.value = capped(
      store.events.value,
      { at: now(), code: e.code, kv: e.kv, raw: e.raw },
      MAX_EVENTS,
    );
    const b = store.behaviour.value;
    switch (e.code) {
      case 'AUTO_START':
        store.behaviour.value = { ...b, name: e.kv.name ?? null, step: null, startedAt: now() };
        break;
      case 'AUTO_DONE':
      case 'AUTO_FAIL': {
        const name = e.kv.name ?? b.name ?? '';
        const ok = e.code === 'AUTO_DONE';
        const reason = ok ? undefined : e.kv.reason;
        const at = now();
        const ms = b.startedAt !== null && b.name === name ? at - b.startedAt : null;
        store.behaviour.value = {
          name: null,
          step: null,
          startedAt: null,
          lastResult: { name, ok, reason, kv: e.kv },
          results: { ...b.results, [name]: { name, ok, reason, kv: e.kv, at, ms } },
        };
        break;
      }
      case 'ESTOP':
        store.estop.value = { on: true, src: e.kv.src };
        break;
      case 'TILT':
        store.estop.value = { on: true, src: 'tilt' };
        break;
      default:
        break;
    }
  }

  return store;
}

export type Store = ReturnType<typeof createStore>;
