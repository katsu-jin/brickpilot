// The Map's model (04-APP §4.8): path, obstacle grid and scan rays in odometry millimetres.
// Robot frame: x forward at zero, y to the right, heading clockwise positive (02 §4.3).
// Framework-free; the store feeds it, the Map screen and the Sim page draw it (./render).

export const PATH_STEP_MM = 10;
export const PATH_CAP = 5000;
export const BIN_MM = 20;
export const OBSTACLE_MAX_MM = 1500;
export const MAX_SCANS = 3;
/** Bins kept at most (a 3 × 3 m room is 22,500 cells); new cells beyond this are dropped. */
export const MAX_BINS = 20000;

export interface Pose {
  x: number;
  y: number;
  h: number;
}

export interface Bin {
  x: number;
  y: number;
  n: number;
}

export interface Scan {
  /** Robot pose when the scan started: every ray starts here. */
  origin: Pose;
  /** Flat [h, d, h, d, …]; d = -1 means no reading in that direction. */
  rays: number[];
  /** From `AUTO_DONE name=SCAN min_h min_d`; null until then, or when it failed. */
  nearest: { h: number; d: number } | null;
  done: boolean;
}

/** The parts of a `T` line the map uses. */
export interface PoseSample {
  t?: number;
  x?: number;
  y?: number;
  h?: number;
  d?: number | null;
}

export interface MapSnapshot {
  xy: Float32Array;
  n: number;
  length: number;
  bins: Map<string, Bin>;
  hits: number;
  scans: Scan[];
}

export interface Bounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Screen position of a robot-frame point (04 §4.8): +x is up, +y is right. */
export function toScreen(
  x: number,
  y: number,
  cx: number,
  cy: number,
  s: number,
): [number, number] {
  return [cx + y * s, cy - x * s];
}

/** The point `dist` mm ahead of a pose along its heading. */
export function ahead(p: Pose, dist: number): [number, number] {
  const r = (p.h * Math.PI) / 180;
  return [p.x + dist * Math.cos(r), p.y + dist * Math.sin(r)];
}

/** Where a distance reading lands: the sensor sits `offset` mm ahead of the centre. */
export function obstaclePoint(p: Pose, d: number, offset: number): [number, number] {
  return ahead(p, d + offset);
}

