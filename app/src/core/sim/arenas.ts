// Sim page arenas (04-APP §5.7, T6.5): a JSON-friendly arena spec, the five presets, a seeded random
// generator (same seed = same arena, so a failed run replays) and spec → World. Framework-free.
// Frames as world.ts: x forward at the start, y to the right (mm). The robot always starts at the
// origin facing +x, as VirtualMule does.
import { World, type Pt } from './world';
import { COLOR_Y_MM } from './geometry';

export const ARENA_VERSION = 1;

export interface ArenaPatch {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  reflection: number;
}

export interface ArenaSpec {
  v: number;
  name: string;
  /** [x1, y1, x2, y2] per wall. */
  walls: [number, number, number, number][];
  /** Crate centres. */
  crates: [number, number][];
  lines: { points: [number, number][]; width: number }[];
  patches: ArenaPatch[];
  /** Where the robot may drive (the table top, the walled box): [x1, y1, x2, y2]. */
  bounds?: [number, number, number, number];
}

export const COLORS = ['RED', 'GREEN', 'BLUE', 'YELLOW', 'WHITE', 'BLACK', 'NONE'] as const;
/** Patch reflection by colour, as the demo world's patches (NONE = off the table edge). */
export const REFLECTION: Record<string, number> = {
  RED: 45,
  GREEN: 40,
  BLUE: 30,
  YELLOW: 70,
  WHITE: 90,
  BLACK: 10,
  NONE: 0,
};

const empty = (name: string): ArenaSpec => ({
  v: ARENA_VERSION,
  name,
  walls: [],
  crates: [],
  lines: [],
  patches: [],
});

/** Four walls of a box centred on the origin. */
function box(half: number): ArenaSpec['walls'] {
  const h = half;
  return [
    [-h, -h, h, -h],
    [h, -h, h, h],
    [h, h, -h, h],
    [-h, h, -h, -h],
  ];
}

function patch(cx: number, cy: number, half: number, color: string): ArenaPatch {
  return {
    x1: cx - half,
    y1: cy - half,
    x2: cx + half,
    y2: cy + half,
    color,
    reflection: REFLECTION[color] ?? 40,
  };
}

/**
 * A line loop's start row: the robot starts heading +x with its colour sensor (32 mm left of
 * centre, sim/geometry.ts) on the line's left edge, so the line runs LINE_Y mm to its side.
 */
export const LINE_Y = COLOR_Y_MM + 10;

/** The line track: a loop through the start, the robot on its bottom straight heading +x. */
export const TRACK_LOOP: [number, number][] = (
  [
    [-900, 0],
    [900, 0],
    [1100, 200],
    [1100, 700],
    [900, 900],
    [-900, 900],
    [-1100, 700],
    [-1100, 200],
    [-900, 0],
  ] as [number, number][]
).map(([x, y]) => [x, y + LINE_Y]);

export const PRESETS: { id: string; spec: () => ArenaSpec }[] = [
  {
    id: 'box',
    spec: () => ({ ...empty('Empty box'), walls: box(1500), bounds: [-1500, -1500, 1500, 1500] }),
  },
  {
    id: 'crates',
    spec: () => ({
      ...empty('Crate field'),
      walls: box(1500),
      crates: [
        [450, 260],
        [-600, 700],
        [700, -800],
        [1000, 650],
        [-350, -950],
        [-1050, -200],
      ],
      bounds: [-1500, -1500, 1500, 1500],
    }),
  },
  {
    id: 'track',
    spec: () => ({
      ...empty('Line track'),
      walls: box(1500),
      lines: [{ points: TRACK_LOOP.map((p) => [p[0], p[1]] as [number, number]), width: 20 }],
      patches: [patch(-500, LINE_Y, 40, 'GREEN'), patch(0, 900 + LINE_Y, 40, 'RED')],
      bounds: [-1500, -1500, 1500, 1500],
    }),
  },
  {
    id: 'corridor',
    spec: () => ({
      ...empty('Narrow corridor'),
      // 400 mm wide: straight ahead 1.6 m, then a right turn for 1.2 m; one crate at the far end.
      walls: [
        [-200, -200, 1400, -200],
        [1400, -200, 1400, 1400],
        [1400, 1400, 1000, 1400],
        [1000, 1400, 1000, 200],
        [1000, 200, -200, 200],
        [-200, 200, -200, -200],
      ],
      crates: [[1200, 1150]],
      bounds: [-200, -200, 1400, 1400],
    }),
  },
  {
    id: 'table',
    spec: () => {
      // A 1.2 × 0.8 m table top with no walls; past its edge the colour sensor sees nothing.
      const [x1, y1, x2, y2] = [-300, -400, 900, 400];
      const far = 3000;
      const none = (a: number, b: number, c: number, d: number): ArenaPatch => ({
        x1: a,
        y1: b,
        x2: c,
        y2: d,
        color: 'NONE',
        reflection: 0,
      });
      return {
        ...empty('Table with an edge'),
        patches: [
          none(-far, -far, far, y1),
          none(-far, y2, far, far),
          none(-far, y1, x1, y2),
          none(x2, y1, far, y2),
        ],
        bounds: [x1, y1, x2, y2],
      };
    },
  },
];

