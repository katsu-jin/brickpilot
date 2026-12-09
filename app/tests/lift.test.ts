import { describe, expect, it } from 'vitest';
import { LiftDrag, pctFromY, spreadMarks } from '../src/core/input/lift';

describe('lift rail input', () => {
  it('maps y on the rail to 0…100 % (top is high), clamped', () => {
    expect(pctFromY(100, 100, 200)).toBe(100);
    expect(pctFromY(300, 100, 200)).toBe(0);
    expect(pctFromY(200, 100, 200)).toBe(50);
    expect(pctFromY(-50, 100, 200)).toBe(100);
    expect(pctFromY(999, 100, 200)).toBe(0);
    expect(pctFromY(10, 0, 0)).toBe(0);
  });

  it('throttles a drag to one send per window and always sends the final value', () => {
    const d = new LiftDrag(150);
    expect(d.move(10, 0)).toBe(10);
    expect(d.move(20, 100)).toBe(null);
    expect(d.move(30, 149)).toBe(null);
    expect(d.move(40, 150)).toBe(40);
    expect(d.move(40, 400)).toBe(null); // unchanged value is not resent
    expect(d.move(55, 420)).toBe(55);
    expect(d.move(60, 430)).toBe(null);
    expect(d.end()).toBe(60);
    expect(d.end()).toBe(null);
  });

  it('end sends nothing when the last value already went out', () => {
    const d = new LiftDrag(150);
    d.move(70, 0);
    expect(d.end()).toBe(null);
  });

  it('spreads preset marks so labels never overlap, keeping true heights when they fit', () => {
    expect(spreadMarks([0, 35, 100], 200, 40)).toEqual([0, 70, 200]);
    expect(spreadMarks([0, 5, 100], 200, 40)).toEqual([0, 40, 200]);
    expect(spreadMarks([0, 98, 100], 200, 40)).toEqual([0, 160, 200]);
  });

  it('drops the middle marks when the rail is too short for all of them', () => {
    expect(spreadMarks([0, 35, 100], 51, 48)).toEqual([0, null, 51]);
    expect(spreadMarks([0, 35, 100], 95, 48)).toEqual([0, null, 95]);
    expect(spreadMarks([0, 35, 100], 96, 48)).toEqual([0, 48, 96]);
  });

  it('keeps only Floor when the rail is shorter than one gap, so marks never sit closer', () => {
    expect(spreadMarks([0, 35, 100], 47, 48)).toEqual([0, null, null]);
    expect(spreadMarks([0, 100], 20, 48)).toEqual([0, null]);
    expect(spreadMarks([0, 100], 48, 48)).toEqual([0, 48]);
  });
});
