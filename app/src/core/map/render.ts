// Draws a MapModel on a 2D canvas (04-APP §5.3): 10 cm grid, truth layer (Demo), obstacle hits,
// scan rays, path, origin marker and robot. Used by the Map screen and the Sim page.
// The path is one Path2D in odometry mm, rebuilt only when it changes; pan and zoom only change
// the canvas transform, so 5,000 points stay a single stroke per frame.
import { BIN_MM, obstaclePoint, type MapModel, type Scan } from './mapModel';
import type { TruthShape } from './truth';
import { worldToScreen, type View } from './view';

export interface MapColors {
  ink: string;
  pencil: string;
  rule: string;
  info: string;
}

export interface DrawOptions {
  /** Canvas size in CSS px and the device pixel ratio. */
  w: number;
  h: number;
  dpr: number;
  colors: MapColors;
  truth?: TruthShape | null;
  /** The link is not ready: the robot is drawn hollow (its last known place, not a live one). */
  stale?: boolean;
}

/** A sweep breaks where neighbouring ranges jump by more than this (a gap, not a wall). */
export const SWEEP_JUMP_MM = 150;
/** Rays fade in over this many screen px from where the scan stood, so the origin is no grey knot. */
const RAY_FADE_PX = 110;

/**
 * Splits a scan's flat [h, d, h, d, …] rays into runs the sweep outline joins: a run breaks at a
 * missing reading (d < 0) and where neighbouring ranges jump by more than SWEEP_JUMP_MM.
 * Returns ray indices (0, 1, 2 … into the h/d pairs).
 */
export function sweepRuns(rays: ArrayLike<number>): number[][] {
  const runs: number[][] = [];
  let run: number[] | null = null;
  let lastD = NaN;
  for (let i = 0; 2 * i + 1 < rays.length; i++) {
    const d = rays[2 * i + 1] ?? NaN;
    if (!(d >= 0)) {
      run = null;
      continue;
    }
    if (!run || Math.abs(d - lastD) > SWEEP_JUMP_MM) runs.push((run = []));
    run.push(i);
    lastD = d;
  }
  return runs;
}

/** `#rrggbb` → `rgba(…, a)`; any other colour string is returned as it is. */
function withAlpha(c: string, a: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (!m) return c;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h ?? '0', 16));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** The last finished scan's nearest hit, in odometry mm (where the Map writes its note). */
export function nearestHit(
  model: MapModel,
): { x: number; y: number; d: number; h: number; scan: Scan } | null {
  for (let i = model.scans.length - 1; i >= 0; i--) {
    const s = model.scans[i];
    if (!s?.done) continue;
    if (!s.nearest) return null;
    const [x, y] = obstaclePoint(
      { ...s.origin, h: s.nearest.h },
      s.nearest.d,
      model.sensorOffsetMm,
    );
    return { x, y, d: s.nearest.d, h: s.nearest.h, scan: s };
  }
  return null;
}

export class MapRenderer {
  private path: Path2D | null = null;
  private pathVersion = -1;
  private rays: Path2D[] = [];
  private sweeps: Path2D[] = [];
  private raysVersion = -1;