export function preset(id: string): ArenaSpec | null {
  return PRESETS.find((p) => p.id === id)?.spec() ?? null;
}

/** Small seeded PRNG (same as VirtualMule's). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rules the generator keeps (and tests check). */
export const RANDOM_RULES = {
  startClearMm: 300,
  crateGapMm: 150,
  wallGapMm: 150,
  wallStartClearMm: 400,
};

const snap = (v: number, step = 50) => Math.round(v / step) * step;

/** Distance from a point to a segment (mm). */
export function pointSeg(px: number, py: number, [x1, y1, x2, y2]: readonly number[]): number {
  const ax = x1 ?? 0;
  const ay = y1 ?? 0;
  const ex = (x2 ?? 0) - ax;
  const ey = (y2 ?? 0) - ay;
  const len2 = ex * ex + ey * ey;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / len2));
  return Math.hypot(px - (ax + u * ex), py - (ay + u * ey));
}

/** A random walled arena: same seed, same arena. */
export function randomArena(seed: number): ArenaSpec {
  const rnd = mulberry32(seed);
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd();
  const half = snap(between(1000, 1750));
  const spec: ArenaSpec = {
    ...empty(`Random ${seed}`),
    walls: box(half),
    bounds: [-half, -half, half, half],
  };
  const R = RANDOM_RULES;
  // 0–2 inner walls, axis-aligned, clear of the start.
  const nWalls = Math.floor(rnd() * 3);
  for (let i = 0, tries = 0; i < nWalls && tries < 50; tries++) {
    const len = snap(between(400, 1000));
    const horiz = rnd() < 0.5;
    const x = snap(between(-half + 200, half - 200 - (horiz ? len : 0)));
    const y = snap(between(-half + 200, half - 200 - (horiz ? 0 : len)));
    const w: [number, number, number, number] = horiz ? [x, y, x + len, y] : [x, y, x, y + len];
    if (pointSeg(0, 0, w) < R.wallStartClearMm) continue;
    spec.walls.push(w);
    i++;
  }
  // 3–8 crates, apart from the start, each other and every wall.
  const nCrates = 3 + Math.floor(rnd() * 6);
  for (let i = 0, tries = 0; i < nCrates && tries < 400; tries++) {
    const c: [number, number] = [snap(between(-half, half), 10), snap(between(-half, half), 10)];
    if (Math.hypot(c[0], c[1]) < R.startClearMm) continue;
    if (spec.crates.some((o) => Math.hypot(o[0] - c[0], o[1] - c[1]) < R.crateGapMm + 60)) continue;
    if (spec.walls.some((w) => pointSeg(c[0], c[1], w) < R.wallGapMm)) continue;
    spec.crates.push(c);
    i++;
  }
  // Half the time, a rectangular line loop through the start's row with a green home patch.
  if (rnd() < 0.5) {
    const a = snap(between(500, half - 300));
    const b = snap(between(500, half - 300));
    spec.lines.push({
      points: [
        [-a, LINE_Y],
        [a, LINE_Y],
        [a, b + LINE_Y],
        [-a, b + LINE_Y],
        [-a, LINE_Y],
      ],
      width: 20,
    });
    spec.patches.push(patch(-snap(a / 2), LINE_Y, 40, 'GREEN'));
  }
  return spec;
}

/**
 * The editor's Erase: the spec without the item nearest (x, y) within `tol` mm, or null when nothing
 * is that close. Crates first, then walls, lines, and last the patch the point is inside.
 */
export function eraseNear(spec: ArenaSpec, x: number, y: number, tol: number): ArenaSpec | null {
  const near = <T>(list: T[], dist: (t: T) => number): number => {
    let best = -1;
    let bestD = tol;
    list.forEach((t, i) => {
      const d = dist(t);
      if (d <= bestD) [best, bestD] = [i, d];
    });
    return best;
  };
  const drop = <T>(list: T[], i: number) => list.filter((_, j) => j !== i);
  const c = near(spec.crates, ([cx, cy]) =>
    Math.max(0, Math.max(Math.abs(cx - x), Math.abs(cy - y)) - 30),
  );
  if (c >= 0) return { ...spec, crates: drop(spec.crates, c) };
  const w = near(spec.walls, (s) => pointSeg(x, y, s));
  if (w >= 0) return { ...spec, walls: drop(spec.walls, w) };
  const l = near(spec.lines, (ln) =>
    Math.min(
      ...ln.points
        .slice(1)
        .map((p, i) => pointSeg(x, y, [...(ln.points[i] as [number, number]), ...p])),
    ),
  );
  if (l >= 0) return { ...spec, lines: drop(spec.lines, l) };
  for (let i = spec.patches.length - 1; i >= 0; i--) {
    const p = spec.patches[i] as ArenaPatch;
    if (p.x1 <= x && x <= p.x2 && p.y1 <= y && y <= p.y2)
      return { ...spec, patches: drop(spec.patches, i) };
  }
  return null;
}

