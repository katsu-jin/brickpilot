// Vibration patterns for hub events (04-APP §7). `navigator.vibrate` works on Android only; every
// other browser ignores it silently. Framework-free.

export type Buzz = number | number[];

/** Event code → vibration pattern (ms on, off, on, …). */
export const HAPTIC_PATTERNS: Readonly<Record<string, Buzz>> = Object.freeze({
  OBSTACLE: 60, // short buzz
  GRAB_OK: [30, 60, 30], // double tick
  ESTOP: 200, // long buzz
  TILT: 200,
  AUTO_DONE: [30, 60, 30, 60, 30], // triple tick
});

export function hapticFor(code: string): Buzz | null {
  return Object.prototype.hasOwnProperty.call(HAPTIC_PATTERNS, code)
    ? (HAPTIC_PATTERNS[code] ?? null)
    : null;
}

/** Whether this browser has a vibration motor API at all. */
export function canVibrate(): boolean {
  const nav = (globalThis as { navigator?: Navigator }).navigator;
  return !!nav && typeof nav.vibrate === 'function';
}

export function vibrate(p: Buzz): void {
  try {
    (globalThis as { navigator?: Navigator }).navigator?.vibrate?.(p);
  } catch {
    /* not supported (iOS, desktop): ignore */
  }
}
