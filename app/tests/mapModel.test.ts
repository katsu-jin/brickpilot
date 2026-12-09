import { describe, expect, it } from 'vitest';
import {
  BIN_MM,
  MapModel,
  MAX_SCANS,
  obstaclePoint,
  PATH_CAP,
  toScreen,
} from '../src/core/map/mapModel';

const T = (x: number, y: number, h = 0, d: number | null = null, t?: number) => ({ x, y, h, d, t });

/** The path's points, oldest first; `null` marks a break. */
function points(m: MapModel): ([number, number] | null)[] {
  const { xy, n } = m.path;
  const out: ([number, number] | null)[] = [];
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i] ?? NaN;
    out.push(Number.isNaN(x) ? null : [x, xy[2 * i + 1] ?? NaN]);
  }
  return out;
}

describe('mapModel transform (04 §4.8)', () => {
  it('maps robot x forward to screen up and y right to screen right', () => {
    expect(toScreen(100, 0, 200, 300, 0.5)).toEqual([200, 250]);
    expect(toScreen(0, 100, 200, 300, 0.5)).toEqual([250, 300]);
  });

  it('puts an obstacle d + offset along the heading (clockwise positive)', () => {
    const [x0, y0] = obstaclePoint({ x: 0, y: 0, h: 0 }, 400, 80);
    expect(x0).toBeCloseTo(480);
    expect(y0).toBeCloseTo(0);
    const [x1, y1] = obstaclePoint({ x: 100, y: 0, h: 90 }, 200, 0);
    expect(x1).toBeCloseTo(100);
    expect(y1).toBeCloseTo(200); // heading 90 faces +y (right)
  });
});

describe('mapModel path', () => {
  it('appends a pose only after it has moved at least 10 mm', () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0));
    m.onTelemetry(T(5, 0));
    m.onTelemetry(T(9, 4));
    m.onTelemetry(T(12, 0));
    expect(points(m)).toEqual([
      [0, 0],
      [12, 0],
    ]);
    expect(m.pathLengthMm).toBeCloseTo(12);
  });

  it('bumps pathVersion only when the path changes', () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0));
    const v = m.pathVersion;
    m.onTelemetry(T(3, 0));
    expect(m.pathVersion).toBe(v);
    m.onTelemetry(T(30, 0));
    expect(m.pathVersion).toBe(v + 1);
  });

  it('caps at 5,000 points by decimating the oldest half', () => {
    const m = new MapModel();
    for (let i = 0; i < PATH_CAP; i++) m.onTelemetry(T(i * 10, 0));
    expect(m.path.n).toBe(PATH_CAP);
    m.onTelemetry(T(PATH_CAP * 10, 0));
    const n = m.path.n;
    expect(n).toBeLessThan(PATH_CAP);
    expect(n).toBeGreaterThan(PATH_CAP * 0.7);
    const pts = points(m);
    // first and newest points survive, order is kept
    expect(pts[0]).toEqual([0, 0]);
    expect(pts.at(-1)).toEqual([PATH_CAP * 10, 0]);
    for (let i = 1; i < pts.length; i++)
      expect(pts[i]?.[0] ?? NaN).toBeGreaterThan(pts[i - 1]?.[0] ?? NaN);
  });

  it('breaks the path when the hub clock goes backwards (program restarted)', () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0, 0, null, 1000));
    m.onTelemetry(T(100, 0, 0, null, 1100));
    m.onTelemetry(T(0, 0, 0, null, 50));
    m.onTelemetry(T(0, 50, 0, null, 150));
    expect(points(m)).toEqual([[0, 0], [100, 0], null, [0, 0], [0, 50]]);
    expect(m.pathLengthMm).toBeCloseTo(150);
  });

  it('ignores telemetry without a pose', () => {
    const m = new MapModel();
    m.onTelemetry({ d: 300 });
    expect(m.path.n).toBe(0);
    expect(m.hits).toBe(0);
    expect(m.pose).toBeNull();
  });
});

