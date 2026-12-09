// The Sim page's signature move: the pass/fail check drawn on the sheet where it was judged, and the
// editor's draft. Canvas drawing in CSS px over MapRenderer's output.
import type { Mark } from '../core/sim/run';

type ToScreen = (x: number, y: number) => [number, number];

export interface MarkColors {
  ink: string;
  pencil: string;
  info: string;
  ok: string;
  bad: string;
  paper: string;
}

const deg = (v: number) => {
  const n = Math.round(v);
  return `${n < 0 ? '−' : ''}${Math.abs(n)}°`;
};

/** A label with a paper halo so it reads over the grid and the hits. */
function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  c: string,
  paper: string,
  weight = 600,
) {
  ctx.font = `${weight} 13px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  ctx.strokeStyle = paper;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = c;
  ctx.fillText(text, x, y);
}

export function drawMarks(
  ctx: CanvasRenderingContext2D,
  marks: Mark[],
  pass: boolean,
  toScreen: ToScreen,
  scale: number,
  c: MarkColors,
): void {
  const tone = pass ? c.ok : c.bad;
  ctx.setLineDash([]);
  for (const m of marks) {
    if (m.k === 'scan') {
      const [fx, fy] = toScreen(...m.from);
      const [tx, ty] = toScreen(...m.truth);
      const [mx, my] = toScreen(...m.measured);
      // The tolerance wedge around the true bearing, out to the true range.
      const a = Math.atan2(ty - fy, tx - fx);
      const r = Math.hypot(tx - fx, ty - fy);
      const tol = (10 * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.arc(fx, fy, r, a - tol, a + tol);
      ctx.closePath();
      ctx.fillStyle = tone;
      ctx.globalAlpha = 0.12;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
      ctx.strokeStyle = tone;
      ctx.stroke();
      // Measured: ink line and ring. True: Info Blue ring.
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(mx, my);
      ctx.lineWidth = 2;
      ctx.strokeStyle = c.ink;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(tx, ty, 9, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = c.info;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(mx, my, 13, 0, Math.PI * 2);
      ctx.strokeStyle = c.ink;
      ctx.stroke();
      // The surveyor's note on a ruled leader, away from the scan origin.
      const dir = mx >= fx ? 1 : -1;
      const lx = mx + dir * 44;
      const ly = my - 40;
      ctx.beginPath();
      ctx.moveTo(mx + dir * 9, my - 9);
      ctx.lineTo(lx, ly);
      ctx.lineTo(lx + dir * 150, ly);
      ctx.lineWidth = 1;
      ctx.strokeStyle = c.ink;
      ctx.stroke();
      ctx.textAlign = dir > 0 ? 'left' : 'right';
      const x0 = lx + dir * 4;
      label(
        ctx,
        `nearest ${Math.round(m.dMeasured)} mm at ${deg(m.hMeasured)}`,
        x0,
        ly - 7,
        c.ink,
        c.paper,
      );
      label(
        ctx,
        `true ${Math.round(m.dTrue)} mm at ${deg(m.hTrue)}`,
        x0,
        ly + 17,
        c.info,
        c.paper,
        500,
      );
      ctx.textAlign = 'left';
    } else if (m.k === 'ring') {
      const [x, y] = toScreen(...m.at);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(8, m.r * scale), 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = tone;
      ctx.stroke();
    } else {
      const [x, y] = toScreen(...m.at);
      const h = Math.max(6, m.half * scale) + 6;
      ctx.lineWidth = 2;
      ctx.strokeStyle = tone;
      ctx.strokeRect(x - h, y - h, 2 * h, 2 * h);
    }
  }
}

export type Draft =
  | { k: 'wall'; a: [number, number]; b: [number, number] }
  | { k: 'line'; pts: [number, number][]; hover: [number, number] | null }
  | { k: 'patch'; a: [number, number]; b: [number, number]; color: string };

/** The editor's shape in progress: ink, dashed, so it never reads as placed. */
export function drawDraft(
  ctx: CanvasRenderingContext2D,
  d: Draft,
  toScreen: ToScreen,
  c: MarkColors,
): void {
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = c.ink;
  ctx.beginPath();
  if (d.k === 'wall') {
    ctx.moveTo(...toScreen(...d.a));
    ctx.lineTo(...toScreen(...d.b));
  } else if (d.k === 'line') {
    const pts = d.hover ? [...d.pts, d.hover] : d.pts;
    pts.forEach((p, i) => (i ? ctx.lineTo(...toScreen(...p)) : ctx.moveTo(...toScreen(...p))));
  } else {
    const [ax, ay] = toScreen(...d.a);
    const [bx, by] = toScreen(...d.b);
    ctx.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  }
  ctx.stroke();
  ctx.setLineDash([]);
}
