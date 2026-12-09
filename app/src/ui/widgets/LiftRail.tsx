import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { JOG_SPEED, LiftDrag, pctFromY, spreadMarks } from '../../core/input/lift';
import { IconDown, IconUp } from '../icons';
import { ctl, ready, store } from '../runtime';
import { ClawButton } from './ClawButton';
import { num } from './TelemetryStrip';

/** Preset graduations are drawn this far apart at least, so each keeps a 48 px target. */
const MARK_GAP = 48;
/** The target thumb lets go of a preset once the lift is this close to it. */
const ARRIVED = 2;

/**
 * Drive's right column (04-APP §5.1): ▲ jog, the lift rail, ▼ jog, then the claw button. The
 * rail is an instrument scale: Floor / Carry / High stand at their real heights left of it, the
 * ink fill is where the lift is (`lp`), the round thumb is where it was sent.
 */
export function LiftRail() {
  const caps = store.identity.value?.caps;
  const has = (cap: string) => !caps || caps.includes(cap);
  if (!has('lift') && !has('claw')) return null;
  return (
    <aside class="lift-col" aria-label="Lift and claw">
      {has('lift') ? <Lift /> : <p class="lift-say">No lift on this build</p>}
      {has('claw') && <ClawButton />}
    </aside>
  );
}

