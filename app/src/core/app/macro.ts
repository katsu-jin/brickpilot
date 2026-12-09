// Macros (04-APP §5.4, roadmap P2): recorded human input with timing, its precise MOVE/TURN
// form, and the `studio-macro` JSON used for storage and sharing. Framework-free.
import { checkLine, type Command } from '../protocol/codec';

export const MACRO_KIND = 'studio-macro';
export const MACRO_VERSION = 1;
export const MACROS_KEY = 'studio.macros.v1';
/** Caps that keep 30 macros well inside localStorage. */
export const MAX_STEPS = 3000;
export const MAX_MS = 10 * 60 * 1000;
export const MAX_MACROS = 30;
export const MAX_NAME = 24;
/** A new `D` is recorded when s or t moved by this much, or after `D_REFRESH_MS`. */
export const D_STEP = 3;
export const D_REFRESH_MS = 250;
/** Path simplification tolerance and the smallest moves kept in the precise form. */
export const RDP_MM = 30;
export const MIN_MOVE_MM = 10;
export const MIN_TURN_DEG = 3;
export const MOVE_LIMIT = 3000;

/** `[ms since the start, SP1 line]`. */
export type Step = [number, string];

export interface Macro {
  kind: typeof MACRO_KIND;
  v: typeof MACRO_VERSION;
  /** Local id (not shared; a fresh one is made on import). */
  id: string;
  name: string;
  build: string;
  /** ms since the epoch. */
  created: number;
  /** Timed replay: what the human sent, when. */
  steps: Step[];
  /** Precise replay: `A MOVE` / `A TURN` / `L` / `G`, one after the other. */
  precise: string[];
}

/** What the macro system is doing now. */
export type MacroRun =
  | { mode: 'idle' }
  | { mode: 'recording'; startedAt: number; steps: number }
  | {
      mode: 'playing';
      id: string;
      name: string;
      precise: boolean;
      startedAt: number;
      /** ms (timed) or steps (precise). */
      of: number;
      step: number;
    };

export type Parsed = { ok: true; macro: Macro } | { ok: false; reason: string };

const TIMED = /^(D -?\d{1,3} -?\d{1,3}|L \d{1,3}|J -?\d{1,3}|G [OCF]|S)$/;
const PRECISE = /^(A MOVE -?\d{1,4}|A TURN -?\d{1,3}|L \d{1,3}|G [OCF])$/;

/** SP1 line → command, or null when it is not a valid macro line of that kind. */
export function lineCommand(line: string, kind: 'timed' | 'precise'): Command | null {
  if (typeof line !== 'string' || !(kind === 'timed' ? TIMED : PRECISE).test(line)) return null;
  try {
    checkLine(line + '\n');
  } catch {
    return null;
  }
  const [c, a, b] = line.split(' ');
  const n = (s: string | undefined) => Number(s);
  const within = (v: number, lim: number) => Math.abs(v) <= lim;
  switch (c) {
    case 'D':
      return within(n(a), 100) && within(n(b), 100) ? { c: 'D', s: n(a), t: n(b) } : null;
    case 'L':
      return n(a) <= 100 ? { c: 'L', p: n(a) } : null;
    case 'J':
      return within(n(a), 100) ? { c: 'J', v: n(a) } : null;
    case 'G':
      return { c: 'G', mode: a as 'O' | 'C' | 'F' };
    case 'S':
      return { c: 'S' };
    case 'A':
      if (a === 'MOVE' && within(n(b), MOVE_LIMIT)) return { c: 'A', name: 'MOVE', args: [n(b)] };
      if (a === 'TURN' && within(n(b), 720)) return { c: 'A', name: 'TURN', args: [n(b)] };
      return null;
    default:
      return null;
  }
}

/** The line a recorded command becomes (only the kinds a macro holds). */
export function commandLine(cmd: Command): string | null {
  switch (cmd.c) {
    case 'D':
      return `D ${Math.round(cmd.s)} ${Math.round(cmd.t)}`;
    case 'L':
      return `L ${Math.round(cmd.p)}`;
    case 'J':
      return `J ${Math.round(cmd.v)}`;
    case 'G':
      return `G ${cmd.mode}`;
    case 'S':
      return 'S';
    default:
      return null;
  }
}

