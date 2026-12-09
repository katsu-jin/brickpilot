// One stroke icon set (24 px grid, 2 px stroke). Decorative: callers give the accessible name.
import type { JSX } from 'preact';

type P = { size?: number };

function Svg({ size = 20, children }: P & { children: JSX.Element | JSX.Element[] }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const IconStop = (p: P) => (
  <Svg {...p}>
    <path d="M8 2.5h8l5.5 5.5v8L16 21.5H8L2.5 16V8z" />
    <path d="M8 12h8" />
  </Svg>
);

export const IconPlay = (p: P) => (
  <Svg {...p}>
    <path d="M7 4.5v15l12-7.5z" />
  </Svg>
);

export const IconSquare = (p: P) => (
  <Svg {...p}>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
  </Svg>
);

export const IconBattery = ({ size = 20, pct }: P & { pct: number | null }) => {
  const w = pct === null ? 0 : Math.max(1, Math.round((pct / 100) * 13));
  return (
    <Svg size={size}>
      <rect x="2" y="7" width="17" height="10" rx="2" />
      <path d="M22 10.5v3" />
      <rect x="4" y="9" width={w} height="6" rx="0.5" fill="currentColor" stroke="none" />
    </Svg>
  );
};

export const IconClose = (p: P) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

export const IconBluetooth = (p: P) => (
  <Svg {...p}>
    <path d="M7 7l10 10-5 4.5V2.5L17 7 7 17" />
  </Svg>
);

export const IconPlus = (p: P) => (
  <Svg {...p}>
    <path d="M5 12h14M12 5v14" />
  </Svg>
);

/** Settings: an eight-tooth gear. */
export const IconSettings = (p: P) => (
  <Svg {...p}>
    <path d="M18.88 9.87L21.46 10.38L21.46 13.62L18.88 14.13L18.37 15.36L19.84 17.54L17.54 19.84L15.36 18.37L14.13 18.88L13.62 21.46L10.38 21.46L9.87 18.88L8.64 18.37L6.46 19.84L4.16 17.54L5.63 15.36L5.12 14.13L2.54 13.62L2.54 10.38L5.12 9.87L5.63 8.64L4.16 6.46L6.46 4.16L8.64 5.63L9.87 5.12L10.38 2.54L13.62 2.54L14.13 5.12L15.36 5.63L17.54 4.16L19.84 6.46L18.37 8.64z" />
    <circle cx="12" cy="12" r="3" />
  </Svg>
);

export const IconCheck = (p: P) => (
  <Svg {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
);

export const IconMinus = (p: P) => (
  <Svg {...p}>
    <path d="M6 12h12" />
  </Svg>
);

/** Drive tab: a thumbstick seen from above. */
export const IconStick = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="9" r="3.5" />
  </Svg>
);

/** Sensors tab: a live trace. */
export const IconTrace = (p: P) => (
  <Svg {...p}>
    <path d="M2.5 12h4l2.5-6 4 12 2.5-6h6" />
  </Svg>
);

/** Map tab: a run's path on a ruled sheet, ending at the robot. */
export const IconMap = (p: P) => (
  <Svg {...p}>
    <path d="M3 21V3M3 21h18" />
    <path d="M6.5 17.5c2-4 5-1 7-5s2.5-5 4-6" />
    <path d="M15.5 6.5l2-1.5.5 2.5" />
  </Svg>
);

/** Console tab: lines of a log. */
export const IconLog = (p: P) => (
  <Svg {...p}>
    <path d="M4 6h3M10 6h10M4 12h3M10 12h7M4 18h3M10 18h9" />
  </Svg>
);

export const IconCopy = (p: P) => (
  <Svg {...p}>
    <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
    <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
  </Svg>
);

/** Console direction marks, drawn small on the margin rule. */
export const MarkOut = (p: P) => (
  <Svg {...p}>
    <path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" />
  </Svg>
);

export const MarkIn = (p: P) => (
  <Svg {...p}>
    <path d="M19 12H6M11 6.5 5.5 12l5.5 5.5" />
  </Svg>
);

export const MarkEvent = ({ size = 20 }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 3.5 20.5 12 12 20.5 3.5 12z" fill="currentColor" />
  </svg>
);

export const MarkNote = (p: P) => (
  <Svg {...p}>
    <path d="M9 4 7 20M17 4l-2 16M4.5 9h16M3.5 15h16" />
  </Svg>
);

export const MarkVoid = (p: P) => (
  <Svg {...p}>
    <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
  </Svg>
);

/** A phone tipped forward over a level line: tilt drive. */
export const IconTilt = (p: P) => (
  <Svg {...p}>
    <rect x="8" y="2.5" width="9" height="15" rx="2" transform="rotate(-20 12.5 10)" />
    <path d="M3 21h18" />
  </Svg>
);

/** A phone on its side with a stick under the left thumb: gamepad mode. */
export const IconGamepad = (p: P) => (
  <Svg {...p}>
    <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
    <circle cx="8" cy="12" r="2.5" />
    <path d="M15 12h3" />
  </Svg>
);

/** Four corners drawn in: leave fullscreen. */
export const IconExitFull = (p: P) => (
  <Svg {...p}>
    <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
  </Svg>
);

/** A shield: the collision guard. */
export const IconShield = (p: P) => (
  <Svg {...p}>
    <path d="M12 2.5 4.5 5.5v6c0 4.6 3.2 8.4 7.5 10 4.3-1.6 7.5-5.4 7.5-10v-6z" />
  </Svg>
);

/** Chevrons for the lift jog: up and down. */
export const IconUp = (p: P) => (
  <Svg {...p}>
    <path d="m6 15 6-6 6 6" />
  </Svg>
);

export const IconDown = (p: P) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
);

