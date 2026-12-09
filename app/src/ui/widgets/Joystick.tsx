import { useEffect, useRef, useState } from 'preact/hooks';
import { stickToDrive } from '../../core/input/joystick';
import { ctl, ready, store } from '../runtime';

export type DriveOut = { s: number; t: number };

/** Guard state from the telemetry flags: the ring's front half tints for it. */
export function guardState(): '' | 'slow' | 'stop' {
  const f = store.telemetry.value?.f ?? [];
  return f.includes('O') ? 'stop' : f.includes('G') ? 'slow' : '';
}

/** The stick's drawn face: outer ring, guard front, mid ring, ticks. Shared with the tilt pad. */
export function RingFace(props: { vec?: { x: number; y: number } | null; level?: boolean }) {
  return (
    <svg class="stick-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="48" class="ring" />
      <path d="M 2 50 A 48 48 0 0 1 98 50" class="ring-front" />
      <circle cx="50" cy="50" r="32" class="ring-mid" />
      {props.level ? (
        // A level, not a stick: graduation ticks where the bubble's centre sits at full speed
        // (±25° → the bubble, 24 % of the pad, moves one width = 24 units). No rim ticks, which
        // leaves the pad's note room just below the dashed ring.
        <>
          <path d="M47 26h6M47 74h6M26 47v6M74 47v6" class="ticks level-ticks" />
          <circle cx="50" cy="50" r="5.5" class="ring-dead" />
        </>
      ) : (
        <path d="M50 8v6M50 86v6M8 50h6M86 50h6" class="ticks" />
      )}
      {props.vec && (
        <line
          class="stick-vec"
          x1="50"
          y1="50"
          x2={50 + props.vec.x * 30}
          y2={50 + props.vec.y * 30}
        />
      )}
    </svg>
  );
}

/**
 * Pointer-captured stick (multi-touch safe). Moves update the drive mailbox; release springs back
 * and sends `D 0 0`. The upper ring tints when the guard limits (G) or the obstacle stop holds (O).
 */
export function Joystick({ onOut }: { onOut: (d: DriveOut) => void }) {
  const base = useRef<HTMLDivElement>(null);
  const pointer = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0, held: false });
  const enabled = ready.value;
  const guard = guardState();

  // Leaving Drive while a thumb still holds the stick (second thumb taps a tab) counts as release.
  useEffect(
    () => () => {
      if (pointer.current !== null) ctl.drive(0, 0);
    },
    [],
  );

  function move(e: PointerEvent) {
    const el = base.current;
    if (!el || pointer.current !== e.pointerId) return;
    const r = el.getBoundingClientRect();
    const radius = r.width / 2;
    let x = (e.clientX - (r.left + radius)) / radius;
    let y = (e.clientY - (r.top + radius)) / radius;
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    setKnob({ x, y, held: true });
    const { expo, deadzone } = store.settings.peek();
    const d = stickToDrive(x, y, { expo, deadzone });
    onOut(d);
    ctl.drive(d.s, d.t);
  }

  function down(e: PointerEvent) {
    if (!enabled || pointer.current !== null) return;
    pointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ctl.stickPressed();
    move(e);
  }

  function up(e: PointerEvent) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setKnob({ x: 0, y: 0, held: false });
    onOut({ s: 0, t: 0 });
    ctl.drive(0, 0);
  }

  return (
    <div
      ref={base}
      class={`stick ${enabled ? '' : 'is-off'} ${guard ? `guard-${guard}` : ''}`}
      role="application"
      aria-label="Drive joystick: drag up to drive forward, sideways to turn, let go to stop"
      aria-disabled={!enabled}
      data-testid="joystick"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      <RingFace vec={knob.held ? knob : null} />
      <div
        class={`knob ${knob.held ? 'held' : ''}`}
        style={{
          transform: `translate(calc(-50% + ${knob.x * 100}%), calc(-50% + ${knob.y * 100}%))`,
        }}
        aria-hidden="true"
      />
    </div>
  );
}
