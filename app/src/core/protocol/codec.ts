// SP1 codec (04-APP §4.3, 02-PROTOCOL §2–§4): typed commands → lines, hub lines → typed objects.

/** App → hub lines are at most 48 bytes including `\n` (02 §2). */
export const MAX_CMD_LINE = 48;

export const BEHAVIOURS = [
  'PICK',
  'DROP',
  'LINE',
  'SCAN',
  'HOME',
  'FETCH',
  'MOVE',
  'TURN',
  'CAL',
  'STOP',
] as const;
export type Behaviour = (typeof BEHAVIOURS)[number];

/** `c` is the command letter (the spec's `t` would clash with the drive's turn value). */
export type Command =
  | { c: '?' }
  | { c: 'H' }
  | { c: 'S' }
  | { c: 'X' }
  | { c: 'Z' }
  | { c: 'D'; s: number; t: number }
  | { c: 'L'; p: number }
  | { c: 'J'; v: number }
  | { c: 'G'; mode: 'O' | 'C' | 'F' }
  | { c: 'A'; name: Behaviour; args?: (string | number)[] }
  | { c: 'C'; key: string; value: string | number }
  | { c: 'B'; freq: number; ms: number }
  | { c: 'W'; text: string };

export class CodecError extends Error {
  override name = 'CodecError';
}

const TOKEN = /^[\x21-\x7e]+$/; // printable ASCII, no space

function int(name: string, v: number, lo: number, hi: number): string {
  if (!Number.isInteger(v) || v < lo || v > hi)
    throw new CodecError(`${name} must be an integer ${lo}…${hi}, got ${v}`);
  return String(v);
}

function token(name: string, v: string | number): string {
  if (typeof v === 'number') {
    if (!Number.isInteger(v)) throw new CodecError(`${name} must be an integer, got ${v}`);
    return String(v);
  }
  if (!TOKEN.test(v)) throw new CodecError(`${name} must be one printable ASCII token`);
  return v;
}

function body(cmd: Command): string {
  switch (cmd.c) {
    case '?':
    case 'H':
    case 'S':
    case 'X':
    case 'Z':
      return cmd.c;
    case 'D':
      return `D ${int('s', cmd.s, -100, 100)} ${int('t', cmd.t, -100, 100)}`;
    case 'L':
      return `L ${int('p', cmd.p, 0, 100)}`;
    case 'J':
      return `J ${int('v', cmd.v, -100, 100)}`;
    case 'G':
      if (!['O', 'C', 'F'].includes(cmd.mode)) throw new CodecError(`bad claw mode ${cmd.mode}`);
      return `G ${cmd.mode}`;
    case 'A': {
      if (!BEHAVIOURS.includes(cmd.name)) throw new CodecError(`unknown behaviour ${cmd.name}`);
      const args = (cmd.args ?? []).map((a, i) => token(`arg ${i}`, a));
      return ['A', cmd.name, ...args].join(' ');
    }
    case 'C':
      if (!/^[a-z]+$/.test(cmd.key)) throw new CodecError(`bad config key ${cmd.key}`);
      return `C ${cmd.key} ${token('value', cmd.value)}`;
    case 'B':
      return `B ${int('freq', cmd.freq, 100, 5000)} ${int('ms', cmd.ms, 10, 300)}`;
    case 'W': {
      const text = cmd.text.trim();
      if (!/^[\x20-\x7e]{1,12}$/.test(text))
        throw new CodecError('W text must be 1–12 printable ASCII characters');
      return `W ${text}`;
    }
  }
}

/** Encode one command as a line ending in `\n`. Throws CodecError on bad values or > 48 bytes. */
export function encode(cmd: Command): string {
  return checkLine(body(cmd) + '\n');
}

/** Validate a raw line (e.g. typed in the Console): ASCII, ends in `\n`, ≤ 48 bytes. */
export function checkLine(line: string): string {
  if (!line.endsWith('\n') || line.indexOf('\n') !== line.length - 1)
    throw new CodecError('a command is exactly one line ending in \\n');
  if (!/^[\x20-\x7e]+\n$/.test(line)) throw new CodecError('commands are printable ASCII');
  if (line.length > MAX_CMD_LINE)
    throw new CodecError(`line is ${line.length} bytes; the limit is ${MAX_CMD_LINE}`);
  return line;
}

// ---------------------------------------------------------------------------------------------
// Hub → app lines

export type KV = Record<string, string>;

interface Base {
  raw: string;
  /** Every key=value pair, known or not (shown in Sensors → Raw). */
  kv: KV;
}

export interface Identity extends Base {
  kind: 'identity';
  proto: number | null;
  build: string;
  ver: string;
  fw: string;
  name: string;
  /** port → device id (0 = empty). */
  ports: Record<string, number>;
  /** role → port, e.g. `{left: 'A'}`. */
  roles: Record<string, string>;
  caps: string[];
  /** actuator → `ok` | `fail` | `skip`. */
  cal: Record<string, string>;
}

