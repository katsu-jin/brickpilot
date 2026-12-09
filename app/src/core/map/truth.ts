// The Demo truth layer: the simulator's real arena (walls, crates, floor lines and patches) seen
// in the odometry frame, so it lines up under what the robot mapped. Framework-free.
import type { Pose } from './mapModel';
import type { World } from '../sim/world';

type XY = [number, number];

export interface TruthShape {
  walls: [XY, XY][];
  crates: { at: XY; held: boolean }[];
  lines: { points: XY[]; width: number }[];
  patches: { corners: XY[]; color: string }[];
}

/** Anything that can say where its world is and where odometry was zeroed (VirtualMule). */
export interface TruthSource {
  readonly world: World;
  readonly odomOrigin: Pose;
}

/** World mm → odometry mm, given the world pose at the last `Z` (as VirtualMule.odom()). */
export function worldToOdom(o: Pose, x: number, y: number): XY {
  const r = (o.h * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const dx = x - o.x;
  const dy = y - o.y;
  return [dx * c + dy * s, -dx * s + dy * c];
}

export function truthOf(src: TruthSource): TruthShape {
  const o = src.odomOrigin;
  const t = (p: readonly [number, number]) => worldToOdom(o, p[0], p[1]);
  const w = src.world;
  return {
    walls: w.walls.map(([a, b]) => [t(a), t(b)]),
    crates: w.crates.map((c) => ({ at: worldToOdom(o, c.x, c.y), held: c.held })),
    lines: w.floor.lines.map((l) => ({ points: l.points.map(t), width: l.width })),
    patches: w.floor.patches.map((p) => ({
      corners: [t([p.x1, p.y1]), t([p.x2, p.y1]), t([p.x2, p.y2]), t([p.x1, p.y2])],
      color: p.color,
    })),
  };
}
