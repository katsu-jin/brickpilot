import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SPEED_VMAX,
  sanitizeSettings,
  toSessionSettings,
} from '../src/core/state/settings';

describe('settings', () => {
  it('defaults match 04-APP §5.6 and the joystick defaults', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      autoStart: true,
      slot: 0,
      hz: 10,
      speed: 'normal',
      expo: 0.35,
      deadzone: 0.08,
      haptics: true,
      keepAwake: true,
      sensorOffsetMm: 186,
      config: {},
    });
  });

  it('anything that is not an object gives the defaults', () => {
    for (const raw of [null, undefined, 3, 'x', [], true])
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });

  it('wrong types fall back per field, the rest survives', () => {
    const s = sanitizeSettings({
      autoStart: 'yes',
      slot: 2,
      hz: 'fast',
      speed: 'ludicrous',
      expo: null,
      deadzone: 0.1,
      haptics: 0,
      keepAwake: 'on',
      config: 'guard=0',
    });
    expect(s).toEqual({ ...DEFAULT_SETTINGS, slot: 2, deadzone: 0.1 });
  });

  it('clamps numbers into range and rounds the integer ones', () => {
    expect(sanitizeSettings({ hz: 0, slot: -1, expo: 2, deadzone: -0.5 })).toMatchObject({
      hz: 1,
      slot: 0,
      expo: 1,
      deadzone: 0,
    });
    expect(sanitizeSettings({ hz: 99, slot: 9, deadzone: 0.9 })).toMatchObject({
      hz: 20,
      slot: 4,
      deadzone: 0.3,
    });
    expect(sanitizeSettings({ hz: 7.6, slot: 1.2 })).toMatchObject({ hz: 8, slot: 1 });
    expect(sanitizeSettings({ sensorOffsetMm: -5 }).sensorOffsetMm).toBe(0);
    expect(sanitizeSettings({ sensorOffsetMm: 999 }).sensorOffsetMm).toBe(300);
    expect(sanitizeSettings({ sensorOffsetMm: 64.6 }).sensorOffsetMm).toBe(65);
    expect(sanitizeSettings({ sensorOffsetMm: '80' }).sensorOffsetMm).toBe(186);
    expect(sanitizeSettings({ hz: NaN, expo: Infinity })).toMatchObject({ hz: 10, expo: 0.35 });
  });

  it('keeps only string or finite-number config values', () => {
    const s = sanitizeSettings({ config: { guard: 0, ledge: 'R', bad: {}, nan: NaN } });
    expect(s.config).toEqual({ guard: 0, ledge: 'R' });
  });

  it('session settings carry vmax from the speed mode, after the saved keys', () => {
    expect(SPEED_VMAX).toEqual({ slow: 30, normal: 60, turbo: 100 });
    const s = toSessionSettings({
      ...DEFAULT_SETTINGS,
      speed: 'slow',
      hz: 5,
      config: { guard: 0, vmax: 90, hz: 3 },
    });
    expect(s).toEqual({ autoStart: true, slot: 0, hz: 5, config: { guard: 0, vmax: 30 } });
  });
});
