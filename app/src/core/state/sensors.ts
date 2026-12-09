// Pure helpers for the Sensors screen (04-APP §5.2). Framework-free and unit-tested.
import type { Identity } from '../protocol/codec';

/** Device ids from `PUPDevice(port).info()["id"]` (09-REFERENCE). */
export const DEVICE_NAMES: Record<number, string> = {
  48: 'Medium motor',
  49: 'Large motor',
  61: 'Colour sensor',
  62: 'Distance sensor',
  63: 'Force sensor',
  64: 'Light matrix',
  65: 'Small motor',
};

export function deviceName(id: number | undefined): string {
  if (!id) return 'Empty';
  return DEVICE_NAMES[id] ?? `Device ${id}`;
}

export type CalState = 'ok' | 'fail' | 'skip' | null;

export interface PortRow {
  port: string;
  id: number;
  device: string;
  role: string | null;
  /** Calibration result for the role on this port; null when it has none. */
  cal: CalState;
}

export const PORTS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;

/** One row per hub port A–F from the `I` line; all empty before the handshake. */
export function portRows(id: Identity | null): PortRow[] {
  return PORTS.map((port) => {
    const dev = id?.ports[port] ?? 0;
    const role = id ? (Object.keys(id.roles).find((r) => id.roles[r] === port) ?? null) : null;
    const c = role && id ? id.cal[role] : undefined;
    const cal: CalState = c === 'ok' || c === 'fail' || c === 'skip' ? c : null;
    return { port, id: dev, device: deviceName(dev), role, cal };
  });
}

/** Telemetry flag letters (02-PROTOCOL §4.3) → short names. */
export const FLAG_NAMES: Record<string, string> = {
  G: 'Guard slowing',
  O: 'Obstacle stop',
  T: 'Tilt trip',
  W: 'Watchdog stop',
  B: 'Low battery',
  L: 'Lift stalled',
};

export function flagName(letter: string): string {
  return FLAG_NAMES[letter] ?? `Flag ${letter}`;
}

/**
 * SVG path for a sparkline: x spreads `capacity` slots over `w` (newest at the right edge),
 * y maps [min, max] to [h, 0] and clamps. NaN breaks the line into separate segments.
 */
/** Hub events that mark a lane's time axis in red: the guard's stop, E-STOP, tilt, watchdog. */
export const TICK_CODES: ReadonlySet<string> = new Set(['OBSTACLE', 'ESTOP', 'TILT', 'LINK_LOST']);

/**
 * x positions (0…w) of stop events on a trace drawn by `sparkPath`: the newest sample (taken at
 * `lastAt`) sits at x = w and samples are `sampleMs` apart. Events older than the trace are dropped;
 * one that landed after the newest sample pins to the right edge.
 */
export function eventTicks(
  events: readonly { at: number; code: string }[],
  lastAt: number,
  capacity: number,
  w: number,
  sampleMs: number,
): number[] {
  const step = w / (Math.max(2, capacity) - 1);
  const out: number[] = [];
  for (const e of events) {
    if (!TICK_CODES.has(e.code)) continue;
    const x = w - (Math.max(0, lastAt - e.at) / sampleMs) * step;
    if (x >= 0) out.push(Math.round(x * 10) / 10);
  }
  return out;
}

export function sparkPath(
  values: readonly number[],
  capacity: number,
  w: number,
  h: number,
  min: number,
  max: number,
): string {
  const n = Math.max(2, capacity);
  const step = w / (n - 1);
  const offset = n - values.length;
  const span = max - min || 1;
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) {
      pen = false;
      return;
    }
    const c = Math.min(max, Math.max(min, v));
    const x = (offset + i) * step;
    const y = h - ((c - min) / span) * h;
    d += `${pen ? 'L' : 'M'}${round(x)} ${round(y)}`;
    pen = true;
  });
  return d;
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}
