import { describe, expect, it } from 'vitest';
import { WakeLockKeeper, type LockLike, type WakeEnv } from '../src/core/platform/wakeLock';
import { enterGamepad, exitGamepad, type GamepadEnv } from '../src/core/platform/gamepad';
import { HAPTIC_PATTERNS, hapticFor } from '../src/core/platform/haptics';

function fakeEnv(opts: { supported?: boolean; refuse?: boolean } = {}) {
  const st = { visible: true, requests: 0, releases: 0, onVis: () => {} };
  let releaseCb: (() => void) | null = null;
  const env: WakeEnv = {
    request:
      opts.supported === false
        ? undefined
        : async () => {
            st.requests++;
            if (opts.refuse) throw new Error('NotAllowedError');
            const lock: LockLike = {
              release: async () => {
                st.releases++;
              },
              addEventListener: (_t, cb) => (releaseCb = cb),
            };
            return lock;
          },
    visible: () => st.visible,
    onVisibility: (cb) => (st.onVis = cb),
  };
  return { st, env, browserDrops: () => releaseCb?.() };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('WakeLockKeeper (04-APP §7)', () => {
  it('takes the lock when wanted and releases it when not', async () => {
    const { st, env } = fakeEnv();
    const k = new WakeLockKeeper(env);
    expect(k.supported).toBe(true);
    await k.want(true);
    expect(k.held).toBe(true);
    await k.want(true); // idempotent
    expect(st.requests).toBe(1);
    await k.want(false);
    expect(k.held).toBe(false);
    expect(st.releases).toBe(1);
  });

  it('re-acquires after the browser drops it on hide', async () => {
    const { st, env, browserDrops } = fakeEnv();
    const k = new WakeLockKeeper(env);
    await k.want(true);
    st.visible = false;
    browserDrops();
    st.onVis();
    await tick();
    expect(k.held).toBe(false);
    st.visible = true;
    st.onVis();
    await tick();
    expect(k.held).toBe(true);
    expect(st.requests).toBe(2);
  });

  it('never throws: unsupported or refused just holds nothing', async () => {
    const a = new WakeLockKeeper(fakeEnv({ supported: false }).env);
    expect(a.supported).toBe(false);
    await a.want(true);
    expect(a.held).toBe(false);
    const b = new WakeLockKeeper(fakeEnv({ refuse: true }).env);
    await b.want(true);
    expect(b.held).toBe(false);
  });
});

describe('gamepad mode (04-APP §5.1)', () => {
  function genv(lockFails = false) {
    const st = { fs: false, locked: false };
    const env: GamepadEnv = {
      requestFullscreen: async () => void (st.fs = true),
      exitFullscreen: async () => void (st.fs = false),
      isFullscreen: () => st.fs,
      lock: async () => {
        if (lockFails) throw new Error('NotSupportedError');
        st.locked = true;
      },
      unlock: () => void (st.locked = false),
    };
    return { st, env };
  }

  it('goes fullscreen and locks landscape, and exits both', async () => {
    const { st, env } = genv();
    expect(await enterGamepad(env)).toBe('ok');
    expect(st).toEqual({ fs: true, locked: true });
    await exitGamepad(env);
    expect(st).toEqual({ fs: false, locked: false });
  });

  it('a failed lock undoes fullscreen; no API is unsupported', async () => {
    const { st, env } = genv(true);
    expect(await enterGamepad(env)).toBe('unsupported');
    expect(st.fs).toBe(false);
    expect(await enterGamepad({ isFullscreen: () => false })).toBe('unsupported');
  });
});

describe('haptic patterns (04-APP §7)', () => {
  it('maps the four feedback kinds and nothing else', () => {
    expect(hapticFor('OBSTACLE')).toBe(60);
    expect(hapticFor('GRAB_OK')).toEqual([30, 60, 30]);
    expect(hapticFor('ESTOP')).toBe(200);
    expect(hapticFor('TILT')).toBe(200);
    expect(hapticFor('AUTO_DONE')).toEqual([30, 60, 30, 60, 30]);
    expect(hapticFor('READY')).toBeNull();
    expect(hapticFor('toString')).toBeNull();
    expect(Object.isFrozen(HAPTIC_PATTERNS)).toBe(true);
  });
});
