// MULE's body geometry as the simulators use it (design/mule/notes.md, APP coordinates turned into
// robot mm: x forward of the drive axle, y right, up from the floor). The hub mock mirrors these
// numbers (tests/hub/mock/world.py `MULE_*`); change both together.
import { LIFT_TOP_DEG } from './actuators';

/** The Lift Arm (M2): lift motor 0° (low stop) is the book pose; the top stop raises it 45° (estimate). */
export const ARM_LOW_DEG = 0;
export const ARM_HIGH_DEG = 45;

/** The arm's pivot axle: APP (0, −100, −200) LDU = 80 mm ahead of the axle, 84 mm up. */
export const PIVOT_X_MM = 80;
export const PIVOT_H_MM = 84;
/** The distance sensor rides the claw (D4). Book pose: face 186 mm ahead, eyes 16.8 mm up. */
const SENSOR_REL_X = 186 - PIVOT_X_MM;
const SENSOR_REL_H = 16.8 - PIVOT_H_MM;

/** Port F colour sensor: the ADB's left front one, 104 mm ahead and 32 mm left of centre. */
export const COLOR_X_MM = 104;
export const COLOR_Y_MM = -32;

/**
 * Claw A's grip box: a crate is between the jaws when its centre is JAW_NEAR–JAW_FAR ahead of the
 * axle and within JAW_HALF sideways. A crate pushed against the cage centres 288 mm ahead.
 */
export const JAW_NEAR_MM = 250;
export const JAW_FAR_MM = 320;
export const JAW_HALF_MM = 40;

/**
 * Bump check: the body (a circle on the axle) and the claw's gear cage (a circle on the arm, just
 * behind where a held crate sits, so a crate can still slide into the jaws).
 */
export const BODY_RADIUS_MM = 90;
export const CAGE_X_MM = 210;
export const CAGE_RADIUS_MM = 30;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Lift motor angle (0 = low stop) → the arm's raise from the book pose (deg). */
export function armDeg(liftMotorDeg: number): number {
  const f = clamp(liftMotorDeg / LIFT_TOP_DEG, 0, 1);
  return ARM_LOW_DEG + f * (ARM_HIGH_DEG - ARM_LOW_DEG);
}

/** The distance sensor's face: mm ahead of the axle (x) and eye height (h), for an arm angle. */
export function distanceMount(arm: number): { x: number; h: number } {
  const r = (arm * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    x: PIVOT_X_MM + SENSOR_REL_X * c - SENSOR_REL_H * s,
    h: PIVOT_H_MM + SENSOR_REL_X * s + SENSOR_REL_H * c,
  };
}