const num = (v: string | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export class MapModel {
  /** Distance sensor ahead of the robot centre (Settings, default 80). */
  sensorOffsetMm = 186;
  pose: Pose | null = null;
  /** Bumped on every change (redraw); pathVersion only when the path changes (rebuild its Path2D). */
  version = 0;
  pathVersion = 0;
  bins = new Map<string, Bin>();
  hits = 0;
  maxBin = 0;
  scans: Scan[] = [];
  pathLengthMm = 0;

  private xy = new Float32Array(PATH_CAP * 2);
  private n = 0;
  private lastT: number | null = null;
  /** Last appended point (not a break), or null after a break. */
  private tail: [number, number] | null = null;

  /** Points oldest first: `xy[2i], xy[2i+1]`; NaN x marks a break between segments. */
  get path(): { xy: Float32Array; n: number } {
    return { xy: this.xy, n: this.n };
  }

  get lastScan(): Scan | null {
    return this.scans.at(-1) ?? null;
  }

  onTelemetry(t: PoseSample): void {
    if (typeof t.t === 'number') {
      if (this.lastT !== null && t.t < this.lastT) this.pushBreak();
      this.lastT = t.t;
    }
    if (typeof t.x !== 'number' || typeof t.y !== 'number') return;
    const pose = { x: t.x, y: t.y, h: typeof t.h === 'number' ? t.h : (this.pose?.h ?? 0) };
    const moved =
      !this.pose || pose.x !== this.pose.x || pose.y !== this.pose.y || pose.h !== this.pose.h;
    this.pose = pose;
    if (moved) this.version++;
    this.appendPose(pose.x, pose.y);
    const d = t.d;
    if (typeof d === 'number' && d >= 0 && d < OBSTACLE_MAX_MM) {
      this.addHit(...obstaclePoint(pose, d, this.sensorOffsetMm));
    }
  }

  onRadar(h: number | undefined, d: number | null | undefined): void {
    if (typeof h !== 'number') return;
    let s = this.lastScan;
    if (!s || s.done) s = this.openScan();
    s.rays.push(h, typeof d === 'number' && d >= 0 ? d : -1);
    this.version++;
  }

  onEvent(code: string, kv: Record<string, string>): void {
    switch (code) {
      case 'AUTO_START':
        if (kv.name === 'SCAN') this.openScan();
        break;
      case 'AUTO_DONE':
      case 'AUTO_FAIL': {
        const s = this.lastScan;
        if (kv.name !== 'SCAN' || !s || s.done) break;
        s.done = true;
        const h = num(kv.min_h);
        const d = num(kv.min_d);
        s.nearest = code === 'AUTO_DONE' && h !== null && d !== null && d >= 0 ? { h, d } : null;
        this.version++;
        break;
      }
      case 'ZEROED':
        this.clear();
        this.pose = null;
        break;
      default:
        break;
    }
  }

  /** Empty the map (the pose stays). Returns what was there, for Undo. */
  clear(): MapSnapshot {
    const snap: MapSnapshot = {
      xy: this.xy.slice(0, this.n * 2),
      n: this.n,
      length: this.pathLengthMm,
      bins: this.bins,
      hits: this.hits,
      scans: this.scans,
    };
    this.n = 0;
    this.tail = null;
    this.pathLengthMm = 0;
    this.bins = new Map();
    this.hits = 0;
    this.maxBin = 0;
    this.scans = [];
    this.pathVersion++;
    this.version++;
    return snap;
  }

  restore(s: MapSnapshot): void {
    this.xy.fill(0);
    this.xy.set(s.xy);
    this.n = s.n;
    const lx = s.n > 0 ? (s.xy[2 * s.n - 2] ?? NaN) : NaN;
    this.tail = Number.isNaN(lx) ? null : [lx, s.xy[2 * s.n - 1] ?? NaN];
    this.pathLengthMm = s.length;
    this.bins = s.bins;
    this.hits = s.hits;
    this.maxBin = 0;
    for (const b of s.bins.values()) this.maxBin = Math.max(this.maxBin, b.n);
    this.scans = s.scans;
    this.pathVersion++;
    this.version++;
  }

  /** Extent of everything drawn (path, hits, scan origins and rays); null when empty. */
  bounds(): Bounds | null {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const add = (x: number, y: number) => {
      if (Number.isNaN(x)) return;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    };
    for (let i = 0; i < this.n; i++) add(this.xy[2 * i] ?? NaN, this.xy[2 * i + 1] ?? NaN);
    for (const b of this.bins.values()) add(b.x, b.y);
    for (const s of this.scans) {
      add(s.origin.x, s.origin.y);
      for (let i = 0; i < s.rays.length; i += 2) {
        const d = s.rays[i + 1] ?? NaN;
        if (d >= 0)
          add(...obstaclePoint({ ...s.origin, h: s.rays[i] ?? NaN }, d, this.sensorOffsetMm));
      }
    }
    if (this.pose) add(this.pose.x, this.pose.y);
    return minX === Infinity ? null : { minX, maxX, minY, maxY };
  }

  private openScan(): Scan {
    const s: Scan = {
      origin: { ...(this.pose ?? { x: 0, y: 0, h: 0 }) },
      rays: [],
      nearest: null,
      done: false,
    };
    this.scans = [...this.scans.slice(-(MAX_SCANS - 1)), s];
    this.version++;
    return s;
  }

  private appendPose(x: number, y: number): void {
    const tail = this.tail;
    if (tail) {
      const step = Math.hypot(x - tail[0], y - tail[1]);
      if (step < PATH_STEP_MM) return;
      this.pathLengthMm += step;
    }
    this.push(x, y);
    this.tail = [x, y];
  }

  private pushBreak(): void {
    if (this.n === 0 || Number.isNaN(this.xy[2 * this.n - 2] ?? NaN)) return;
    this.push(NaN, NaN);
    this.tail = null;
  }

  private push(x: number, y: number): void {
    if (this.n >= PATH_CAP) this.decimate();
    this.xy[2 * this.n] = x;
    this.xy[2 * this.n + 1] = y;
    this.n++;
    this.pathVersion++;
    this.version++;
  }

  /** Thin the oldest half to every 2nd point, keeping breaks and the ends of each segment. */
  private decimate(): void {
    const half = this.n >> 1;
    const xy = this.xy;
    const isBreak = (i: number) => i >= 0 && i < this.n && Number.isNaN(xy[2 * i] ?? NaN);
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      const keep = i >= half || i % 2 === 0 || isBreak(i) || isBreak(i - 1) || isBreak(i + 1);
      if (!keep) continue;
      xy[2 * w] = xy[2 * i] ?? NaN;
      xy[2 * w + 1] = xy[2 * i + 1] ?? NaN;
      w++;
    }
    this.n = w;
  }

  private addHit(x: number, y: number): void {
    const bx = Math.round(x / BIN_MM);
    const by = Math.round(y / BIN_MM);
    const key = `${bx},${by}`;
    let b = this.bins.get(key);
    if (!b) {
      if (this.bins.size >= MAX_BINS) return;
      b = { x: bx * BIN_MM, y: by * BIN_MM, n: 0 };
      this.bins.set(key, b);
    }
    b.n++;
    this.hits++;
    if (b.n > this.maxBin) this.maxBin = b.n;
    this.version++;
  }
}
