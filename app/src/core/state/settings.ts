// User settings (04-APP §5.6): the persisted shape, its defaults and a sanitizer that turns any
// stored value (old, hand-edited, corrupt) into a valid Settings. Framework-free.
import { DEFAULT_DEADZONE, DEFAULT_EXPO } from '../input/joystick';
import type { SessionSettings } from '../link/session';

export type SpeedMode = 'slow' | 'normal' | 'turbo';

/** Speed modes → `C vmax` (04-APP §5.1 speed chips). */
export const SPEED_VMAX: Readonly<Record<SpeedMode, number>> = { slow: 30, normal: 60, turbo: 100 };

export interface Settings {
  /** Start the hub program on connect if it is not running. */
  autoStart: boolean;
  /** Program slot for auto-start (0–4; a slot the hub refuses falls back to "no slot"). */
  slot: number;
  /** Telemetry rate (`C hz`), 1–20. */
  hz: number;
  /** Default speed mode, sent as `C vmax` on connect and when changed. */
  speed: SpeedMode;
  /** Joystick expo, 0 (linear) … 1 (cubic). */
  expo: number;
  /** Joystick deadzone as a fraction of the radius, 0 … 0.3. */
  deadzone: number;
  /** Vibration feedback (Android). */
  haptics: boolean;
  /** Keep the screen on while connected (Wake Lock). */
  keepAwake: boolean;
  /** Distance sensor ahead of the robot centre, for the Map's obstacle dots (mm, 0–200). */
  sensorOffsetMm: number;
  /** Other saved hub config keys, replayed after every `I`. */
  config: Record<string, string | number>;
}

export const LIMITS = {
  slot: [0, 4],
  hz: [1, 20],
  expo: [0, 1],
  deadzone: [0, 0.3],
  sensorOffsetMm: [0, 300],
} as const;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  autoStart: true,
  slot: 0,
  hz: 10,
  speed: 'normal',
  expo: DEFAULT_EXPO,
  deadzone: DEFAULT_DEADZONE,
  haptics: true,
  keepAwake: true,
  sensorOffsetMm: 186,
  config: Object.freeze({}) as Record<string, string | number>,
});

const SPEEDS = Object.keys(SPEED_VMAX) as SpeedMode[];

function clampNum(v: unknown, [lo, hi]: readonly [number, number], def: number, int: boolean) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  const n = Math.min(hi, Math.max(lo, v));
  return int ? Math.round(n) : n;
}

function bool(v: unknown, def: boolean): boolean {
  return typeof v === 'boolean' ? v : def;
}

/** Any value → a valid Settings: each field is type-checked and clamped, else its default. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<
    Record<keyof Settings, unknown>
  >;
  const d = DEFAULT_SETTINGS;
  const config: Record<string, string | number> = {};
  if (r.config && typeof r.config === 'object' && !Array.isArray(r.config)) {
    for (const [k, v] of Object.entries(r.config))
      if (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) config[k] = v;
  }
  return {
    autoStart: bool(r.autoStart, d.autoStart),
    slot: clampNum(r.slot, LIMITS.slot, d.slot, true),
    hz: clampNum(r.hz, LIMITS.hz, d.hz, true),
    speed: SPEEDS.includes(r.speed as SpeedMode) ? (r.speed as SpeedMode) : d.speed,
    expo: clampNum(r.expo, LIMITS.expo, d.expo, false),
    deadzone: clampNum(r.deadzone, LIMITS.deadzone, d.deadzone, false),
    haptics: bool(r.haptics, d.haptics),
    keepAwake: bool(r.keepAwake, d.keepAwake),
    sensorOffsetMm: clampNum(r.sensorOffsetMm, LIMITS.sensorOffsetMm, d.sensorOffsetMm, true),
    config,
  };
}

/** What the session replays after every `I`: `C hz`, then the saved keys, then `C vmax`. */
export function toSessionSettings(s: Settings): SessionSettings {
  const config: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(s.config)) if (k !== 'hz' && k !== 'vmax') config[k] = v;
  config.vmax = SPEED_VMAX[s.speed];
  return { autoStart: s.autoStart, slot: s.slot, hz: s.hz, config };
}
