// Which connect path this browser has (04-APP §2, §6 `unsupported`).

/** `ok`: Web Bluetooth is available. Otherwise the guide to show. */
export type Platform = 'ok' | 'android' | 'ios' | 'desktop' | 'iframe';

export interface PlatformProbe {
  hasBluetooth: boolean;
  userAgent: string;
  maxTouchPoints?: number;
  inIframe: boolean;
}

export function detectPlatform(p: PlatformProbe): Platform {
  if (p.inIframe) return 'iframe'; // sandboxed frames block Bluetooth even when the API exists
  if (p.hasBluetooth) return 'ok';
  const ua = p.userAgent;
  // iPadOS 13+ reports a Mac user agent; touch points give it away.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && (p.maxTouchPoints ?? 0) > 1))
    return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Probe the real browser. Safe outside one (tests, SSR). */
export function probeBrowser(): PlatformProbe {
  const nav = (globalThis as { navigator?: Navigator }).navigator;
  let inIframe: boolean;
  try {
    inIframe = globalThis.self !== globalThis.top;
  } catch {
    inIframe = true; // cross-origin parent
  }
  return {
    hasBluetooth: !!nav && 'bluetooth' in nav && !!nav.bluetooth,
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    inIframe,
  };
}
