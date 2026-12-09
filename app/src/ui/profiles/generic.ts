import type { OneShot } from '../../core/app/controller';
import type { Profile } from './types';

/**
 * The fallback for a build with no profile of its own (04-APP §12): a control screen (stick +
 * buttons from `caps` + raw telemetry), Sensors (lanes hide by caps) and Console. Map and Auto
 * need MULE's odometry and behaviours, so they are left out.
 */
export const GENERIC: Profile = {
  id: 'GENERIC',
  tabs: ['drive', 'sensors', 'console'],
  labels: { drive: 'Control' },
  control: 'generic',
};

export interface CapButton {
  id: string;
  label: string;
  cmd: OneShot;
}

export interface CapGroup {
  /** The cap these buttons need, or `hub` for the ones every build gets. */
  cap: string;
  label: string;
  buttons: CapButton[];
}

/** Buttons per cap, in screen order. Sensor caps add none; they show in the raw telemetry. */
const BY_CAP: CapGroup[] = [
  {
    cap: 'drive',
    label: 'Drive',
    buttons: [
      { id: 'stop', label: 'Stop', cmd: { c: 'S' } },
      { id: 'zero', label: 'Zero', cmd: { c: 'Z' } },
    ],
  },
  {
    cap: 'lift',
    label: 'Lift',
    buttons: [
      { id: 'lift-up', label: 'Up', cmd: { c: 'L', p: 100 } },
      { id: 'lift-down', label: 'Down', cmd: { c: 'L', p: 0 } },
    ],
  },
  {
    cap: 'claw',
    label: 'Claw',
    buttons: [
      { id: 'claw-open', label: 'Open', cmd: { c: 'G', mode: 'O' } },
      { id: 'claw-close', label: 'Close', cmd: { c: 'G', mode: 'C' } },
      { id: 'claw-free', label: 'Free', cmd: { c: 'G', mode: 'F' } },
    ],
  },
];

/** Every build gets these. */
const HUB: CapGroup = {
  cap: 'hub',
  label: 'Hub',
  buttons: [
    { id: 'beep', label: 'Beep', cmd: { c: 'B', freq: 440, ms: 100 } },
    { id: 'identify', label: 'Identify', cmd: { c: '?' } },
  ],
};

/** Caps SP1 v1 defines (02 §4.1). Any other cap is shown by name only. */
const SENSOR_CAPS = ['dist', 'color', 'imu'];

export function knownCap(cap: string): boolean {
  return SENSOR_CAPS.includes(cap) || BY_CAP.some((g) => g.cap === cap);
}

/** The cap groups that have buttons, for every actuator cap SP1 defines, then Hub. */
export function capGroups(caps: readonly string[]): (CapGroup & { present: boolean })[] {
  return [
    ...BY_CAP.map((g) => ({ ...g, present: caps.includes(g.cap) })),
    { ...HUB, present: true },
  ];
}

/** The Generic screen's buttons for a build's caps. */
export function capButtons(caps: readonly string[]): CapButton[] {
  return capGroups(caps).flatMap((g) => (g.present ? g.buttons : []));
}