describe('mapModel obstacles', () => {
  it('bins valid readings under 1500 mm into a 20 mm grid with counts', () => {
    const m = new MapModel();
    m.sensorOffsetMm = 80;
    m.onTelemetry(T(0, 0, 0, 400));
    m.onTelemetry(T(0, 0, 0, 405)); // same bin (480 → 485)
    m.onTelemetry(T(0, 0, 0, 1499));
    m.onTelemetry(T(0, 0, 0, 1500)); // too far
    m.onTelemetry(T(0, 0, 0, null)); // no reading
    expect(m.hits).toBe(3);
    const bins = [...m.bins.values()];
    expect(bins).toHaveLength(2);
    const near = bins.find((b) => b.x < 1000);
    expect(near?.n).toBe(2);
    expect(near?.x).toBe(Math.round(480 / BIN_MM) * BIN_MM);
    expect(m.maxBin).toBe(2);
  });
});

describe('mapModel scans', () => {
  it('draws R samples as rays from the pose at AUTO_START name=SCAN and keeps the result', () => {
    const m = new MapModel();
    m.onTelemetry(T(200, 100, 30));
    m.onEvent('AUTO_START', { name: 'SCAN' });
    m.onTelemetry(T(300, 100, 30)); // moves after the start: the origin stays
    m.onRadar(0, 500);
    m.onRadar(2, null);
    m.onEvent('AUTO_DONE', { name: 'SCAN', min_h: '0', min_d: '500' });
    expect(m.scans).toHaveLength(1);
    const s = m.scans[0];
    expect(s?.origin).toEqual({ x: 200, y: 100, h: 30 });
    expect(s?.rays).toEqual([0, 500, 2, -1]);
    expect(s?.nearest).toEqual({ h: 0, d: 500 });
    expect(s?.done).toBe(true);
    expect(m.lastScan).toBe(s);
  });

  it('keeps the last 3 scans', () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0));
    for (let i = 0; i < 5; i++) {
      m.onEvent('AUTO_START', { name: 'SCAN' });
      m.onRadar(i, 100 + i);
    }
    expect(m.scans).toHaveLength(MAX_SCANS);
    expect(m.scans[0]?.rays[0]).toBe(2);
  });

  it('opens a scan for R lines that arrive without a start (connected mid-scan)', () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0));
    m.onRadar(10, 300);
    expect(m.scans).toHaveLength(1);
  });

  it('a failed scan has no nearest point', () => {
    const m = new MapModel();
    m.onEvent('AUTO_START', { name: 'SCAN' });
    m.onEvent('AUTO_FAIL', { name: 'SCAN', reason: 'aborted' });
    expect(m.scans[0]?.done).toBe(true);
    expect(m.scans[0]?.nearest).toBeNull();
  });

  it('other behaviours do not open scans', () => {
    const m = new MapModel();
    m.onEvent('AUTO_START', { name: 'HOME' });
    expect(m.scans).toHaveLength(0);
  });
});

describe('mapModel clear, undo and zero', () => {
  const filled = () => {
    const m = new MapModel();
    m.onTelemetry(T(0, 0, 0, 300));
    m.onTelemetry(T(100, 0, 0, 300));
    m.onEvent('AUTO_START', { name: 'SCAN' });
    m.onRadar(0, 400);
    return m;
  };

  it('clear empties everything but the pose and restore brings it back', () => {
    const m = filled();
    const before = points(m);
    const snap = m.clear();
    expect(m.path.n).toBe(0);
    expect(m.hits).toBe(0);
    expect(m.bins.size).toBe(0);
    expect(m.scans).toHaveLength(0);
    expect(m.pathLengthMm).toBe(0);
    expect(m.pose).toEqual({ x: 100, y: 0, h: 0 });
    m.restore(snap);
    expect(points(m)).toEqual(before);
    expect(m.hits).toBe(2);
    expect(m.scans).toHaveLength(1);
    expect(m.pathLengthMm).toBeCloseTo(100);
  });

  it('E ZEROED clears the map: the old frame no longer matches odometry', () => {
    const m = filled();
    const v = m.version;
    m.onEvent('ZEROED', {});
    expect(m.path.n).toBe(0);
    expect(m.scans).toHaveLength(0);
    expect(m.version).toBeGreaterThan(v);
    m.onTelemetry(T(0, 0));
    expect(points(m)).toEqual([[0, 0]]);
  });

  it('bounds() covers path, hits and scan origins', () => {
    const m = filled();
    const b = m.bounds();
    expect(b?.minX).toBeLessThanOrEqual(0);
    expect(b?.maxX).toBeGreaterThanOrEqual(380);
    expect(new MapModel().bounds()).toBeNull();
  });
});
