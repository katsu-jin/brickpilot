// The 3D Demo view's floor plan: the simulator's walls, crates, floor marks, and the guard's bands
// painted on the floor (the stop band is the scene's signature: the robot halts at its edge).
// Framework-free; scene XZ = sim xy (pose.ts).
import { CRATE_MM, type World } from '../sim/world';
import { distanceMount } from '../sim/geometry';
import { ahead, type ScenePose } from './pose';

export type XZ = [number, number];

export interface Guard {
  on: boolean;
  /** Stop and slow distances (mm), as `C stop` / `C slow`. */
  stop: number;
  slow: number;
}

export interface ArenaPlan {
  /** Floor rectangle [minX, minZ, maxX, maxZ] (mm): the walls' extent. */
  bounds: [number, number, number, number];
  walls: [XZ, XZ][];
  /** Guard bands as floor polygons, clipped to the bounds; empty when the guard is off. */
  slow: XZ[][];
  stop: XZ[][];
  /** The stop band's inner edge (the outline of the bands' union, off the bounds): where the
   *  robot halts, stroked in red. */
  stopEdge: [XZ, XZ][];
  crates: { at: XZ; held: boolean }[];
  lines: { points: XZ[]; width: number }[];
  patches: { x1: number; z1: number; x2: number; z2: number; color: string }[];
}

/** Distance the sensor reports as "no echo" (as VirtualMule.sense). */
export const RAY_MAX_MM = 2000;

export function arenaPlan(world: World, guard: Guard): ArenaPlan {
  const walls = world.walls.map(([a, b]) => [[a[0], a[1]] as XZ, [b[0], b[1]] as XZ] as [XZ, XZ]);
  const bounds = extent(walls);
  const rects = (w: number) => (guard.on && w > 0 ? walls.map(([a, b]) => wallBand(a, b, w)) : []);
  const bands = (w: number) =>
    rects(w)
      .map((r) => clipRect(r, bounds))
      .filter((p) => p.length >= 3);
  return {
    bounds,
    walls,
    slow: bands(Math.max(guard.slow, guard.stop)),
    stop: bands(guard.stop),
    stopEdge: unionEdge(rects(guard.stop), bounds),
    crates: world.crates.map((c) => ({ at: [c.x, c.y] as XZ, held: c.held })),
    lines: world.floor.lines.map((l) => ({
      points: l.points.map((p) => [p[0], p[1]] as XZ),
      width: l.width,
    })),
    patches: world.floor.patches.map((p) => ({
      x1: p.x1,
      z1: p.y1,
      x2: p.x2,
      z2: p.y2,
      color: p.color,
    })),
  };
}

export const CRATE_SIZE_MM = CRATE_MM;

function extent(walls: [XZ, XZ][]): [number, number, number, number] {
  if (!walls.length) return [-1500, -1500, 1500, 1500];
  const xs = walls.flatMap(([a, b]) => [a[0], b[0]]);
  const zs = walls.flatMap(([a, b]) => [a[1], b[1]]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
}

/** The floor within `w` of a wall: a rectangle around the segment, its ends extended by `w`. */
export function wallBand(a: XZ, b: XZ, w: number): XZ[] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz * w;
  const nz = ux * w;
  const a2: XZ = [a[0] - ux * w, a[1] - uz * w];
  const b2: XZ = [b[0] + ux * w, b[1] + uz * w];
  return [
    [a2[0] + nx, a2[1] + nz],
    [b2[0] + nx, b2[1] + nz],
    [b2[0] - nx, b2[1] - nz],
    [a2[0] - nx, a2[1] - nz],
  ];
}

/**
 * The outline of a union of convex bands, inside `bounds`: each band edge, kept where it is not
 * inside another band and not on the bounds (the walls stand there). Ends are found by bisection.
 */
