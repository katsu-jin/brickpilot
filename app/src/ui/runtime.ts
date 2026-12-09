// The UI's single controller and platform probe. Components import from here; core stays UI-free.
import { computed, effect, signal } from '@preact/signals';
import { Controller } from '../core/app/controller';
import { parse } from '../core/protocol/codec';
import { detectPlatform, probeBrowser } from '../core/platform/capability';
import { enterGamepad, exitGamepad } from '../core/platform/gamepad';
import { WakeLockKeeper } from '../core/platform/wakeLock';
import { TiltSource, requestTiltPermission } from '../core/input/tilt';
import { profileFor, type Tab } from './profiles';

export const ctl = new Controller();
export const store = ctl.store;
export const platform = detectPlatform(probeBrowser());

/** Connect sheet visibility. Opens at start; closes itself when the link is ready. */
export const sheetOpen = signal(true);

export const ready = computed(() => store.link.value === 'ready');

export type { Tab };
export const tab = signal<Tab>('drive');

/** The build profile (04-APP §12), from the last `I` line: it stays through a link drop. */
export const profile = computed(() => profileFor(store.identity.value?.build));

// A screen the new profile lacks (Map, Auto for a Generic build) hands over to its first tab.
effect(() => {
  const t = tab.value;
  if (t !== 'settings' && !profile.value.tabs.includes(t)) tab.value = 'drive';
});

/** The screen Settings was opened from, so the gear can toggle back to it. */
let beforeSettings: Tab = 'drive';

/** The top bar's gear: open Settings, or return to the screen it was opened from. */
export function toggleSettings(): void {
  if (tab.value === 'settings') tab.value = beforeSettings;
  else {
    beforeSettings = tab.value;
    tab.value = 'settings';
  }
}

const doc = (globalThis as { document?: Document }).document;

// ---------- keep the screen awake while connected (04-APP §7) ----------
export const wake = new WakeLockKeeper();
effect(() => {
  void wake.want(store.settings.value.keepAwake && store.link.value !== 'idle');
});

// ---------- tilt drive (04-APP §5.1): a dead-man pad, see TiltPad ----------
/** `nosensor`: no orientation API, or no reading within TILT_PROBE_MS. */
export type TiltMode = 'off' | 'asking' | 'on' | 'denied' | 'nosensor';
export const tiltMode = signal<TiltMode>('off');
export const tiltSource = new TiltSource();
export const TILT_PROBE_MS = 1500;
let probe: ReturnType<typeof setTimeout> | undefined;

/** The Tilt toggle. Must run from the tap: iOS only asks for motion access inside a gesture. */
export async function toggleTilt(): Promise<void> {
  if (tiltMode.value === 'on' || tiltMode.value === 'asking') return tiltOff();
  tiltMode.value = 'asking';
  const p = await requestTiltPermission();
  if (tiltMode.value !== 'asking') return; // switched off while asking
  if (p !== 'granted') {
    tiltMode.value = p === 'denied' ? 'denied' : 'nosensor';
    return;
  }
  tiltSource.start();
  tiltMode.value = 'on';
  clearTimeout(probe);
  probe = setTimeout(() => {
    if (tiltMode.value === 'on' && !tiltSource.pose) {
      tiltSource.stop();
      tiltMode.value = 'nosensor';
    }
  }, TILT_PROBE_MS);
}

export function tiltOff(): void {
  clearTimeout(probe);
  tiltSource.stop();
  tiltMode.value = 'off';
}

// Auto-disable when the page is hidden (spec): the pad unmounts, which sends D 0 0 if held.
doc?.addEventListener('visibilitychange', () => {
  if (doc.visibilityState === 'hidden' && tiltMode.value !== 'off') tiltOff();
});

// ---------- gamepad: fullscreen + landscape lock (04-APP §5.1) ----------
export const gamepadOn = signal(!!doc?.fullscreenElement);
doc?.addEventListener('fullscreenchange', () => (gamepadOn.value = !!doc.fullscreenElement));
/** Set for a few seconds when the browser cannot lock landscape (iPhone, desktop). */
export const gamepadHint = signal(false);
let hintTimer: ReturnType<typeof setTimeout> | undefined;
export const GAMEPAD_HINT_MS = 4000;

export async function toggleGamepad(): Promise<void> {
  if (gamepadOn.value) return exitGamepad();
  if ((await enterGamepad()) === 'ok') return;
  gamepadHint.value = true;
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => (gamepadHint.value = false), GAMEPAD_HINT_MS);
}

// ---------- Drive's 3D view (Demo only): the stand-in MULE on its floor, or the lanes ----------
export type DriveView = '3d' | 'lanes';
const VIEW_KEY = 'studio.driveView';
function storedView(): DriveView {
  try {
    return globalThis.localStorage?.getItem(VIEW_KEY) === 'lanes' ? 'lanes' : '3d';
  } catch {
    return '3d';
  }
}
export const driveView = signal<DriveView>(storedView());
export function setDriveView(v: DriveView): void {
  driveView.value = v;
  try {
    globalThis.localStorage?.setItem(VIEW_KEY, v);
  } catch {
    // private mode: the choice lasts this visit
  }
}

/** WebGL, probed once on first use: no WebGL means the lanes, and three.js never loads. */
let gl: boolean | null = null;
export function hasWebGL(): boolean {
  if (gl !== null) return gl;
  try {
    const c = doc?.createElement('canvas');
    gl = !!(c?.getContext('webgl2') ?? c?.getContext('webgl'));
  } catch {
    gl = false;
  }
  return gl;
}

/** The 3D | Lanes switch exists: a simulator to follow and a browser that can draw it. */
export const can3d = computed(() => ctl.scene.value !== null && hasWebGL());
export const show3d = computed(() => can3d.value && driveView.value === '3d');

// ---------- e2e handle: `?e2e` exposes the store, controller and parser (map perf, Generic) ----------
if (globalThis.location?.search.includes('e2e'))
  (globalThis as { __studio?: unknown }).__studio = { store, ctl, parse };