  draw(ctx: CanvasRenderingContext2D, model: MapModel, v: View, o: DrawOptions): void {
    const { w, h, dpr, colors } = o;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.grid(ctx, v, o);
    // World transform: odometry mm → device px (x up, y right).
    const s = v.s * dpr;
    const toWorld = () =>
      ctx.setTransform(0, -s, s, 0, dpr * (w / 2 - v.oy * v.s), dpr * (h / 2 + v.ox * v.s));
    if (o.truth) {
      toWorld();
      this.truth(ctx, o.truth, v.s, colors.info);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.hits(ctx, model, v, o);
    toWorld();
    this.scans(ctx, model, v.s, colors);
    if (this.pathVersion !== model.pathVersion) {
      this.path = buildPath(model);
      this.pathVersion = model.pathVersion;
    }
    if (this.path) {
      ctx.strokeStyle = colors.ink;
      ctx.lineWidth = 2 / v.s;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash([]);
      ctx.stroke(this.path);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.marks(ctx, model, v, o);
  }

  private grid(ctx: CanvasRenderingContext2D, v: View, o: DrawOptions): void {
    const { w, h, colors } = o;
    const [x0, y0] = [v.ox - h / 2 / v.s, v.oy - w / 2 / v.s];
    const [x1, y1] = [v.ox + h / 2 / v.s, v.oy + w / 2 / v.s];
    const layer = (step: number, alpha: number, width: number) => {
      if (step * v.s < 6) return;
      ctx.beginPath();
      for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
        const sy = Math.round(h / 2 - (x - v.ox) * v.s) + 0.5;
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) {
        const sx = Math.round(w / 2 + (y - v.oy) * v.s) + 0.5;
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    ctx.strokeStyle = colors.rule;
    ctx.setLineDash([]);
    layer(100, 0.75, 1); // 10 cm
    ctx.strokeStyle = colors.pencil;
    layer(1000, 0.45, 1); // 1 m
    layer(10000, 0.6, 1.5); // 10 m, when zoomed far out
    ctx.globalAlpha = 1;
  }

  private truth(ctx: CanvasRenderingContext2D, t: TruthShape, s: number, info: string): void {
    ctx.strokeStyle = info;
    ctx.fillStyle = info;
    ctx.lineCap = 'butt';
    // Floor: patches as a faint wash, the line as tape at its real width.
    ctx.globalAlpha = 0.08;
    for (const p of t.patches) {
      ctx.beginPath();
      p.corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 0.14;
    ctx.lineJoin = 'round';
    for (const l of t.lines) {
      ctx.beginPath();
      l.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.lineWidth = l.width;
      ctx.stroke();
    }
    // Walls and crates: dashed outlines.
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([6 / s, 4 / s]);
    ctx.lineWidth = 1.5 / s;
    ctx.beginPath();
    for (const [[ax, ay], [bx, by]] of t.walls) {
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    ctx.setLineDash([3 / s, 3 / s]);
    ctx.lineWidth = 1.25 / s;
    for (const c of t.crates) {
      if (c.held) continue;
      ctx.strokeRect(c.at[0] - 30, c.at[1] - 30, 60, 60);
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  private hits(ctx: CanvasRenderingContext2D, model: MapModel, v: View, o: DrawOptions): void {
    if (model.bins.size === 0) return;
    const { w, h } = o;
    const size = Math.max(3, BIN_MM * v.s * 0.75);
    const half = size / 2;
    // Four opacity steps by hit count, one fill each.
    const steps = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (const b of model.bins.values()) {
      const [sx, sy] = worldToScreen(v, w, h, b.x, b.y);
      if (sx < -size || sy < -size || sx > w + size || sy > h + size) continue;
      steps[Math.min(3, b.n - 1)]?.rect(sx - half, sy - half, size, size);
    }
    ctx.fillStyle = o.colors.ink;
    const alphas = [0.3, 0.5, 0.7, 0.9];
    steps.forEach((p, i) => {
      ctx.globalAlpha = alphas[i] ?? 1;
      ctx.fill(p);
    });
    ctx.globalAlpha = 1;
  }

  private scans(ctx: CanvasRenderingContext2D, model: MapModel, s: number, c: MapColors): void {
    if (this.raysVersion !== model.version) {
      this.rays = [];
      this.sweeps = [];
      for (const sc of model.scans) {
        const rays = new Path2D();
        const sweep = new Path2D();
        for (const run of sweepRuns(sc.rays)) {
          run.forEach((k, j) => {
            const [x, y] = obstaclePoint(
              { ...sc.origin, h: sc.rays[2 * k] ?? NaN },
              sc.rays[2 * k + 1] ?? NaN,
              model.sensorOffsetMm,
            );
            rays.moveTo(sc.origin.x, sc.origin.y);
            rays.lineTo(x, y);
            if (j) sweep.lineTo(x, y);
            else sweep.moveTo(x, y);
          });
        }
        this.rays.push(rays);
        this.sweeps.push(sweep);
      }
      this.raysVersion = model.version;
    }
    ctx.setLineDash([]);
    ctx.lineJoin = 'round';
    const n = this.rays.length;
    this.rays.forEach((rays, i) => {
      const last = i === n - 1;
      const sc = model.scans[i];
      // Rays: a faint ink fan that fades in from where the scan stood.
      if (sc) {
        const g = ctx.createRadialGradient(
          sc.origin.x,
          sc.origin.y,
          0,
          sc.origin.x,
          sc.origin.y,
          RAY_FADE_PX / s,
        );
        g.addColorStop(0, withAlpha(c.ink, 0));
        g.addColorStop(1, c.ink);
        ctx.strokeStyle = g;
        ctx.globalAlpha = last ? 0.12 : 0.05;
        ctx.lineWidth = 0.75 / s;
        ctx.stroke(rays);
      }
      // Sweep: the outline the hits draw, in pencil so it never reads as the driven path.
      const sweep = this.sweeps[i];
      if (!sweep) return;
      ctx.strokeStyle = c.pencil;
      ctx.globalAlpha = last ? 0.8 : 0.35;
      ctx.lineWidth = 1 / s;
      ctx.stroke(sweep);
    });
    ctx.globalAlpha = 1;
  }

  /** Screen-space marks that keep their size at any zoom: origin, nearest hit, robot. */
  private marks(ctx: CanvasRenderingContext2D, model: MapModel, v: View, o: DrawOptions): void {
    const { w, h, colors } = o;
    ctx.strokeStyle = colors.ink;
    ctx.fillStyle = colors.ink;
    ctx.setLineDash([]);
    const [ox, oy] = worldToScreen(v, w, h, 0, 0);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(ox, oy, 6, 0, Math.PI * 2);
    ctx.moveTo(ox - 11, oy);
    ctx.lineTo(ox + 11, oy);
    ctx.moveTo(ox, oy - 11);
    ctx.lineTo(ox, oy + 11);
    ctx.stroke();

    const hit = nearestHit(model);
    if (hit) {
      const [hx, hy] = worldToScreen(v, w, h, hit.x, hit.y);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hx, hy, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    const p = model.pose;
    if (!p) return;
    const [rx, ry] = worldToScreen(v, w, h, p.x, p.y);
    ctx.translate(rx, ry);
    ctx.rotate((p.h * Math.PI) / 180);
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(10, 10);
    ctx.lineTo(0, 5);
    ctx.lineTo(-10, 10);
    ctx.closePath();
    if (o.stale) {
      // Last known place: hollow, so it can't be mistaken for a live robot.
      ctx.lineWidth = 1.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else ctx.fill();
    ctx.setTransform(o.dpr, 0, 0, o.dpr, 0, 0);
  }
}

function buildPath(model: MapModel): Path2D | null {
  const { xy, n } = model.path;
  if (n === 0) return null;
  const p = new Path2D();
  let pen = false;
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i] ?? NaN;
    if (Number.isNaN(x)) {
      pen = false;
      continue;
    }
    const y = xy[2 * i + 1] ?? NaN;
    if (pen) p.lineTo(x, y);
    else {
      p.moveTo(x, y);
      p.lineTo(x, y); // a lone point still shows (round cap)
      pen = true;
    }
  }
  return p;
}