export interface Config extends Base {
  kind: 'config';
  /** Integer-looking values become numbers. */
  values: Record<string, number | string>;
}

export interface Telemetry extends Base {
  kind: 'telemetry';
  t?: number;
  m?: string;
  /** Behaviour name; `-` → null. */
  a: string | null;
  st?: string;
  v?: number;
  w?: number;
  x?: number;
  y?: number;
  h?: number;
  /** mm; `-1` (no reading) → null. */
  d?: number | null;
  /** Floor colour; `-` (no sensor) → null. */
  c?: string | null;
  r?: number;
  p?: number;
  q?: number;
  /** %; `-1` (no lift) → null. */
  lp?: number | null;
  la?: number;
  g?: string;
  bat?: number;
  /** Flag letters; `-` → []. */
  f: string[];
}

export interface Radar extends Base {
  kind: 'radar';
  h?: number;
  d?: number | null;
}

export interface HubEvent extends Base {
  kind: 'event';
  code: string;
}

export interface Log {
  kind: 'log';
  raw: string;
  text: string;
}

export interface Unknown {
  kind: 'unknown';
  raw: string;
}

export type HubLine = Identity | Config | Telemetry | Radar | HubEvent | Log | Unknown;

/** Parse an SP1 integer; anything else → undefined. */
export function num(s: string | undefined): number | undefined {
  return s !== undefined && /^-?\d+$/.test(s) ? Number(s) : undefined;
}

/** Like num(), but `-1` (no reading) → null. */
function reading(s: string | undefined): number | null | undefined {
  const n = num(s);
  return n === -1 ? null : n;
}

function split(rest: string): { kv: KV; pos: string[] } {
  const kv: KV = {};
  const pos: string[] = [];
  for (const tok of rest.split(' ')) {
    if (!tok) continue;
    const eq = tok.indexOf('=');
    if (eq > 0) kv[tok.slice(0, eq)] = tok.slice(eq + 1);
    else pos.push(tok);
  }
  return { kv, pos };
}

/** `A:49,B:0` → `{A: '49', B: '0'}`. */
function pairs(s: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of (s ?? '').split(',')) {
    const i = p.indexOf(':');
    if (i > 0) out[p.slice(0, i)] = p.slice(i + 1);
  }
  return out;
}

function dash(s: string | undefined): string | null | undefined {
  return s === '-' ? null : s;
}

export function parse(line: string): HubLine {
  if (line.startsWith('#')) return { kind: 'log', raw: line, text: line.slice(1).trimStart() };
  const sp = line.indexOf(' ');
  const head = sp < 0 ? line : line.slice(0, sp);
  const { kv, pos } = split(sp < 0 ? '' : line.slice(sp + 1));
  const raw = line;
  switch (head) {
    case 'I': {
      const ports: Record<string, number> = {};
      for (const [k, v] of Object.entries(pairs(kv.ports))) ports[k] = num(v) ?? 0;
      return {
        kind: 'identity',
        raw,
        kv,
        proto: num(kv.proto) ?? null,
        build: kv.build ?? '',
        ver: kv.ver ?? '',
        fw: kv.fw ?? '',
        name: kv.name ?? '',
        ports,
        roles: pairs(kv.roles),
        caps: (kv.caps ?? '').split(',').filter((c) => c && c !== '-'),
        cal: pairs(kv.cal),
      };
    }
    case 'K': {
      const values: Record<string, number | string> = {};
      for (const [k, v] of Object.entries(kv)) values[k] = num(v) ?? v;
      return { kind: 'config', raw, kv, values };
    }
    case 'T':
      return {
        kind: 'telemetry',
        raw,
        kv,
        t: num(kv.t),
        m: kv.m,
        a: dash(kv.a) ?? null,
        st: kv.st,
        v: num(kv.v),
        w: num(kv.w),
        x: num(kv.x),
        y: num(kv.y),
        h: num(kv.h),
        d: reading(kv.d),
        c: dash(kv.c),
        r: num(kv.r),
        p: num(kv.p),
        q: num(kv.q),
        lp: reading(kv.lp),
        la: num(kv.la),
        g: kv.g,
        bat: num(kv.bat),
        f: kv.f === undefined || kv.f === '-' ? [] : kv.f.split(''),
      };
    case 'R':
      return { kind: 'radar', raw, kv, h: num(kv.h), d: reading(kv.d) };
    case 'E':
      if (pos[0]) return { kind: 'event', raw, kv, code: pos[0] };
      return { kind: 'unknown', raw };
    default:
      return { kind: 'unknown', raw };
  }
}
