import { describe, expect, it } from 'vitest';
import {
  clampScale,
  fit,
  followTo,
  initialView,
  MAX_SCALE,
  SHEET_OFFSET,
  MIN_SCALE,
  pan,
  scaleBarMm,
  screenToWorld,
  worldToScreen,
  zoomAt,
} from '../src/core/map/view';

const W = 390;
const H = 600;

describe('map view', () => {
  it('starts centred on the origin, following', () => {
    const v = initialView();
    expect(v.follow).toBe(true);
    expect(worldToScreen(v, W, H, 0, 0)).toEqual([W / 2, H / 2]);
  });

  it('screenToWorld inverts worldToScreen', () => {
    const v = { ox: 120, oy: -40, s: 0.3, follow: false };
    const [sx, sy] = worldToScreen(v, W, H, 500, 250);
    const [x, y] = screenToWorld(v, W, H, sx, sy);
    expect(x).toBeCloseTo(500);
    expect(y).toBeCloseTo(250);
  });

  it('a drag moves the map with the finger and drops Follow', () => {
    const v = initialView();
    const before = worldToScreen(v, W, H, 300, 100);
    const p = pan(v, 25, -10);
    expect(p.follow).toBe(false);
    const after = worldToScreen(p, W, H, 300, 100);
    expect(after[0]).toBeCloseTo(before[0] + 25);
    expect(after[1]).toBeCloseTo(before[1] - 10);
  });

  it('zooming keeps the point under the fingers fixed (when not following)', () => {
    const v = { ox: 0, oy: 0, s: 0.12, follow: false };
    const [wx, wy] = screenToWorld(v, W, H, 80, 120);
    const z = zoomAt(v, W, H, 80, 120, 2);
    expect(z.s).toBeCloseTo(0.24);
    const [sx, sy] = worldToScreen(z, W, H, wx, wy);
    expect(sx).toBeCloseTo(80);
    expect(sy).toBeCloseTo(120);
  });

  it('zooming while following keeps the robot centred', () => {
    const v = { ox: 50, oy: 60, s: 0.12, follow: true };
    const z = zoomAt(v, W, H, 10, 10, 1.5);
    expect(z).toEqual({ ox: 50, oy: 60, s: 0.18, follow: true });
  });

  it('clamps the scale', () => {
    expect(clampScale(100)).toBe(MAX_SCALE);
    expect(clampScale(0)).toBe(MIN_SCALE);
  });

  it('follows the pose', () => {
    const v = followTo(initialView(), { x: 10, y: 20, h: 0 });
    expect([v.ox, v.oy]).toEqual([10, 20]);
    expect(followTo(v, null)).toBe(v);
    expect(followTo(v, { x: 10, y: 20, h: 90 })).toBe(v);
  });

  it('on the Map, centres the robot in the open sheet, not under the tools', () => {
    const [dx, dy] = SHEET_OFFSET;
    const start = initialView(SHEET_OFFSET);
    const [sx0, sy0] = worldToScreen(start, W, H, 0, 0);
    expect(sx0).toBeCloseTo(W / 2 + dx);
    expect(sy0).toBeCloseTo(H / 2 + dy);
    const v = followTo({ ...start, s: 0.5 }, { x: 300, y: -200, h: 0 }, SHEET_OFFSET);
    const [sx, sy] = worldToScreen(v, W, H, 300, -200);
    expect(sx).toBeCloseTo(W / 2 + dx);
    expect(sy).toBeCloseTo(H / 2 + dy);
    expect(followTo(v, { x: 300, y: -200, h: 45 }, SHEET_OFFSET)).toBe(v);
  });

  it('fits bounds inside the margins', () => {
    const v = fit(initialView(), W, H, { minX: -1000, maxX: 1000, minY: -500, maxY: 500 }, 40);
    const [, top] = worldToScreen(v, W, H, 1000, 0);
    const [, bottom] = worldToScreen(v, W, H, -1000, 0);
    expect(top).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(bottom).toBeLessThanOrEqual(H - 40 + 1e-6);
    expect(v.follow).toBe(false);
  });

  it('picks a tidy scale-bar length', () => {
    expect(scaleBarMm(0.12)).toBe(500);
    expect(scaleBarMm(1)).toBe(50);
  });
});
