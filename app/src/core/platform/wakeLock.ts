// Keep the screen awake while connected (04-APP §7): `navigator.wakeLock.request('screen')`.
// The browser drops the lock whenever the page is hidden, so it is taken again on
// `visibilitychange`. Never throws. Framework-free.

export interface LockLike {
  release(): Promise<void>;
  addEventListener?(type: 'release', cb: () => void): void;
}

export interface WakeEnv {
  /** Undefined when the browser has no Wake Lock API. */
  request?: () => Promise<LockLike>;
  visible(): boolean;
  onVisibility(cb: () => void): void;
}

function browserEnv(): WakeEnv {
  const g = globalThis as {
    navigator?: { wakeLock?: { request(type: 'screen'): Promise<LockLike> } };
    document?: Document;
  };
  const wl = g.navigator?.wakeLock;
  return {
    request: wl ? () => wl.request('screen') : undefined,
    visible: () => g.document?.visibilityState !== 'hidden',
    onVisibility: (cb) => g.document?.addEventListener('visibilitychange', cb),
  };
}

export class WakeLockKeeper {
  private wanted = false;
  private lock: LockLike | null = null;
  private pending = false;

  constructor(private readonly env: WakeEnv = browserEnv()) {
    env.onVisibility(() => void this.sync());
  }

  get supported(): boolean {
    return !!this.env.request;
  }

  /** True while a lock is held. */
  get held(): boolean {
    return this.lock !== null;
  }

  want(on: boolean): Promise<void> {
    this.wanted = on;
    return this.sync();
  }

  private async sync(): Promise<void> {
    const keep = this.wanted && this.env.visible();
    if (!keep) {
      const l = this.lock;
      this.lock = null;
      if (l) await l.release().catch(() => {});
      return;
    }
    if (this.lock || this.pending || !this.env.request) return;
    this.pending = true;
    try {
      const l = await this.env.request();
      if (!this.wanted || !this.env.visible()) {
        await l.release().catch(() => {});
        return;
      }
      this.lock = l;
      l.addEventListener?.('release', () => {
        if (this.lock === l) this.lock = null;
      });
    } catch {
      /* refused (battery saver, no user gesture yet): try again on the next visibility change */
    } finally {
      this.pending = false;
    }
  }
}
