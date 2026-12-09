import { useState } from 'preact/hooks';
import { IconExitFull, IconGamepad, IconTilt } from '../icons';
import {
  can3d,
  driveView,
  gamepadHint,
  gamepadOn,
  ready,
  setDriveView,
  store,
  tiltMode,
  toggleGamepad,
  toggleTilt,
} from '../runtime';
import { Joystick, type DriveOut } from './Joystick';
import { guardHint } from './TelemetryStrip';
import { TiltPad } from './TiltPad';

/** Grey words for a tilt that cannot run (Say-It rule). */
export function tiltSay(): string | null {
  switch (tiltMode.value) {
    case 'denied':
      return 'Motion access refused: allow it in the site settings, then tap Tilt';
    case 'nosensor':
      return 'No tilt sensor on this phone';
    default:
      return null;
  }
}

/** The Tilt toggle, in the stick's foot (both orientations). */
export function TiltToggle({ testid }: { testid: string }) {
  const m = tiltMode.value;
  return (
    <button
      type="button"
      class="foot-btn"
      aria-pressed={m === 'on'}
      aria-busy={m === 'asking'}
      onClick={() => void toggleTilt()}
      data-testid={testid}
    >
      <IconTilt />
      <span>Tilt</span>
    </button>
  );
}

/**
 * Drive's thumb zone: the stick, or the tilt pad when Tilt is on, with S/T under it, flanked by
 * Tilt and Gamepad (landscape hides Gamepad and keeps Exit while the gamepad is on).
 */
export function DriveControl({ views = true }: { views?: boolean } = {}) {
  const [out, setOut] = useState<DriveOut>({ s: 0, t: 0 });
  const tilt = tiltMode.value === 'on';
  // The guard's hint is the urgent one while it holds; tilt's notes are standing refusals.
  const say = guardHint(store.telemetry.value?.f) ?? tiltSay();
  const pad = gamepadOn.value;
  return (
    <div class="stick-wrap">
      {tilt ? <TiltPad onOut={setOut} /> : <Joystick onOut={setOut} />}
      <div class="stick-foot">
        <span class="foot-start">
          <TiltToggle testid="tilt-toggle" />
        </span>
        <p class="stick-readout num" aria-hidden="true">
          {ready.value ? (
            <>
              <span>
                S <b>{fmt(out.s)}</b>
              </span>
              <span>
                T <b>{fmt(out.t)}</b>
              </span>
            </>
          ) : (
            <span>Connect to drive</span>
          )}
        </p>
        <span class={`foot-end ${pad ? 'is-pad' : ''}`}>
          {pad || !views || !can3d.value ? (
            <PadButton pad={pad} />
          ) : driveView.value === '3d' ? (
            <ViewSwitch />
          ) : (
            <LanesFoot />
          )}
        </span>
      </div>
      {/* Always reserved, so the stick never moves when a note comes or goes. */}
      <p class="foot-say" role="status" data-testid="drive-say">
        {gamepadHint.value ? 'Turn the phone sideways for the gamepad' : say}
      </p>
    </div>
  );
}

/** Demo's 3D | Lanes switch: the camera monitor or the lanes (and the Top speed row). */
function ViewSwitch() {
  const v = driveView.value;
  return (
    <span class="view-switch" role="group" aria-label="Drive view">
      <button
        type="button"
        aria-pressed={v === '3d'}
        onClick={() => setDriveView('3d')}
        data-testid="view-3d"
      >
        3D
      </button>
      <button
        type="button"
        aria-pressed={v === 'lanes'}
        onClick={() => setDriveView('lanes')}
        data-testid="view-lanes"
      >
        Lanes
      </button>
    </span>
  );
}

/** Demo's Lanes view: the way back to 3D, joined to Pad (as on a live hub, the gamepad stays). */
function LanesFoot() {
  return (
    <span class="view-switch foot-pair">
      <button
        type="button"
        onClick={() => setDriveView('3d')}
        aria-label="3D view"
        data-testid="view-3d"
      >
        3D
      </button>
      <PadButton pad={false} />
    </span>
  );
}

function PadButton({ pad }: { pad: boolean }) {
  return (
    <button
      type="button"
      class="foot-btn"
      onClick={() => void toggleGamepad()}
      data-testid="gamepad-btn"
    >
      {pad ? <IconExitFull /> : <IconGamepad />}
      {/* "Exit" alone fits the side track at 390 px; the full name stays for screen readers. */}
      {pad ? (
        <span>
          Exit<span class="sr-only"> gamepad</span>
        </span>
      ) : (
        // "Pad" fits beside the lift column at 390 px; the name stays "Gamepad".
        <span>
          <span aria-hidden="true">Pad</span>
          <span class="sr-only">Gamepad</span>
        </span>
      )}
    </button>
  );
}

function fmt(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0';
}