let idSeq = 0;
export function newId(now = Date.now()): string {
  return `m${now.toString(36)}${(idSeq++).toString(36)}`;
}

export function cleanName(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const s = name.replace(/\s+/g, ' ').trim();
  const printable = [...s].every((ch) => ch >= ' ' && ch !== '\u007f');
  return s && s.length <= MAX_NAME && printable ? s : null;
}

/** Duration of the timed form in ms. */
export function macroMs(m: Pick<Macro, 'steps'>): number {
  return m.steps.length ? (m.steps.at(-1)?.[0] ?? 0) : 0;
}

/**
 * Check a macro from JSON text or an object (storage, a shared file, pasted text). Every line is
 * checked against the SP1 codec and the macro's allowed commands; the reason says what is wrong.
 */
export function parseMacro(input: unknown, now = Date.now()): Parsed {
  let o: unknown = input;
  if (typeof input === 'string') {
    try {
      o = JSON.parse(input);
    } catch {
      return { ok: false, reason: 'not JSON' };
    }
  }
  if (!o || typeof o !== 'object') return { ok: false, reason: 'not a macro' };
  const m = o as Record<string, unknown>;
  if (m.kind !== MACRO_KIND) return { ok: false, reason: 'not a studio-macro file' };
  if (m.v !== MACRO_VERSION) return { ok: false, reason: `macro version ${String(m.v)} is not 1` };
  const name = cleanName(m.name);
  if (!name) return { ok: false, reason: `name must be 1–${MAX_NAME} characters` };
  const build = typeof m.build === 'string' && /^[\x21-\x7e]{0,16}$/.test(m.build) ? m.build : '';
  if (!Array.isArray(m.steps)) return { ok: false, reason: 'steps missing' };
  if (m.steps.length > MAX_STEPS) return { ok: false, reason: `more than ${MAX_STEPS} steps` };
  const steps: Step[] = [];
  let last = 0;
  for (const [i, s] of m.steps.entries()) {
    if (!Array.isArray(s) || s.length !== 2)
      return { ok: false, reason: `step ${i + 1} is not [ms, line]` };
    const [ms, line] = s as [unknown, unknown];
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < last || ms > MAX_MS)
      return { ok: false, reason: `step ${i + 1}: time must rise, 0…${MAX_MS / 1000} s` };
    if (typeof line !== 'string' || !lineCommand(line, 'timed'))
      return { ok: false, reason: `step ${i + 1}: "${String(line).slice(0, 16)}" is not allowed` };
    steps.push([ms, line]);
    last = ms;
  }
  const rawPrecise = m.precise ?? [];
  if (!Array.isArray(rawPrecise) || rawPrecise.length > MAX_STEPS)
    return { ok: false, reason: 'precise steps are not a list' };
  const precise: string[] = [];
  for (const [i, line] of rawPrecise.entries()) {
    if (typeof line !== 'string' || !lineCommand(line, 'precise'))
      return {
        ok: false,
        reason: `precise step ${i + 1}: "${String(line).slice(0, 16)}" is not allowed`,
      };
    precise.push(line);
  }
  if (!steps.length && !precise.length) return { ok: false, reason: 'the macro has no steps' };
  const created = typeof m.created === 'number' && Number.isFinite(m.created) ? m.created : now;
  const id = typeof m.id === 'string' && /^[a-z0-9]{1,24}$/.test(m.id) ? m.id : newId(now);
  return {
    ok: true,
    macro: { kind: MACRO_KIND, v: MACRO_VERSION, id, name, build, created, steps, precise },
  };
}

/** Shared form: the macro without its local id. */
export function shareJson(m: Macro): string {
  const rest: Partial<Macro> = { ...m };
  delete rest.id;
  return JSON.stringify(rest);
}

export function shareFileName(m: Macro): string {
  const slug =
    m.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'macro';
  return `${slug}.macro.json`;
}

/** Load the library, dropping anything that no longer parses. */
export function loadMacros(raw: string | null): Macro[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const out: Macro[] = [];
    for (const item of list.slice(0, MAX_MACROS)) {
      const p = parseMacro(item);
      if (p.ok) out.push(p.macro);
    }
    return out;
  } catch {
    return [];
  }
}

