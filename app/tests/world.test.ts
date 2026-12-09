import { describe, expect, it } from 'vitest';
import { DEMO_LOOP, Floor, demoWorld, pyRound } from '../src/core/sim/world';

describe('world floor', () => {
  it('samples like the hub mock (tests/hub/mock/world.py Floor)', () => {
    const f = new Floor()
      .addLine(
        [
          [0, 0],
          [1000, 0],
        ],
        20,
      )
      .addPatch(500, -50, 600, 50, 'GREEN', 40);
    // Reference values printed by the Python Floor for the same map.
    const want: [number, number, string, number][] = [
      [100, 0, 'BLACK', 10],
      [100, 10, 'WHITE', 50],
      [100, 12, 'WHITE', 60],
      [100, 14, 'WHITE', 70],
      [100, 18, 'WHITE', 90],
      [100, 30, 'WHITE', 90],
      [550, 0, 'GREEN', 40],
      [-100, 0, 'WHITE', 90],
      [100, -6, 'BLACK', 30],
    ];
    for (const [x, y, color, reflection] of want)
      expect(f.sample(x, y)).toEqual({ color, reflection });
  });

  it('rounds halves to even, as Python', () => {
    expect([0.5, 1.5, 2.5, 2.4, 2.6].map(pyRound)).toEqual([0, 2, 2, 2, 3]);
  });

  it('demo world: arena, three crates off the +x lane, a closed loop with green and red patches', () => {
    const w = demoWorld();
    expect(w.walls).toHaveLength(4);
    expect(w.crates).toHaveLength(3);
    for (const c of w.crates) expect(Math.abs(c.y)).toBeGreaterThan(200);
    expect(DEMO_LOOP[0]).toEqual(DEMO_LOOP[DEMO_LOOP.length - 1]);
    expect(w.floorAt(0, 0)).toEqual({ color: 'WHITE', reflection: 90 });
    expect(w.floorAt(-1000, 0).color).toBe('GREEN');
    expect(w.floorAt(1000, 0).color).toBe('RED');
    expect(w.floorAt(1000, 300)).toEqual({ color: 'BLACK', reflection: 10 });
    // Straight ahead from the start, the sensor sees the far wall, not a crate.
    expect(w.raycast(80, 0, 0)).toBeCloseTo(1420);
  });
});
