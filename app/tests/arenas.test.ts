import { describe, expect, it } from 'vitest';
import {
  arenaBounds,
  eraseNear,
  LINE_Y,
  preset,
  parseArena,
  pointSeg,
  PRESETS,
  RANDOM_RULES,
  randomArena,
  toWorld,
} from '../src/core/sim/arenas';

function must<T>(v: T | null | undefined): T {
  if (v == null) throw new Error('missing');
  return v;
}

describe('randomArena (T6.5)', () => {
  it('the same seed gives the same arena', () => {
    for (const s of [1, 42, 90311, 2 ** 31 - 1]) expect(randomArena(s)).toEqual(randomArena(s));
  });

  it('different seeds give different arenas', () => {
    const specs = new Set([1, 2, 3, 4, 5, 6].map((s) => JSON.stringify(randomArena(s).crates)));
    expect(specs.size).toBe(6);
  });

  it('keeps crates clear of the start, each other and the walls; walls clear of the start', () => {
    for (let s = 1; s <= 60; s++) {
      const a = randomArena(s);
      expect(a.crates.length).toBeGreaterThanOrEqual(3);
      expect(a.crates.length).toBeLessThanOrEqual(8);
      for (const [x, y] of a.crates) {
        expect(Math.hypot(x, y)).toBeGreaterThanOrEqual(RANDOM_RULES.startClearMm);
        for (const w of a.walls)
          expect(pointSeg(x, y, w)).toBeGreaterThanOrEqual(RANDOM_RULES.wallGapMm);
      }
      a.crates.forEach(([x, y], i) =>
        a.crates
          .slice(i + 1)
          .forEach(([u, v]) =>
            expect(Math.hypot(x - u, y - v)).toBeGreaterThanOrEqual(RANDOM_RULES.crateGapMm),
          ),
      );
      for (const w of a.walls.slice(4))
        expect(pointSeg(0, 0, w)).toBeGreaterThanOrEqual(RANDOM_RULES.wallStartClearMm);
    }
  });
});

describe('arena specs', () => {
  it('every preset parses, round-trips through JSON and builds a world', () => {
    for (const p of PRESETS) {
      const spec = p.spec();
      const back = parseArena(JSON.stringify(spec));
      expect(back).toEqual({ spec });
      const w = toWorld(spec);
      expect(w.walls.length).toBe(spec.walls.length);
      expect(w.crates.length).toBe(spec.crates.length);
      expect(w.floor.patches.length).toBe(spec.patches.length);
    }
  });

  it('the table has no walls and nothing under the sensor past its edge', () => {
    const t = must(preset('table'));
    const w = toWorld(t);
    expect(w.walls).toEqual([]);
    expect(w.floorAt(0, 0).color).toBe('WHITE');
    expect(w.floorAt(1000, 0)).toEqual({ color: 'NONE', reflection: 0 });
    expect(arenaBounds(t)).toEqual([-300, -400, 900, 400]);
  });

  it('refuses bad JSON with a reason', () => {
    const ok = must(preset('box'));
    expect(parseArena('{')).toEqual({ error: 'not JSON' });
    expect(parseArena(JSON.stringify({ ...ok, v: 2 }))).toHaveProperty('error');
    expect(parseArena(JSON.stringify({ ...ok, name: ' ' }))).toEqual({ error: 'no name' });
    expect(parseArena(JSON.stringify({ ...ok, walls: [[0, 0, 1]] }))).toEqual({
      error: 'a wall is not [x1, y1, x2, y2]',
    });
    expect(
      parseArena(
        JSON.stringify({
          ...ok,
          patches: [{ x1: 0, y1: 0, x2: 1, y2: 1, color: 'PINK', reflection: 4 }],
        }),
      ),
    ).toHaveProperty('error');
    expect(parseArena(JSON.stringify({ ...ok, crates: [[0, 99999]] }))).toEqual({
      error: 'something is more than 20 m out',
    });
  });
});

describe('eraseNear (editor)', () => {
  it('removes the nearest crate, then walls, lines, and the patch under the point', () => {
    const crates = must(preset('crates'));
    expect(eraseNear(crates, 455, 265, 20)?.crates).toHaveLength(5);
    expect(eraseNear(crates, 1500, 0, 20)?.walls).toHaveLength(3);
    expect(eraseNear(crates, 0, 0, 20)).toBeNull();
    const track = must(preset('track'));
    expect(eraseNear(track, 300, LINE_Y + 5, 20)?.lines).toHaveLength(0);
    expect(eraseNear(track, -500, LINE_Y + 35, 20)?.patches).toHaveLength(1);
  });
});
