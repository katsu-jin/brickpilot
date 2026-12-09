// Map view maths (04-APP §5.3): which odometry point sits at the screen centre, the scale, and
// whether the view follows the robot. Pure functions over plain values; framework-free.
import type { Bounds, Pose } from './mapModel';

export const MIN_SCALE = 0.02; // px per mm: 20 m across a phone
export const MAX_SCALE = 2; // 1 cm = 20 px
export const DEFAULT_SCALE = 0.12; // 10 cm squares of 12 px: a 3 m room on a phone

export interface View {
  /** Odometry point (mm) at the centre of the canvas. */
  ox: number;
  oy: number;
  /** px per mm. */
  s: number;
  follow: boolean;
}

/**
 * Where the open sheet's centre sits from the canvas centre, in screen px [right, down]: the Map
 * covers its top with the pose strip (44 px) and its right with the tool column (96 px), so the
 * robot is centred in what is left, not under the tools.
 */
export type Offset = readonly [number, number];
export const NO_OFFSET: Offset = [0, 0];
export const SHEET_OFFSET: Offset = [-48, 22];

/** Odometry centre that puts the point (x, y) at `off` px from the canvas centre at scale s. */
const centreFor = (x: number, y: number, s: number, off: Offset) =>
  [x + off[1] / s, y - off[0] / s] as const;

export const initialView = (off: Offset = NO_OFFSET): View => {
  const [ox, oy] = centreFor(0, 0, DEFAULT_SCALE, off);
  return { ox, oy, s: DEFAULT_SCALE, follow: true };
};

export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Odometry mm → canvas px (CSS pixels) for a canvas of w × h. */
export function worldToScreen(
  v: View,
  w: number,
  h: number,
  x: number,
  y: number,
): [number, number] {
  return [w / 2 + (y - v.oy) * v.s, h / 2 - (x - v.ox) * v.s];
}

export function screenToWorld(
  v: View,
  w: number,
  h: number,
  sx: number,
  sy: number,
): [number, number] {
  return [v.ox - (sy - h / 2) / v.s, v.oy + (sx - w / 2) / v.s];
}

/** Drag by (dx, dy) px: the map moves with the finger, and Follow lets go. */
export function pan(v: View, dx: number, dy: number): View {
  return { ox: v.ox + dy / v.s, oy: v.oy - dx / v.s, s: v.s, follow: false };
}

/** Zoom by `factor` keeping the map point under (px, py) where it is. Follow is kept. */
export function zoomAt(
  v: View,
  w: number,
  h: number,
  px: number,
  py: number,
  factor: number,
): View {
  const s = clampScale(v.s * factor);
  if (v.follow) return { ...v, s };
  const [wx, wy] = screenToWorld(v, w, h, px, py);
  return { ox: wx + (py - h / 2) / s, oy: wy - (px - w / 2) / s, s, follow: false };
}

/** Centre on the pose (or `off` px from the canvas centre); the same view if already there. */
export function followTo(v: View, p: Pose | null, off: Offset = NO_OFFSET): View {
  if (!p) return v;
  const [ox, oy] = centreFor(p.x, p.y, v.s, off);
  return v.ox === ox && v.oy === oy ? v : { ...v, ox, oy };
}

/** Centre and scale so the bounds fit with `margin` px on every side. */
export function fit(v: View, w: number, h: number, b: Bounds | null, margin = 48): View {
  if (!b) return { ...v, ox: 0, oy: 0, s: DEFAULT_SCALE };
  const spanX = Math.max(200, b.maxX - b.minX);
  const spanY = Math.max(200, b.maxY - b.minY);
  const s = clampScale(Math.min((h - 2 * margin) / spanX, (w - 2 * margin) / spanY));
  return { ox: (b.minX + b.maxX) / 2, oy: (b.minY + b.maxY) / 2, s, follow: false };
}

/** A tidy scale-bar length (mm) that is at most `maxPx` long at scale s. */
export function scaleBarMm(s: number, maxPx = 96): number {
  for (const mm of [10, 20, 50, 100, 200, 500, 1000, 2000, 5000])
    if (mm * s >= maxPx / 2) return mm;
  return 5000;
}
