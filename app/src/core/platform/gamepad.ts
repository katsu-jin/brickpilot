// Gamepad mode (04-APP §5.1): fullscreen plus a landscape lock, from a tap. Android Chrome allows
// both; iPhone browsers and desktop do not, so the caller tells the user to turn the phone.
// Framework-free.

export interface GamepadEnv {
  requestFullscreen?: () => Promise<void>;
  exitFullscreen?: () => Promise<void>;
  isFullscreen(): boolean;
  lock?: (o: 'landscape') => Promise<void>;
  unlock?: () => void;
}

function browserEnv(): GamepadEnv {
  const g = globalThis as { document?: Document; screen?: Screen };
  const doc = g.document;
  const el = doc?.documentElement;
  const o = g.screen?.orientation as
    (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
  const lockFn = o?.lock;
  return {
    requestFullscreen: el?.requestFullscreen ? () => el.requestFullscreen() : undefined,
    exitFullscreen: doc?.exitFullscreen ? () => doc.exitFullscreen() : undefined,
    isFullscreen: () => !!doc?.fullscreenElement,
    lock: o && typeof lockFn === 'function' ? (x) => lockFn.call(o, x) : undefined,
    unlock: typeof o?.unlock === 'function' ? () => o.unlock() : undefined,
  };
}

/** `ok`: fullscreen and locked to landscape. `unsupported`: nothing changed. */
export async function enterGamepad(env: GamepadEnv = browserEnv()): Promise<'ok' | 'unsupported'> {
  if (!env.requestFullscreen || !env.lock) return 'unsupported';
  try {
    if (!env.isFullscreen()) await env.requestFullscreen();
    await env.lock('landscape');
    return 'ok';
  } catch {
    // Fullscreen without the lock is not the gamepad: undo it.
    if (env.isFullscreen()) await env.exitFullscreen?.().catch(() => {});
    return 'unsupported';
  }
}

export async function exitGamepad(env: GamepadEnv = browserEnv()): Promise<void> {
  try {
    env.unlock?.();
  } catch {
    /* not locked */
  }
  if (env.isFullscreen()) await env.exitFullscreen?.().catch(() => {});
}
