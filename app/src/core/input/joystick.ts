// Joystick math (04-APP §5.1): unit circle → deadzone → expo → (s, t), with less turn at speed.

export interface StickOptions {
  /** Fraction of the radius that reads as zero. */
  deadzone?: number;
  /** 0 = linear, 1 = pure cubic. */
  expo?: number;
}

export const DEFAULT_DEADZONE = 0.08;
export const DEFAULT_EXPO = 0.35;

/** Response along one axis: thumb travel 0…1 → output 0…1 after deadzone and expo (unrounded). */
export function stickCurve(m: number, opts: StickOptions = {}): number {
  const dz = opts.deadzone ?? DEFAULT_DEADZONE;
  const e = opts.expo ?? DEFAULT_EXPO;
  if (!Number.isFinite(m) || m <= dz) return 0;
  const r = (Math.min(1, m) - dz) / (1 - dz);
  return (1 - e) * r + e * r * r * r;
}

/**
 * Stick position in the unit square (x right, y down, both -1..1) → drive command.
 * `s` forward speed %, `t` turn % (positive = right), both integers in -100..100.
 */
export function stickToDrive(
  x: number,
  y: number,
  opts: StickOptions = {},
): { s: number; t: number } {
  const m = Math.hypot(x, y);
  // Rescale so the output starts at 0 just past the deadzone and still reaches 1 at the rim.
  const out = stickCurve(m, opts);
  if (out === 0) return { s: 0, t: 0 };
  const ux = x / m;
  const uy = y / m;
  const s = -uy * out * 100;
  const t = ux * out * 100 * (1 - (0.4 * Math.abs(s)) / 100);
  return { s: cleanDrive(s), t: cleanDrive(t) };
}

/** A drive value → an integer in −100…100, never −0. */
export function cleanDrive(v: number): number {
  const n = Math.round(Math.max(-100, Math.min(100, v)));
  return n === 0 ? 0 : n; // no -0
}