export function unionEdge(bands: XZ[][], bounds: [number, number, number, number]): [XZ, XZ][] {
  const [x1, z1, x2, z2] = bounds;
  const EPS = 0.5;
  const open = (p: XZ) => p[0] > x1 + EPS && p[0] < x2 - EPS && p[1] > z1 + EPS && p[1] < z2 - EPS;
  const out: [XZ, XZ][] = [];
  bands.forEach((band, i) => {
    const keep = (p: XZ) => open(p) && !bands.some((o, j) => j !== i && insideConvex(p, o));
    for (const [a, b] of pairs(band, true)) {
      const at = (t: number): XZ => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const edge = (t0: number, t1: number) => {
        // bisect the switch between t0 (kept or not) and t1 (the other)
        const k0 = keep(at(t0));
        for (let n = 0; n < 24; n++) {
          const m = (t0 + t1) / 2;
          if (keep(at(m)) === k0) t0 = m;
          else t1 = m;
        }
        return k0 ? t0 : t1;
      };
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(2, Math.ceil(len / 8));
      let start: number | null = null;
      let prev = 0;
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const on = keep(at(t));
        if (on && start === null) start = k === 0 ? 0 : edge(prev, t);
        if (!on && start !== null) {
          const end = edge(prev, t);
          if (end - start > 1e-6) out.push([at(start), at(end)]);
          start = null;
        }
        prev = t;
      }
      if (start !== null && 1 - start > 1e-6) out.push([at(start), at(1)]);
    }
  });
  return out;
}

/** Strictly inside a convex polygon (either winding). */
function insideConvex(p: XZ, poly: XZ[]): boolean {
  let sign = 0;
  for (const [a, b] of pairs(poly, true)) {
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (Math.abs(c) < 1e-6 * Math.hypot(b[0] - a[0], b[1] - a[1])) return false;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Sutherland–Hodgman clip of a polygon to an axis-aligned rectangle. */
export function clipRect(poly: XZ[], [x1, z1, x2, z2]: [number, number, number, number]): XZ[] {
  const edges: [(p: XZ) => boolean, (p: XZ, q: XZ) => XZ][] = [
    [(p) => p[0] >= x1, (p, q) => atX(p, q, x1)],
    [(p) => p[0] <= x2, (p, q) => atX(p, q, x2)],
    [(p) => p[1] >= z1, (p, q) => atZ(p, q, z1)],
    [(p) => p[1] <= z2, (p, q) => atZ(p, q, z2)],
  ];
  let out = poly;
  for (const [inside, cut] of edges) {
    const src = out;
    out = [];
    for (const [p, q] of pairs(src, true)) {
      if (inside(p)) {
        out.push(p);
        if (!inside(q)) out.push(cut(p, q));
      } else if (inside(q)) out.push(cut(p, q));
    }
    if (!out.length) break;
  }
  return out;
}

/** Consecutive point pairs; `closed` adds the last → first edge. */
export function pairs<T>(pts: readonly T[], closed: boolean): [T, T][] {
  const out: [T, T][] = [];
  let prev: T | undefined = closed ? pts[pts.length - 1] : undefined;
  for (const p of pts) {
    if (prev !== undefined) out.push([prev, p]);
    prev = p;
  }
  return out;
}

function atX(p: XZ, q: XZ, x: number): XZ {
  const t = (x - p[0]) / (q[0] - p[0]);
  return [x, p[1] + t * (q[1] - p[1])];
}

function atZ(p: XZ, q: XZ, z: number): XZ {
  const t = (z - p[1]) / (q[1] - p[1]);
  return [p[0] + t * (q[0] - p[0]), z];
}

/**
 * The distance sensor's ray, as the simulator casts it: from the sensor's face (it rides the arm,
 * sim/geometry.ts) along the heading to the nearest wall or crate, at the eyes' height `h`;
 * `hit` false = no echo (drawn to RAY_MAX_MM).
 */
export function distanceRay(
  world: World,
  p: ScenePose,
): { from: XZ; to: XZ; h: number; hit: boolean } {
  const mount = distanceMount(p.arm);
  const from = ahead(p, mount.x);
  const h = (-p.yaw * 180) / Math.PI;
  const d = world.raycast(from[0], from[1], h);
  const hit = d !== null && d <= RAY_MAX_MM;
  const len = hit ? d : RAY_MAX_MM;
  const r = -p.yaw;
  return {
    from,
    to: [from[0] + len * Math.cos(r), from[1] + len * Math.sin(r)],
    h: mount.h,
    hit,
  };
}