/** Spec → the simulator's World. */
export function toWorld(spec: ArenaSpec): World {
  const w = new World();
  for (const [x1, y1, x2, y2] of spec.walls) w.addWall([x1, y1], [x2, y2]);
  for (const [x, y] of spec.crates) w.addCrate(x, y);
  for (const l of spec.lines) w.floor.addLine(l.points as Pt[], l.width);
  for (const p of spec.patches) w.floor.addPatch(p.x1, p.y1, p.x2, p.y2, p.color, p.reflection);
  return w;
}

/** Where the arena lies: its bounds, or the box around everything in it. */
export function arenaBounds(spec: ArenaSpec): [number, number, number, number] {
  if (spec.bounds) return spec.bounds;
  const xs: number[] = [0];
  const ys: number[] = [0];
  const add = (x: number, y: number) => {
    xs.push(x);
    ys.push(y);
  };
  for (const [a, b, c, d] of spec.walls) {
    add(a, b);
    add(c, d);
  }
  for (const [x, y] of spec.crates) {
    add(x - 30, y - 30);
    add(x + 30, y + 30);
  }
  for (const l of spec.lines) for (const [x, y] of l.points) add(x, y);
  for (const p of spec.patches) {
    if (p.color === 'NONE') continue;
    add(p.x1, p.y1);
    add(p.x2, p.y2);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPair = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(isNum);
const LIMIT_MM = 20000;

/** JSON text → a checked spec, or the reason it was refused. */
export function parseArena(text: string): { spec: ArenaSpec } | { error: string } {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    return { error: 'not JSON' };
  }
  if (typeof o !== 'object' || o === null) return { error: 'not an arena object' };
  const a = o as Record<string, unknown>;
  if (a.v !== ARENA_VERSION)
    return { error: `version ${String(a.v)}; this page reads ${ARENA_VERSION}` };
  if (typeof a.name !== 'string' || !a.name.trim()) return { error: 'no name' };
  for (const k of ['walls', 'crates', 'lines', 'patches'])
    if (!Array.isArray(a[k])) return { error: `${k} is not a list` };
  const walls = a.walls as unknown[];
  if (!walls.every((w) => Array.isArray(w) && w.length === 4 && w.every(isNum)))
    return { error: 'a wall is not [x1, y1, x2, y2]' };
  if (!(a.crates as unknown[]).every(isPair)) return { error: 'a crate is not [x, y]' };
  const lines = a.lines as { points?: unknown; width?: unknown }[];
  if (
    !lines.every(
      (l) =>
        Array.isArray(l?.points) &&
        l.points.length >= 2 &&
        l.points.every(isPair) &&
        isNum(l.width),
    )
  )
    return { error: 'a line needs 2+ points and a width' };
  const patches = a.patches as Partial<ArenaPatch>[];
  if (
    !patches.every(
      (p) =>
        [p?.x1, p?.y1, p?.x2, p?.y2, p?.reflection].every(isNum) &&
        COLORS.includes(p.color as (typeof COLORS)[number]),
    )
  )
    return { error: 'a patch needs x1, y1, x2, y2, a colour name and a reflection' };
  if (
    a.bounds !== undefined &&
    !(Array.isArray(a.bounds) && a.bounds.length === 4 && a.bounds.every(isNum))
  )
    return { error: 'bounds is not [x1, y1, x2, y2]' };
  const spec = a as unknown as ArenaSpec;
  const coords = [
    ...spec.walls.flat(),
    ...spec.crates.flat(),
    ...spec.lines.flatMap((l) => l.points.flat()),
  ];
  if (coords.some((c) => Math.abs(c) > LIMIT_MM))
    return { error: 'something is more than 20 m out' };
  return {
    spec: {
      v: ARENA_VERSION,
      name: spec.name.trim().slice(0, 60),
      walls: spec.walls,
      crates: spec.crates,
      lines: spec.lines.map((l) => ({ points: l.points, width: l.width })),
      patches: spec.patches.map((p) => ({ ...p })),
      ...(spec.bounds ? { bounds: spec.bounds } : {}),
    },
  };
}
