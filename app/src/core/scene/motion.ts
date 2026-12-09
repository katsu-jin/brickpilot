// The 3D Demo view's rolling parts: how far each wheel and the castor ball turn, and how the body
// pitches on hard starts and stops. Framework-free: the three.js scene only applies the numbers.
//
// Each frame takes the previous and current ScenePose (scene frame: yaw = −heading), so the wheels
// turn exactly as the robot moved, including a spin in place (opposite ways) and nothing at all
// while it is stalled against a wall.
import { wrap } from './chase';
import type { ScenePose } from './pose';

/** MULE's drive (design/mule/notes.md M1; hub CONFIG WHEEL_DIAMETER_MM / AXLE_TRACK_MM): 88 mm wheels. */
export const WHEEL_RADIUS_MM = 44;
export const TRACK_MM = 144;
/** Two ball castors: 19 mm balls (LDraw 52629), 96 mm ahead of the drive axle, 56 mm either side. */
export const CASTOR_RADIUS_MM = 9.5;
export const CASTOR_AHEAD_MM = 96;
export const CASTOR_SIDE_MM = 56;

/**
 * Body pitch (deg, + = nose down): a damped spring pulled toward a lean set by the acceleration.
 * The castors sit ahead of the axle: braking tips the nose onto them, which allows very little;
 * a hard start leans the body back, with nothing under the tail to stop it.
 */
export const PITCH = {
  /** Lean per 1000 mm/s² of deceleration (deg). */
  perAccel: 0.9,
  noseDownMax: 0.6,
  noseUpMax: 3,
  /** Spring frequency (Hz) and damping ratio: one small rock, then still. */
  hz: 3.2,
  zeta: 0.45,
  /** The felt acceleration is low-passed (ms), so a one-frame stop still rocks the body. */
  feelMs: 90,
};

/** Larger jumps than this in one frame are a reset (new Demo, reconnect), not motion. */
const TELEPORT_MM = 150;

export interface Rolling {
  /** Total turn of each wheel about its axle (rad, + = rolling forward). */
  left: number;
  right: number;
  /** This frame's travel along the robot's heading (mm) and turn (rad, scene yaw): see pointRoll. */
  ds: number;
  dYaw: number;
  /** Body pitch (deg, + = nose down). */
  pitch: number;
}

/** Wheel travel (mm) for one step of pose: dL = ds − dYaw·track/2, dR = ds + dYaw·track/2. */
export function wheelTravel(
  a: ScenePose,
  b: ScenePose,
): { left: number; right: number; ds: number; dYaw: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dYaw = wrap(b.yaw - a.yaw);
  const mid = a.yaw + dYaw / 2;
  // forward is (cos yaw, −sin yaw) in scene XZ (pose.ts ahead())
  const ds = dx * Math.cos(mid) - dz * Math.sin(mid);
  return { left: ds - (dYaw * TRACK_MM) / 2, right: ds + (dYaw * TRACK_MM) / 2, ds, dYaw };
}

/**
 * How far a floor point fixed to the robot (fwd mm ahead of the axle, right mm to its right) moved
 * this frame, in the robot frame: a castor ball rolls along it. A left turn (dYaw +) carries points
 * ahead of the axle to the left and points to the right forward.
 */
export function pointRoll(
  ds: number,
  dYaw: number,
  fwd: number,
  right: number,
): { fwd: number; right: number } {
  return { fwd: ds + dYaw * right, right: -dYaw * fwd };
}

/** Steps the rolling parts frame by frame. `v` is the simulator's forward speed (mm/s). */
export class RollState implements Rolling {
  left = 0;
  right = 0;
  ds = 0;
  dYaw = 0;
  pitch = 0;
  private rate = 0;
  private feel = 0;
  private last: ScenePose | null = null;
  private lastV: number | null = null;

  step(p: ScenePose, v: number, dtMs: number): Rolling {
    const dt = Math.max(0, dtMs) / 1000;
    this.ds = this.dYaw = 0;
    const a = this.last;
    this.last = { ...p };
    if (a && Math.hypot(p.x - a.x, p.z - a.z) < TELEPORT_MM) {
      const w = wheelTravel(a, p);
      this.left += w.left / WHEEL_RADIUS_MM;
      this.right += w.right / WHEEL_RADIUS_MM;
      this.ds = w.ds;
      this.dYaw = w.dYaw;
    }
    const accel = this.lastV === null || dt === 0 ? 0 : (v - this.lastV) / dt;
    this.lastV = v;
    this.feel += (accel - this.feel) * (1 - Math.exp(-dtMs / PITCH.feelMs));
    this.pitch = this.spring(this.feel, dt);
    return this;
  }

  private spring(accel: number, dt: number): number {
    if (dt === 0) return this.pitch;
    // decelerating (accel against the motion) tips the nose the way the robot was going
    const want = Math.min(
      PITCH.noseDownMax,
      Math.max(-PITCH.noseUpMax, (-accel / 1000) * PITCH.perAccel),
    );
    const w = 2 * Math.PI * PITCH.hz;
    // semi-implicit Euler in small sub-steps, so a long frame cannot blow the spring up
    let left = Math.min(dt, 0.1);
    while (left > 0) {
      const h = Math.min(left, 1 / 120);
      this.rate += (-w * w * (this.pitch - want) - 2 * PITCH.zeta * w * this.rate) * h;
      this.pitch += this.rate * h;
      left -= h;
    }
    return this.pitch;
  }
}
