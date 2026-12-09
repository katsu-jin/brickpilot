import { describe, expect, it } from 'vitest';
import { sweepRuns, SWEEP_JUMP_MM } from '../src/core/map/render';

describe('scan sweep outline', () => {
  it('joins neighbouring readings on one surface', () => {
    expect(sweepRuns([0, 400, 10, 420, 20, 450])).toEqual([[0, 1, 2]]);
  });

  it('breaks at a missing reading', () => {
    expect(sweepRuns([0, 400, 10, -1, 20, 410])).toEqual([[0], [2]]);
  });

  it('breaks where the range jumps (a gap between two surfaces, not a wall)', () => {
    const far = 410 + SWEEP_JUMP_MM + 1;
    expect(sweepRuns([0, 400, 10, 410, 20, far, 30, far + 20])).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(sweepRuns([0, 400, 10, 400 + SWEEP_JUMP_MM])).toEqual([[0, 1]]);
  });

  it('has nothing to draw for an empty scan', () => {
    expect(sweepRuns([])).toEqual([]);
    expect(sweepRuns([0, -1, 10, -1])).toEqual([]);
  });
});
