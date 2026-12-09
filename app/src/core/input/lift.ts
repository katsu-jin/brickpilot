// Lift rail input (04-APP §5.1): pointer position → lift %, and the drag throttle (`L p` at most
// every LIFT_SEND_MS while dragging, the final value always on release). Framework-free.

export const LIFT_SEND_MS = 150;
/** Jog speed for the ▲▼ buttons (`J ±50`). */
export const JOG_SPEED = 50;

/** A y on a vertical rail (top = 100 %, bottom = 0 %) → integer % in 0…100. */
export function pctFromY(y: number, top: number, height: number): number {
  if (!(height > 0)) return 0;
  const f = 1 - (y - top) / height;
  return Math.round(Math.min(1, Math.max(0, f)) * 100);
}

/**
 * Throttles a drag: `move` returns the % to send now, or null while inside the window or when it
 * equals the last sent value; `end` returns the last value if it was never sent, else null.
 */
export class LiftDrag {
  private lastSentAt = -Infinity;
  private sent: number | null = null;
  private latest: number | null = null;

  constructor(private readonly gapMs = LIFT_SEND_MS) {}

  move(p: number, now: number): number | null {
    this.latest = p;
    if (p === this.sent || now - this.lastSentAt < this.gapMs) return null;
    this.lastSentAt = now;
    this.sent = p;
    return p;
  }

  end(): number | null {
    const p = this.latest;
    this.latest = null;
    if (p === null || p === this.sent) return null;
    this.sent = p;
    return p;
  }
}

/**
 * Places preset graduations along a rail of `span` px so labels `gap` px tall never overlap:
 * each keeps its true position when it can and is pushed apart (within 0…span) when it cannot.
 * A rail too short for them all keeps the two ends and drops the middle marks (null); one shorter
 * than `gap` keeps only the first (Floor), so two targets never sit closer than `gap`. Input and
 * output are ordered low → high; output is px from the bottom.
 */
export function spreadMarks(pcts: readonly number[], span: number, gap: number): (number | null)[] {
  if (pcts.length > 1 && span < gap) return pcts.map((_, i) => (i === 0 ? 0 : null));
  if (pcts.length > 2 && span < gap * (pcts.length - 1))
    return pcts.map((_, i) => (i === 0 ? 0 : i === pcts.length - 1 ? span : null));
  const want = pcts.map((p) => (Math.min(100, Math.max(0, p)) / 100) * span);
  const out = [...want];
  for (let i = 1; i < out.length; i++)
    out[i] = Math.max(out[i] as number, (out[i - 1] as number) + gap);
  const over = (out[out.length - 1] ?? 0) - span;
  if (over > 0) {
    out[out.length - 1] = span;
    for (let i = out.length - 2; i >= 0; i--)
      out[i] = Math.min(out[i] as number, (out[i + 1] as number) - gap);
  }
  return out.map((v) => Math.max(0, v));
}
