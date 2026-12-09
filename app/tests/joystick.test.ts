import { describe, expect, it } from 'vitest';
import { stickCurve, stickToDrive } from '../src/core/input/joystick';

describe('stickToDrive (04-APP §5.1)', () => {
  it('centre and the deadzone read as stop', () => {
    expect(stickToDrive(0, 0)).toEqual({ s: 0, t: 0 });
    expect(stickToDrive(0.05, -0.05)).toEqual({ s: 0, t: 0 });
  });

  it('full up is full forward, full down is full reverse', () => {
    expect(stickToDrive(0, -1)).toEqual({ s: 100, t: 0 });
    expect(stickToDrive(0, 1)).toEqual({ s: -100, t: 0 });
  });

  it('full right is a full right turn on the spot', () => {
    expect(stickToDrive(1, 0)).toEqual({ s: 0, t: 100 });
    expect(stickToDrive(-1, 0)).toEqual({ s: 0, t: -100 });
  });

  it('clamps outside the unit circle', () => {
    expect(stickToDrive(0, -3)).toEqual({ s: 100, t: 0 });
  });

  it('applies expo: half stick gives less than half speed', () => {
    const { s } = stickToDrive(0, -0.5);
    expect(s).toBeGreaterThan(20);
    expect(s).toBeLessThan(50);
  });

  it('reduces turn at speed', () => {
    const d = Math.SQRT1_2;
    const { s, t } = stickToDrive(d, -d);
    expect(s).toBe(71);
    expect(t).toBe(Math.round(70.71 * (1 - 0.4 * 0.7071)));
  });

  it('never returns NaN or -0', () => {
    expect(stickToDrive(NaN, 0)).toEqual({ s: 0, t: 0 });
    expect(Object.is(stickToDrive(0, 0.01).s, -0)).toBe(false);
  });
});

describe('stickCurve', () => {
  it('is 0 inside the deadzone, 1 at the rim, and agrees with stickToDrive', () => {
    expect(stickCurve(0.05)).toBe(0);
    expect(stickCurve(1)).toBeCloseTo(1);
    expect(stickCurve(2)).toBeCloseTo(1);
    expect(stickCurve(NaN)).toBe(0);
    const opts = { expo: 0.6, deadzone: 0.1 };
    expect(stickToDrive(0, -0.5, opts).s).toBe(Math.round(stickCurve(0.5, opts) * 100));
  });
});
