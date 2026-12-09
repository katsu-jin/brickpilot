import { useEffect, useRef, useState } from 'preact/hooks';
import { tiltToDrive, type Pose } from '../../core/input/tilt';
import { ctl, ready, store, tiltSource } from '../runtime';
import { RingFace, guardState, type DriveOut } from './Joystick';

/** No reading for this long while held → `D 0 0` (sensor stalled or the page lost focus). */
export const TILT_STALL_MS = 300;

/**
 * Tilt drive as a dead-man pad (04-APP §5.1): the phone's tilt drives only while a thumb holds
 * the pad. Each touch captures the neutral pose; lifting the thumb sends `D 0 0`. An E-STOP while
 * held silences the pad until the next touch. The bubble shows the command being sent.
 */
export function TiltPad({ onOut }: { onOut: (d: DriveOut) => void }) {
  const pointer = useRef<number | null>(null);
  const neutral = useRef<Pose | null>(null);
  const [bubble, setBubble] = useState<DriveOut>({ s: 0, t: 0 });
  const [held, setHeld] = useState(false);
  const [stalled, setStalled] = useState(false);
  const enabled = ready.value;
  const guard = guardState();

  function send(d: DriveOut) {
    setBubble(d);
    onOut(d);
    ctl.drive(d.s, d.t); // dropped by the controller while E-STOP-latched
  }

  useEffect(() => {
    const off = tiltSource.onPose((p) => {
      if (pointer.current === null) return;
      neutral.current ??= p;
      setStalled(false);
      send(tiltToDrive(p, neutral.current));
    });
    const watch = setInterval(() => {
      if (pointer.current === null || tiltSource.fresh(TILT_STALL_MS)) return;
      setStalled(true);
      send({ s: 0, t: 0 });
    }, 100);
    return () => {
      off();
      clearInterval(watch);
      if (pointer.current !== null) ctl.drive(0, 0); // unmount while held = release
    };
  }, []);

  function down(e: PointerEvent) {
    if (!enabled || pointer.current !== null) return;
    pointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ctl.stickPressed();
    neutral.current = tiltSource.pose; // null until the first reading: that one becomes neutral
    setHeld(true);
    setStalled(false);
  }

  function up(e: PointerEvent) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    neutral.current = null;
    setHeld(false);
    setStalled(false);
    setBubble({ s: 0, t: 0 });
    onOut({ s: 0, t: 0 });
    ctl.drive(0, 0);
  }

  const x = bubble.t / 100;
  const y = -bubble.s / 100;
  const estop = store.estop.value.on;
  return (
    <div
      class={`stick tilt-pad ${enabled ? '' : 'is-off'} ${guard ? `guard-${guard}` : ''} ${held ? 'is-held' : ''}`}
      role="application"
      aria-label="Tilt pad: hold to drive by tilting the phone, let go to stop"
      aria-disabled={!enabled}
      data-testid="tilt-pad"
      onPointerDown={down}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      <RingFace level vec={held ? { x, y } : null} />
      <div
        class={`bubble ${held ? 'held' : ''}`}
        style={{ transform: `translate(calc(-50% + ${x * 100}%), calc(-50% + ${y * 100}%))` }}
        aria-hidden="true"
      />
      <p class="pad-say" aria-hidden="true">
        {!enabled
          ? ''
          : stalled
            ? 'No tilt reading'
            : held
              ? estop
                ? 'Lift to re-arm'
                : ''
              : 'Hold to drive'}
      </p>
      <p class="sr-only" role="status" data-testid="pad-status">
        {enabled && stalled ? 'No tilt reading' : enabled && held && estop ? 'Lift to re-arm' : ''}
      </p>
    </div>
  );
}
