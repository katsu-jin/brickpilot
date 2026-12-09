// Tilt drive maths and sensor access (04-APP §5.1). Dead-man pad: the UI drives from these only
// while a thumb holds the pad, with the neutral pose captured at that touch. Framework-free.
import { cleanDrive } from './joystick';

/** A phone pose in screen axes, degrees: `x` = right side down, `y` = top edge toward the user. */
export interface Pose {
  x: number;
  y: number;
}

export interface TiltOptions {
  /** Degrees from neutral that give full output. */
  range?: number;
  /** Degrees from neutral that read as zero, per axis. */
  deadzone?: number;
}

export const TILT_RANGE = 25;
export const TILT_DEADZONE = 3;

/** Normalise an angle difference into −180…180. */
function wrap(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

/**
 * `DeviceOrientationEvent` (beta front-back, gamma left-right, in the device frame) → screen axes,
 * so "tip the top away" means forward in every orientation. `angle` is `screen.orientation.angle`.
 */
export function remapOrientation(beta: number, gamma: number, angle: number): Pose {
  switch (((Math.round(angle / 90) % 4) + 4) % 4) {
    case 1: // 90: landscape, device top to the left
      return { x: beta, y: -gamma };
    case 2: // 180: upside down
      return { x: -gamma, y: -beta };
    case 3: // 270 / −90: landscape, device top to the right
      return { x: -beta, y: gamma };
    default:
      return { x: gamma, y: beta };
  }
}

function axis(v: number, range: number, dz: number): number {
  const a = Math.abs(v);
  if (!Number.isFinite(v) || a <= dz) return 0;
  return (Math.sign(v) * (Math.min(range, a) - dz)) / (range - dz);
}

/**
 * Pose relative to the neutral pose → drive command. Tipping the top away (y falls) drives
 * forward; right side down turns right. ±range° is ±100, with the same turn reduction at speed
 * as the stick.
 */
export function tiltToDrive(
  pose: Pose,
  neutral: Pose,
  opts: TiltOptions = {},
): { s: number; t: number } {
  const range = opts.range ?? TILT_RANGE;
  const dz = opts.deadzone ?? TILT_DEADZONE;
  const fwd = -axis(wrap(pose.y - neutral.y), range, dz);
  const turn = axis(wrap(pose.x - neutral.x), range, dz);
  const s = fwd * 100;
  const t = turn * 100 * (1 - (0.4 * Math.abs(s)) / 100);
  return { s: cleanDrive(s), t: cleanDrive(t) };
}

export type TiltPermission = 'granted' | 'denied' | 'unsupported';

interface OrientationCtor {
  requestPermission?: () => Promise<string>;
}

/**
 * Ask for motion access. iOS needs `DeviceOrientationEvent.requestPermission()` from a tap; other
 * browsers grant it silently. `unsupported`: no orientation API at all.
 */
export async function requestTiltPermission(
  ctor: OrientationCtor | undefined = (globalThis as { DeviceOrientationEvent?: OrientationCtor })
    .DeviceOrientationEvent,
): Promise<TiltPermission> {
  if (!ctor) return 'unsupported';
  if (typeof ctor.requestPermission !== 'function') return 'granted';
  try {
    return (await ctor.requestPermission()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

interface OrientationLike {
  beta: number | null;
  gamma: number | null;
}

export interface TiltSourceEnv {
  listen(cb: (e: OrientationLike) => void): () => void;
  /** `screen.orientation.angle` (0 when unknown). */
  angle(): number;
  now(): number;
}

function browserEnv(): TiltSourceEnv {
  const g = globalThis as {
    addEventListener?: Window['addEventListener'];
    removeEventListener?: Window['removeEventListener'];
    screen?: { orientation?: { angle?: number } };
  };
  return {
    listen(cb) {
      const h = (e: Event) => cb(e as unknown as OrientationLike);
      g.addEventListener?.('deviceorientation', h);
      return () => g.removeEventListener?.('deviceorientation', h);
    },
    angle: () => g.screen?.orientation?.angle ?? 0,
    now: () => Date.now(),
  };
}

/** The latest phone pose in screen axes. Readings with null angles (no sensor) are ignored. */
export class TiltSource {
  pose: Pose | null = null;
  /** When the last valid reading arrived (env clock), or null. */
  at: number | null = null;
  private off: (() => void) | null = null;
  private readonly subs = new Set<(p: Pose) => void>();

  constructor(private readonly env: TiltSourceEnv = browserEnv()) {}

  start(): void {
    if (this.off) return;
    this.off = this.env.listen((e) => {
      if (typeof e.beta !== 'number' || typeof e.gamma !== 'number') return;
      if (!Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;
      this.pose = remapOrientation(e.beta, e.gamma, this.env.angle());
      this.at = this.env.now();
      for (const cb of this.subs) cb(this.pose);
    });
  }

  stop(): void {
    this.off?.();
    this.off = null;
    this.pose = null;
    this.at = null;
  }

  /** True when the last reading is younger than `ms`. */
  fresh(ms: number): boolean {
    return this.at !== null && this.env.now() - this.at <= ms;
  }

  onPose(cb: (p: Pose) => void): () => void {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
}
