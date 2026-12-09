// The 3D Demo view's pose: what the simulator says → where MULE's parts go.
// Framework-free; the three.js scene (ui/widgets/scene) only applies these numbers.
//
// Frames. The simulator: x forward at zero, y to the right (mm), heading clockwise positive (deg).
// The scene (three.js, Y up, mm): X = sim x, Z = sim y, so the floor is the XZ plane and a
// clockwise heading seen from above is a negative turn about Y.
import type { Pose } from '../map/mapModel';
import type { World } from '../sim/world';
import { CLAW_TOP_DEG } from '../sim/actuators';
import { armDeg } from '../sim/geometry';

export { ARM_HIGH_DEG, ARM_LOW_DEG, armDeg } from '../sim/geometry';

/** What the scene reads from the simulator (VirtualMule satisfies it as it is). */
export interface SceneSource {
  readonly world: World;
  readonly pose: Pose;
  /** Forward speed (mm/s): the body's pitch follows its changes (motion.ts). */
  readonly v: number;
  readonly lift: { readonly angle: number };
  readonly claw: { readonly angle: number };
}

/** Claw A's jaws (design/claw/notes.md): open stop 63.3°, closed-empty 18.5° outward. */
export const JAW_OPEN_DEG = 63.3;
export const JAW_CLOSED_DEG = 18.5;

export interface ScenePose {
  /** Robot origin (drive-axle centre) on the floor, scene mm. */
  x: number;
  z: number;
  /** Turn about Y (rad): −heading. */
  yaw: number;
  /** Arm raise from the book pose, claw on the floor (deg, + = up). */
  arm: number;
  /** Each jaw's outward turn (deg); JAW_OPEN_DEG when open. */
  jaw: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Claw motor 0° is the open stop; CLAW_TOP_DEG is fully closed. */
export function jawDeg(clawMotorDeg: number): number {
  const f = clamp(clawMotorDeg / CLAW_TOP_DEG, 0, 1);
  return JAW_OPEN_DEG - f * (JAW_OPEN_DEG - JAW_CLOSED_DEG);
}

export function scenePose(src: SceneSource): ScenePose {
  const p = src.pose;
  return {
    x: p.x,
    z: p.y,
    yaw: (-p.h * Math.PI) / 180,
    arm: armDeg(src.lift.angle),
    jaw: jawDeg(src.claw.angle),
  };
}

/** A point `fwd` mm ahead of the robot origin, in scene XZ. */
export function ahead(p: ScenePose, fwd: number): [number, number] {
  // yaw = −h, so forward is (cos h, sin h) = (cos yaw, −sin yaw)
  return [p.x + fwd * Math.cos(p.yaw), p.z - fwd * Math.sin(p.yaw)];
}
