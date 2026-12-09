import { describe, expect, it } from 'vitest';
import {
  TiltSource,
  remapOrientation,
  requestTiltPermission,
  tiltToDrive,
  type TiltSourceEnv,
} from '../src/core/input/tilt';

const N = { x: 0, y: 40 }; // held at 40° toward the user

describe('tilt maths (04-APP §5.1)', () => {
  it('remaps device angles to screen axes for each orientation', () => {
    expect(remapOrientation(40, 5, 0)).toEqual({ x: 5, y: 40 });
    expect(remapOrientation(5, -40, 90)).toEqual({ x: 5, y: 40 });
    expect(remapOrientation(-40, -5, 180)).toEqual({ x: 5, y: 40 });
    expect(remapOrientation(-5, 40, 270)).toEqual({ x: 5, y: 40 });
    expect(remapOrientation(-5, 40, -90)).toEqual({ x: 5, y: 40 });
  });

  it('neutral and the 3° deadzone give zero', () => {
    expect(tiltToDrive(N, N)).toEqual({ s: 0, t: 0 });
    expect(tiltToDrive({ x: 2.9, y: 37.1 }, N)).toEqual({ s: 0, t: 0 });
  });

  it('tipping the top away drives forward; ±25° is full output, clamped beyond', () => {
    expect(tiltToDrive({ x: 0, y: 15 }, N)).toEqual({ s: 100, t: 0 });
    expect(tiltToDrive({ x: 0, y: 0 }, N)).toEqual({ s: 100, t: 0 });
    expect(tiltToDrive({ x: 0, y: 65 }, N)).toEqual({ s: -100, t: 0 });
    expect(tiltToDrive({ x: 0, y: 40 - 14 }, N).s).toBe(50); // (14-3)/(25-3)
  });

  it('right side down turns right, less at speed', () => {
    expect(tiltToDrive({ x: 25, y: 40 }, N)).toEqual({ s: 0, t: 100 });
    expect(tiltToDrive({ x: -25, y: 40 }, N)).toEqual({ s: 0, t: -100 });
    expect(tiltToDrive({ x: 25, y: 15 }, N)).toEqual({ s: 100, t: 60 });
  });

  it('wraps across ±180 instead of jumping', () => {
    expect(tiltToDrive({ x: 0, y: -179 }, { x: 0, y: 179 })).toEqual({ s: 0, t: 0 });
  });

  it('non-finite input reads as zero, never NaN', () => {
    expect(tiltToDrive({ x: NaN, y: NaN }, N)).toEqual({ s: 0, t: 0 });
  });
});

describe('tilt permission', () => {
  it('no API → unsupported; no requestPermission → granted', async () => {
    expect(await requestTiltPermission(undefined)).toBe('unsupported');
    expect(await requestTiltPermission({})).toBe('granted');
  });

  it('iOS answers granted / denied; a throw is denied', async () => {
    expect(await requestTiltPermission({ requestPermission: async () => 'granted' })).toBe(
      'granted',
    );
    expect(await requestTiltPermission({ requestPermission: async () => 'denied' })).toBe('denied');
    expect(
      await requestTiltPermission({
        requestPermission: async () => {
          throw new Error('needs a gesture');
        },
      }),
    ).toBe('denied');
  });
});

describe('TiltSource', () => {
  function env() {
    let cb: ((e: { beta: number | null; gamma: number | null }) => void) | null = null;
    const e = {
      t: 0,
      angle: 0,
      emit: (beta: number | null, gamma: number | null) => cb?.({ beta, gamma }),
      get listening() {
        return cb !== null;
      },
    };
    const impl: TiltSourceEnv = {
      listen: (f) => {
        cb = f;
        return () => (cb = null);
      },
      angle: () => e.angle,
      now: () => e.t,
    };
    return { e, impl };
  }

  it('keeps the latest remapped pose, ignores null readings, tracks freshness', () => {
    const { e, impl } = env();
    const src = new TiltSource(impl);
    const seen: unknown[] = [];
    src.onPose((p) => seen.push(p));
    src.start();
    e.emit(null, null); // desktop Chrome with no sensor
    expect(src.pose).toBeNull();
    e.t = 100;
    e.angle = 90;
    e.emit(5, -40);
    expect(src.pose).toEqual({ x: 5, y: 40 });
    expect(seen).toHaveLength(1);
    e.t = 350;
    expect(src.fresh(300)).toBe(true);
    e.t = 401;
    expect(src.fresh(300)).toBe(false);
    src.stop();
    expect(e.listening).toBe(false);
    expect(src.pose).toBeNull();
  });
});