function Lift() {
  const on = ready.value;
  const t = store.telemetry.value;
  const lp = typeof t?.lp === 'number' ? t.lp : null;
  const carry = Math.round(num(store.config.value.carry, 35));
  const [target, setTarget] = useState<number | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState(0);

  // Once the lift reaches the sent value, the thumb rides with it again.
  useEffect(() => {
    if (target !== null && lp !== null && Math.abs(lp - target) <= ARRIVED) setTarget(null);
  }, [lp, target]);

  useLayoutEffect(() => {
    const el = rail.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSpan(el.clientHeight));
    ro.observe(el);
    setSpan(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const go = (p: number) => {
    if (ctl.lift(p)) setTarget(Math.round(Math.min(100, Math.max(0, p))));
  };

  const presets = [
    { name: 'Floor', p: 0 },
    { name: 'Carry', p: carry },
    { name: 'High', p: 100 },
  ];
  const marks = spreadMarks(
    presets.map((m) => m.p),
    span,
    MARK_GAP,
  );
  const shown = target ?? lp;

  return (
    <div class={`lift ${on ? '' : 'is-off'}`} aria-disabled={!on}>
      <JogButton dir={1} disabled={!on} onJogged={() => setTarget(null)} />
      <LiftRead lp={lp} target={target} />
      <div class="lift-scale">
        <div class="lift-marks">
          {presets.map((m, i) => {
            const at = marks[i];
            if (at === null || at === undefined) return null;
            // A word pushed off its height keeps a short tick; an elbow leader carries the line
            // to a notch at the preset's true height on the rail.
            const truth = (Math.min(100, Math.max(0, m.p)) / 100) * span;
            const moved = Math.abs(at - truth) >= 1;
            return [
              moved && (
                <span
                  key={`${m.name}-lead`}
                  class={`mark-lead ${at > truth ? 'from-above' : 'from-below'}`}
                  style={{
                    bottom: `${Math.min(at, truth)}px`,
                    height: `${Math.abs(at - truth)}px`,
                  }}
                  aria-hidden="true"
                  data-testid={`lift-${m.name.toLowerCase()}-notch`}
                />
              ),
              <button
                key={m.name}
                type="button"
                class={`mark ${shown === m.p ? 'is-at' : ''} ${moved ? 'is-moved' : ''}`}
                style={{ bottom: `${at}px` }}
                disabled={!on}
                onClick={() => go(m.p)}
                data-testid={`lift-${m.name.toLowerCase()}`}
              >
                {m.name}
                <span class="sr-only">, lift to {m.p} %</span>
              </button>,
            ];
          })}
        </div>
        <RailSlider railRef={rail} lp={lp} target={target} disabled={!on} onTarget={setTarget} />
      </div>
      <JogButton dir={-1} disabled={!on} onJogged={() => setTarget(null)} />
    </div>
  );
}

/** Where the lift is (`lp`, live) and, while it travels, where it was sent. The slider says the same. */
function LiftRead(props: { lp: number | null; target: number | null }) {
  const { lp, target } = props;
  return (
    <p class="lift-read num" aria-hidden="true" data-testid="lift-read">
      {lp === null ? (
        <span class="lift-none">no reading</span>
      ) : (
        <span class="v">
          {lp}
          <small>%</small>
        </span>
      )}
      {target !== null && target !== lp && (
        <span class="lift-to">
          → {target}
          <small>%</small>
        </span>
      )}
    </p>
  );
}

function RailSlider(props: {
  railRef: { current: HTMLDivElement | null };
  lp: number | null;
  target: number | null;
  disabled: boolean;
  onTarget: (p: number | null) => void;
}) {
  const pointer = useRef<number | null>(null);
  const token = useRef(0);
  const drag = useRef(new LiftDrag());
  const [dragging, setDragging] = useState(false);
  const { lp, target, disabled } = props;
  const thumb = target ?? lp;

  function at(e: PointerEvent): number {
    const r = props.railRef.current?.getBoundingClientRect();
    return r ? pctFromY(e.clientY, r.top, r.height) : 0;
  }

  function move(e: PointerEvent) {
    if (pointer.current !== e.pointerId) return;
    const p = at(e);
    props.onTarget(p);
    const send = drag.current.move(p, performance.now());
    if (send !== null) ctl.lift(send, token.current);
  }

  function down(e: PointerEvent) {
    if (disabled || pointer.current !== null) return;
    pointer.current = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    token.current = ctl.hold();
    drag.current = new LiftDrag();
    setDragging(true);
    move(e);
  }

  function up(e: PointerEvent) {
    if (pointer.current !== e.pointerId) return;
    pointer.current = null;
    setDragging(false);
    const send = drag.current.end();
    if (send !== null) ctl.lift(send, token.current);
  }

  function key(e: KeyboardEvent) {
    if (disabled) return;
    const from = thumb ?? 0;
    const to =
      e.key === 'ArrowUp' || e.key === 'ArrowRight'
        ? from + 5
        : e.key === 'ArrowDown' || e.key === 'ArrowLeft'
          ? from - 5
          : e.key === 'PageUp'
            ? from + 20
            : e.key === 'PageDown'
              ? from - 20
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? 100
                  : null;
    if (to === null) return;
    e.preventDefault();
    const p = Math.min(100, Math.max(0, to));
    if (ctl.lift(p)) props.onTarget(p);
  }

  return (
    <div
      class="rail"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Lift"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={thumb ?? undefined}
      aria-valuetext={
        thumb === null
          ? 'no reading yet'
          : lp !== null && target !== null
            ? `sent ${target} %, at ${lp} %`
            : `${thumb} %`
      }
      aria-disabled={disabled}
      data-testid="lift-rail"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onKeyDown={key}
    >
      <div class="rail-track" ref={props.railRef}>
        {lp !== null && <span class="rail-fill" style={{ height: `${lp}%` }} />}
        {lp !== null && <span class="rail-ghost" style={{ bottom: `${lp}%` }} />}
        {thumb !== null && (
          <span class={`rail-thumb ${dragging ? 'held' : ''}`} style={{ bottom: `${thumb}%` }} />
        )}
      </div>
    </div>
  );
}

/** ▲ / ▼: press and hold sends `J ±50`, release sends `J 0` (none after a stop mid-hold). */
function JogButton(props: { dir: 1 | -1; disabled: boolean; onJogged: () => void }) {
  const token = useRef<number | null>(null);
  const [held, setHeld] = useState(false);
  const name = props.dir > 0 ? 'Jog lift up' : 'Jog lift down';

  function start() {
    if (props.disabled || token.current !== null) return;
    token.current = ctl.jog(props.dir * JOG_SPEED);
    if (token.current !== null) {
      setHeld(true);
      props.onJogged();
    }
  }

  function stop() {
    if (token.current === null) return;
    ctl.jogStop(token.current);
    token.current = null;
    setHeld(false);
  }

  // Leaving Drive mid-hold is a release.
  useEffect(() => () => stop(), []);

  return (
    <button
      type="button"
      class={`jog ${held ? 'held' : ''}`}
      aria-label={name}
      aria-pressed={held}
      disabled={props.disabled}
      data-testid={props.dir > 0 ? 'jog-up' : 'jog-down'}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // Enter only: Space is the app-wide E-STOP key and must stay just that.
        if (e.key === 'Enter' && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter') stop();
      }}
      onBlur={stop}
    >
      {props.dir > 0 ? <IconUp size={22} /> : <IconDown size={22} />}
    </button>
  );
}
