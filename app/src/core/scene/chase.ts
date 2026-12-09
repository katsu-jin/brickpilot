// The 3D Demo view's chase camera: behind and above the robot, looking a little ahead of it.
// The camera's heading eases toward the robot's, so a spin reads as a turn rather than a jump.
import { ARM_HIGH_DEG, type ScenePose } from './pose';

export const CHASE = {
  /** Behind the axle (mm). */
  back: 330,
  /** Above the floor (mm): high enough that claw A's jaws clear the hub at rest. */
  high: 470,
  /** To the robot's right (mm), so the eye looks past the hub at the jaws; the target stays on
   *  the centreline. */
  side: 150,
  /** The look-at point: ahead of the axle and above the floor (mm). */
  ahead: 70,
  lookHigh: 30,
  /** Heading ease time constant (ms). */
  tauMs: 260,
  /** Arm raise (arm raise from its low stop, ARM_HIGH_DEG = all of it): the look point climbs with the claw and
   *  the eye backs off and rises, so the claw stays in frame at Lift High. */
  raise: { lookHigh: 150, back: 120, high: 90 },
  /** Claw focus (the jaws moving while the robot is nearly still): claw A's gears sit over the
   *  jaws, so they read only from in front. The eye swings round to the front-right of the claw,
   *  low, and looks at it. Added at focus 1: the eye ends 450 ahead of the axle, 260 right, 230 up. */
  focus: { high: -240, side: 110, back: -780, ahead: 160 },
  /** Above this forward speed (mm/s) the chase view holds: driving never swings the camera. */
  focusMaxV: 40,
  /** Focus ease time constant (ms), and how long it holds after the jaws stop. */
  focusTauMs: 380,
  focusHoldMs: 1400,
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export interface ChaseView {
  eye: [number, number, number];
  target: [number, number, number];
}

/**
 * Camera eye and target for a camera heading `yaw` (rad, scene convention) at the robot.
 * `focus` (0–1) swings the eye in on the claw; the arm's raise (p.arm above its low stop) lifts the view.
 */
export function chaseView(p: ScenePose, yaw = p.yaw, focus = 0): ChaseView {
  const fx = Math.cos(yaw);
  const fz = -Math.sin(yaw);
  const r = clamp01(p.arm / ARM_HIGH_DEG);
  const f = clamp01(focus);
  const back = CHASE.back + r * CHASE.raise.back + f * CHASE.focus.back;
  const side = CHASE.side + f * CHASE.focus.side;
  const high = CHASE.high + r * CHASE.raise.high + f * CHASE.focus.high;
  const ahead = CHASE.ahead + f * CHASE.focus.ahead;
  const lookHigh = CHASE.lookHigh + r * CHASE.raise.lookHigh;
  // right of forward (fx, fz) in scene XZ is (−fz, fx)
  return {
    eye: [p.x - fx * back - fz * side, high, p.z - fz * back + fx * side],
    target: [p.x + fx * ahead, lookHigh, p.z + fz * ahead],
  };
}

/** One frame of the claw focus easing toward 1 while `active`, else back to 0. */
export function easeFocus(f: number, active: boolean, dtMs: number): number {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / CHASE.focusTauMs);
  return f + ((active ? 1 : 0) - f) * k;
}

/** Wrap an angle to (−π, π]. */
export function wrap(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI;
}

/** One frame of easing from the camera heading `cam` toward `want`, the short way round. */
export function easeYaw(cam: number, want: number, dtMs: number): number {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / CHASE.tauMs);
  return cam + wrap(want - cam) * k;
}

/** Two camera world matrices (16 numbers) are the same view: every entry within `eps`.
 *  Rotation entries are unitless, translation is mm, so 1e-4 is far below one pixel either way. */
export function camSettled(a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4): boolean {
  for (let i = 0; i < 16; i++) if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > eps) return false;
  return true;
}
