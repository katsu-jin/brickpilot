// VirtualMule's world (04-APP §4.7). Robot frame and world frame: x forward at zero, y to the right (mm),
// heading clockwise positive (deg). Walls and crates for the distance raycast and bumping; a floor map
// (black line polylines, colour patches) for the colour sensor. Mirrors tests/hub/mock/world.py.

export type Pt = readonly [number, number];
export type Seg = readonly [Pt, Pt];

export const CRATE_MM = 60;

export interface FloorSample {
  color: string;
  reflection: number;
}

export interface Crate {
  x: number;
  y: number;
  /** In the claw: it moves with the robot and leaves the bump check (the sensor still sees it). */
  held: boolean;
  /** Position in the robot frame while held. */
  rel: Pt | null;
}

interface Patch {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  reflection: number;
}

/** Floor map, as mock/world.py `Floor`: patches first, then black lines with a 16 mm edge ramp. */
export class Floor {
  base = 'WHITE';
  baseReflection = 90;
  readonly lines: { points: Pt[]; width: number }[] = [];
  readonly patches: Patch[] = [];

  addLine(points: Pt[], width = 20): this {
    this.lines.push({ points: [...points], width });
    return this;
  }

  addPatch(x1: number, y1: number, x2: number, y2: number, color: string, reflection = 40): this {
    this.patches.push({
      x1: Math.min(x1, x2),
      y1: Math.min(y1, y2),
      x2: Math.max(x1, x2),
      y2: Math.max(y1, y2),
      color,
      reflection,
    });
    return this;
  }

  sample(x: number, y: number): FloorSample {
    for (const p of this.patches)
      if (p.x1 <= x && x <= p.x2 && p.y1 <= y && y <= p.y2)
        return { color: p.color, reflection: p.reflection };
    let best: number | null = null;
    for (const { points, width } of this.lines)
      for (let i = 0; i + 1 < points.length; i++) {
        const edge = pointSegment(x, y, [points[i] as Pt, points[i + 1] as Pt]) - width / 2;
        if (best === null || edge < best) best = edge;
      }
    if (best === null) return { color: this.base, reflection: this.baseReflection };
    // 10 % on the line, base on white, linear over a 16 mm band centred on the edge.
    const r = 10 + (this.baseReflection - 10) * Math.max(0, Math.min(1, (best + 8) / 16));
    return { color: r < 50 ? 'BLACK' : this.base, reflection: pyRound(r) };
  }
}

export class World {
  readonly walls: Seg[] = [];
  readonly crates: Crate[] = [];
  readonly floor = new Floor();

  /** Square arena of side 2*half centred on the origin (the robot starts at the origin facing +x). */
  addArena(half = 1500): this {
    const c: Pt[] = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    this.walls.push(...ring(c));
    return this;
  }

  addWall(a: Pt, b: Pt): this {
    this.walls.push([a, b]);
    return this;
  }

  addCrate(x: number, y: number): this {
    this.crates.push({ x, y, held: false, rel: null });
    return this;
  }

  /** Walls and crate edges. `bump` = the robot's own bump check, which skips a held crate. */
  segments(bump = false): Seg[] {
    const out = [...this.walls];
    const h = CRATE_MM / 2;
    for (const { x, y, held } of this.crates) {
      if (bump && held) continue;
      const c: Pt[] = [
        [x - h, y - h],
        [x + h, y - h],
        [x + h, y + h],
        [x - h, y + h],
      ];
      out.push(...ring(c));
    }
    return out;
  }

  /** Distance from (ox, oy) along heading hDeg to the nearest wall or crate, or null. */
  raycast(ox: number, oy: number, hDeg: number): number | null {
    const r = (hDeg * Math.PI) / 180;
    const dx = Math.cos(r);
    const dy = Math.sin(r);
    let best: number | null = null;
    for (const s of this.segments()) {
      const t = raySegment(ox, oy, dx, dy, s);
      if (t !== null && (best === null || t < best)) best = t;
    }
    return best;
  }

  /** Closest distance from a point to any wall or free crate (the robot's bump check). */
  clearance(px: number, py: number): number {
    let best = Infinity;
    for (const s of this.segments(true)) best = Math.min(best, pointSegment(px, py, s));
    return best;
  }

  floorAt(x: number, y: number): FloorSample {
    return this.floor.sample(x, y);
  }
}

/** The plain test arena: 3 × 3 m of walls, white floor. */
export function arena3m(): World {
  return new World().addArena(1500);
}

/** The black line loop of the demo world: an octagon around the start, 2 m across. */
export const DEMO_LOOP: Pt[] = [
  [1000, -600],
  [1000, 600],
  [600, 1000],
  [-600, 1000],
  [-1000, 600],
  [-1000, -600],
  [-600, -1000],
  [600, -1000],
  [1000, -600],
];

/**
 * Demo mode's world (04-APP §4.7): the 3 m arena, three crates, a black line loop on white with a
 * green "home" patch (where LINE stops by default) and a red patch. The +x lane from the start stays
 * clear of crates, so driving straight ahead still meets the far wall.
 */
export function demoWorld(): World {
  const w = arena3m().addCrate(450, 260).addCrate(-600, 700).addCrate(700, -800);
  w.floor
    .addLine(DEMO_LOOP, 20)
    .addPatch(-1040, -60, -960, 60, 'GREEN', 40)
    .addPatch(960, -60, 1040, 60, 'RED', 45);
  return w;
}

/** Python round(): halves go to the even neighbour. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Closed polygon → its edges. */
function ring(c: Pt[]): Seg[] {
  return c.map((p, i) => [p, c[(i + 1) % c.length] as Pt] as const);
}

function raySegment(ox: number, oy: number, dx: number, dy: number, [a, b]: Seg): number | null {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return null;
  const ax = a[0] - ox;
  const ay = a[1] - oy;
  const t = (ax * ey - ay * ex) / den;
  const u = (ax * dy - ay * dx) / den;
  return t >= 0 && u >= 0 && u <= 1 ? t : null;
}

function pointSegment(px: number, py: number, [a, b]: Seg): number {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const len2 = ex * ex + ey * ey;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * ex + (py - a[1]) * ey) / len2));
  return Math.hypot(px - (a[0] + u * ex), py - (a[1] + u * ey));
}