/** "Macro N": the first number not already used. */
export function nextName(list: readonly Pick<Macro, 'name'>[]): string {
  const used = new Set(list.map((m) => m.name));
  let n = list.length + 1;
  while (used.has(`Macro ${n}`)) n++;
  return `Macro ${n}`;
}

// ---------------------------------------------------------------------------------------------
// Recording

/** One odometry sample: mm, mm, deg clockwise (02 §4.3). */
export interface Pose {
  x: number;
  y: number;
  h: number;
}

/** A lift or claw step pinned to the trail index it happened at. */
interface Pin {
  at: number;
  line: string;
  /** A jog: its line is filled with the lift height measured once it settles. */
  jog?: boolean;
}

export interface Recording {
  steps: Step[];
  trail: Pose[];
  pins: Pin[];
}

export class MacroRecorder {
  readonly steps: Step[] = [];
  readonly trail: Pose[] = [];
  private readonly pins: Pin[] = [];
  private readonly t0: number;
  private lastD: { s: number; t: number; at: number } | null = null;
  /** After a Zero, new samples are mapped into the frame the recording started in. */
  private frame: Pose = { x: 0, y: 0, h: 0 };
  private rebasePending = false;
  private openJog: Pin | null = null;
  full = false;

  constructor(private readonly now: () => number) {
    this.t0 = now();
  }

  get elapsed(): number {
    return this.now() - this.t0;
  }

  /** A command the human's control actually sent. Returns false once the macro is full. */
  record(cmd: Command): boolean {
    if (this.full) return false;
    const line = commandLine(cmd);
    if (!line) return true;
    const at = this.elapsed;
    if (at > MAX_MS || this.steps.length >= MAX_STEPS) {
      this.full = true;
      return false;
    }
    if (cmd.c === 'D') {
      const p = this.lastD;
      const s = Math.round(cmd.s);
      const t = Math.round(cmd.t);
      if (p && p.s === s && p.t === t) return true;
      const zero = s === 0 && t === 0;
      if (
        p &&
        !zero &&
        Math.abs(p.s - s) < D_STEP &&
        Math.abs(p.t - t) < D_STEP &&
        at - p.at < D_REFRESH_MS
      )
        return true;
      this.lastD = { s, t, at };
    } else {
      this.openJog = null;
      const pin: Pin = { at: this.trail.length, line };
      if (cmd.c === 'J') {
        if (cmd.v === 0) {
          pin.jog = true;
          this.openJog = pin;
        } else pin.line = '';
      }
      if (pin.line) this.pins.push(pin);
    }
    this.steps.push([at, line]);
    return true;
  }

  /** A telemetry sample (pose and lift %). */
  sample(p: Partial<Pose> & { lp?: number | null }): void {
    if (typeof p.lp === 'number' && this.openJog) this.openJog.line = `L ${Math.round(p.lp)}`;
    if (typeof p.x !== 'number' || typeof p.y !== 'number' || typeof p.h !== 'number') return;
    if (this.rebasePending) {
      this.frame = this.trail.at(-1) ?? { x: 0, y: 0, h: 0 };
      this.rebasePending = false;
    }
    const f = this.frame;
    const r = (f.h * Math.PI) / 180;
    this.trail.push({
      x: f.x + p.x * Math.cos(r) - p.y * Math.sin(r),
      y: f.y + p.x * Math.sin(r) + p.y * Math.cos(r),
      h: wrap(f.h + p.h),
    });
  }

  /** The hub zeroed its odometry (`E ZEROED`): keep the trail continuous. */
  zeroed(): void {
    if (this.trail.length) this.rebasePending = true;
  }