/** Auto tab: a planned path from a start dot to a target. */
export const IconAuto = (p: P) => (
  <Svg {...p}>
    <circle cx="5" cy="18" r="2" />
    <path d="M7 16.5C10 12 9 7 13 6.5h4" />
    <path d="M15 3.5l3 3-3 3" />
  </Svg>
);

/* Behaviour marks for the Auto rows' gutter (24 grid, drawn at 32 px): each draws what the robot does. */

/** Fetch: a crate carried along a path to home. */
export const MarkFetch = (p: P) => (
  <Svg {...p}>
    <rect x="3" y="4" width="6" height="6" rx="0.5" />
    <path d="M6 10v3.5c0 3 2 4.5 5 4.5h7" />
    <path d="M16 15l3 3-3 3" />
  </Svg>
);

/** Seek & Grab: jaws closing on a crate. */
export const MarkGrab = (p: P) => (
  <Svg {...p}>
    <path d="M4 5v9h3M20 5v9h-3" />
    <rect x="9" y="9" width="6" height="6" rx="0.5" />
    <path d="M12 18v3" />
  </Svg>
);

/** Drop: a crate lowered to the floor. */
export const MarkDrop = (p: P) => (
  <Svg {...p}>
    <path d="M12 3v8M8.5 7.5L12 11l3.5-3.5" />
    <rect x="9" y="13" width="6" height="6" rx="0.5" />
    <path d="M3 21h18" />
  </Svg>
);

/** Follow Line: a sensor riding one edge of a line. */
export const MarkLine = (p: P) => (
  <Svg {...p}>
    <path d="M2 17c7 0 12-6 20-6v3c-8 0-13 6-20 6z" fill="currentColor" />
    <path d="M2 12c6 0 9-5 14-5.6" stroke-dasharray="2 2.5" />
    <circle cx="19" cy="6.2" r="2" fill="currentColor" />
  </Svg>
);

/** Scan 360: a sweep with the nearest hit. */
export const MarkScan = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" stroke-dasharray="2.5 2.5" />
    <path d="M12 12l6-5" />
    <circle cx="18" cy="7" r="1.5" fill="currentColor" />
  </Svg>
);

/** Return Home: a path back to the zero mark. */
export const MarkHome = (p: P) => (
  <Svg {...p}>
    <path d="M20 5c-6 0-6 9-12 12" />
    <circle cx="6" cy="18" r="3" />
    <path d="M6 15v6M3 18h6" stroke-width="1.25" />
  </Svg>
);

/** Macro: a recorded path, each step a tick on it. */
export const MarkMacro = (p: P) => (
  <Svg {...p}>
    <path d="M4 19l5-6 5 3 6-10" />
    <circle cx="4" cy="19" r="1.5" fill="currentColor" />
    <circle cx="9" cy="13" r="1.25" fill="currentColor" stroke-width="1.25" />
    <circle cx="14" cy="16" r="1.25" fill="currentColor" stroke-width="1.25" />
    <path d="M17 6h3v3" />
  </Svg>
);

/** Record: a ring with a solid ink dot. */
export const IconRecord = (p: P) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3.5" fill="currentColor" />
  </Svg>
);

/** Recalibrate: a lift rail and claw run to their stops. */
export const MarkCal = (p: P) => (
  <Svg {...p}>
    <path d="M6 3v18M3 3h6M3 21h6" />
    <path d="M14 7l3 4 3-4M17 11v7" />
  </Svg>
);