  finish(): Recording {
    return {
      steps: this.steps.slice(),
      trail: this.trail.slice(),
      pins: this.pins.filter((p) => p.line.startsWith('L ') || p.line.startsWith('G ')),
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Precise conversion

/** Degrees into (-180, 180]. */
export function wrap(deg: number): number {
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return d;
}

const ORIGIN: Pose = { x: 0, y: 0, h: 0 };
const at = (trail: readonly Pose[], k: number): Pose => trail[k] ?? ORIGIN;

function segDist(p: Pose, a: Pose, b: Pose): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
}

/** Ramer–Douglas–Peucker over trail[i..j]: indices of the kept points (i and j included). */
export function simplify(trail: readonly Pose[], i: number, j: number, tol = RDP_MM): number[] {
  if (j <= i + 1) return j > i ? [i, j] : [i];
  let worst = -1;
  let far = -1;
  for (let k = i + 1; k < j; k++) {
    const d = segDist(at(trail, k), at(trail, i), at(trail, j));
    if (d > worst) {
      worst = d;
      far = k;
    }
  }
  if (worst <= tol) return [i, j];
  return [...simplify(trail, i, far, tol).slice(0, -1), ...simplify(trail, far, j, tol)];
}

type Op = { k: 'MOVE' | 'TURN'; v: number } | { k: 'LINE'; line: string };

function push(ops: Op[], op: Op): void {
  const last = ops[ops.length - 1];
  if (op.k === 'TURN' && last?.k === 'TURN') last.v = wrap(last.v + op.v);
  else if (op.k === 'MOVE' && last?.k === 'MOVE' && Math.sign(last.v) === Math.sign(op.v))
    last.v += op.v;
  else if (
    op.k === 'LINE' &&
    last?.k === 'LINE' &&
    last.line.startsWith('L ') &&
    op.line.startsWith('L ')
  )
    last.line = op.line; // a lift drag: only where it ended matters
  else ops.push({ ...op });
}

/**
 * The recording as precise steps: the pose trail simplified (RDP, `RDP_MM`), each segment as
 * TURN to face it (or its reverse when it was driven backwards) then MOVE, with lift and claw
 * steps pinned where they happened, facing the recorded heading there; a last TURN restores the
 * final heading. Tiny turns and moves are dropped; values fit `A MOVE` / `A TURN`.
 */
export function toPrecise(rec: Pick<Recording, 'trail' | 'pins'>): string[] {
  const { trail, pins } = rec;
  const ops: Op[] = [];
  if (trail.length) {
    let h = at(trail, 0).h;
    const faceTo = (target: number) => {
      const d = wrap(target - h);
      if (Math.abs(d) >= MIN_TURN_DEG) push(ops, { k: 'TURN', v: d });
      h = target;
    };
    const drive = (from: number, to: number) => {
      const keep = simplify(trail, from, to);
      for (let n = 1; n < keep.length; n++) {
        const ia = keep[n - 1] ?? 0;
        const ib = keep[n] ?? 0;
        const a = at(trail, ia);
        const b = at(trail, ib);
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len < MIN_MOVE_MM) continue;
        const bearing = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
        let facing = 0;
        for (let k = ia; k <= ib; k++)
          facing += Math.cos(((at(trail, k).h - bearing) * Math.PI) / 180);
        const back = facing < 0;
        faceTo(back ? wrap(bearing + 180) : bearing);
        push(ops, { k: 'MOVE', v: back ? -len : len });
      }
    };
    const last = trail.length - 1;
    let cur = 0;
    for (const pin of pins) {
      // The pose when the pin was sent: the last sample before it.
      const here = Math.max(0, Math.min(pin.at - 1, last));
      if (here > cur) {
        drive(cur, here);
        cur = here;
      }
      faceTo(at(trail, here).h);
      push(ops, { k: 'LINE', line: pin.line });
    }
    if (last > cur) drive(cur, last);
    faceTo(at(trail, last).h);
  } else for (const p of pins) push(ops, { k: 'LINE', line: p.line });

  const out: string[] = [];
  for (const op of ops) {
    if (op.k === 'LINE') out.push(op.line);
    else if (op.k === 'TURN') {
      const v = Math.round(wrap(op.v));
      if (Math.abs(v) >= MIN_TURN_DEG) out.push(`A TURN ${v}`);
    } else {
      let left = Math.round(op.v);
      while (Math.abs(left) >= MIN_MOVE_MM) {
        const chunk = Math.max(-MOVE_LIMIT, Math.min(MOVE_LIMIT, left));
        out.push(`A MOVE ${chunk}`);
        left -= chunk;
      }
    }
  }
  return out;
}

/** A finished recording as a library macro. */
export function makeMacro(rec: Recording, name: string, build: string, now = Date.now()): Macro {
  return {
    kind: MACRO_KIND,
    v: MACRO_VERSION,
    id: newId(now),
    name,
    build,
    created: now,
    steps: rec.steps,
    precise: toPrecise(rec),
  };
}
