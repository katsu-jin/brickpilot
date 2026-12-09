import { effect } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { MapRenderer, nearestHit, type MapColors } from '../../core/map/render';
import { truthOf } from '../../core/map/truth';
import {
  followTo,
  initialView,
  pan,
  scaleBarMm,
  SHEET_OFFSET,
  worldToScreen,
  zoomAt,
  type View,
} from '../../core/map/view';
import { ctl, ready, store } from '../runtime';

/** How long Zero stays armed for its second tap. */
export const ZERO_ARM_MS = 3000;

/** Survives leaving and coming back to the Map. */
let savedView: View = initialView(SHEET_OFFSET);
let truthOn = true;

/** A whole number with a true minus sign (U+2212), as the logbook writes it. */
export function signed(v: number): string {
  const n = Math.round(v);
  return n < 0 ? `\u2212${-n}` : `${n}`;
}

/** Where the surveyor's note may stand: clear of the sheet's edge, the pose strip and the tools. */
const NOTE_MIN_X = 12;
const NOTE_TOOLS_PX = 96;
const NOTE_MIN_Y = 44 + 52;

function lengthText(mmTotal: number): string {
  return mmTotal < 1000 ? `${Math.round(mmTotal)} mm` : `${(mmTotal / 1000).toFixed(1)} m`;
}

/**
 * 04-APP §5.3. The map is the sheet and the tools stand beside it: a north-up plot of the run
 * (10 cm grid, path, obstacle hits, scan rays, robot), the pose on the red spine, five tools in
 * one column under the right thumb, and the last scan written onto the map at its nearest hit.
 */
export function MapScreen() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const view = useRef<View>(savedView);
  const size = useRef({ w: 0, h: 0 });
  const kick = useRef<() => void>(() => {});
  const [follow, setFollow] = useState(savedView.follow);
  const [scale, setScale] = useState(savedView.s);
  const [truth, setTruth] = useState(truthOn);
  const [armed, setArmed] = useState(false);

  const t = store.telemetry.value;
  void store.mapTick.value; // re-render the readouts when the map changes
  const m = store.map;
  const live = ready.value;
  const running = store.behaviour.value.name;
  const canAuto = live && !running;
  const truthSrc = ctl.truth.value;
  const hit = nearestHit(m);
  const empty = m.path.n === 0 && m.bins.size === 0 && m.scans.length === 0;

  const setView = (v: View) => {
    view.current = v;
    savedView = v;
    if (v.follow !== follow) setFollow(v.follow);
    setScale(v.s);
    kick.current();
  };

  // Drawing: one rAF only when something changed (map, view, size); idle otherwise.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const renderer = new MapRenderer();
    const css = getComputedStyle(canvas);
    const colors: MapColors = {
      ink: css.getPropertyValue('--ink').trim() || '#1d2333',
      pencil: css.getPropertyValue('--muted').trim() || '#596170',
      rule: css.getPropertyValue('--line').trim() || '#c6ccbf',
      info: css.getPropertyValue('--info').trim() || '#2a55a8',
    };
    let raf = 0;
    const frame = () => {
      raf = 0;
      const { w, h } = size.current;
      if (!w || !h) return;
      let v = view.current;
      if (v.follow) v = view.current = savedView = followTo(v, store.map.pose, SHEET_OFFSET);
      const src = truthOn ? ctl.truth.peek() : null;
      renderer.draw(ctx, store.map, v, {
        w,
        h,
        dpr: window.devicePixelRatio || 1,
        colors,
        truth: src ? truthOf(src) : null,
        stale: !ready.peek(),
      });
      const note = noteRef.current;
      const near = nearestHit(store.map);
      if (note && near) {
        const [hx, hy] = worldToScreen(v, w, h, near.x, near.y);
        const sx = Math.min(Math.max(hx, NOTE_MIN_X), w - NOTE_TOOLS_PX);
        const sy = Math.max(hy, NOTE_MIN_Y);
        note.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px)`;
        note.style.visibility = 'visible';
        // The label runs right of its leader unless that would put it under the tools.
        const lw = (note.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
        note.classList.toggle('is-left', sx + lw > w - NOTE_TOOLS_PX && sx - lw >= NOTE_MIN_X);
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    kick.current = schedule;
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      const { width, height } = e.contentRect;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: width, h: height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      schedule();
    });
    ro.observe(canvas);
    const stop = effect(() => {
      void store.mapTick.value;
      void ctl.truth.value;
      void ready.value;
      schedule();
    });
    return () => {
      stop();
      ro.disconnect();
      cancelAnimationFrame(raf);
      kick.current = () => {};
    };
  }, []);

  useEffect(() => kick.current(), [truth, hit?.x, hit?.y]);

  // Zero's second tap must come within ZERO_ARM_MS.
  useEffect(() => {
    if (!armed) return;
    const id = setTimeout(() => setArmed(false), ZERO_ARM_MS);
    return () => clearTimeout(id);
  }, [armed]);

  // Gestures: one finger pans, two pinch, the wheel zooms, double tap zooms in.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onDown = (e: PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
  };
  const onMove = (e: PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    if (!prev) return;
    const cur = local(e);
    const { w, h } = size.current;
    if (ps.size === 1) {
      if (cur.x !== prev.x || cur.y !== prev.y)
        setView(pan(view.current, cur.x - prev.x, cur.y - prev.y));
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)?.[1];
      if (!other) return;
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(cur.x - other.x, cur.y - other.y);
      const mid0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const mid1 = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 };
      let v = d0 > 0 ? zoomAt(view.current, w, h, mid1.x, mid1.y, d1 / d0) : view.current;
      if (!v.follow) v = pan(v, mid1.x - mid0.x, mid1.y - mid0.y);
      setView(v);
    }
    ps.set(e.pointerId, cur);
  };
  const onUp = (e: PointerEvent) => pointers.current.delete(e.pointerId);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = local(e);
    const { w, h } = size.current;
    setView(zoomAt(view.current, w, h, p.x, p.y, Math.exp(-e.deltaY * 0.0015)));
  };
  const onDouble = (e: MouseEvent) => {
    const p = local(e);
    const { w, h } = size.current;
    setView(zoomAt(view.current, w, h, p.x, p.y, 2));
  };
  const onKey = (e: KeyboardEvent) => {
    const { w, h } = size.current;
    const step = 40;
    const keys: Record<string, () => View> = {
      ArrowLeft: () => pan(view.current, step, 0),
      ArrowRight: () => pan(view.current, -step, 0),
      ArrowUp: () => pan(view.current, 0, step),
      ArrowDown: () => pan(view.current, 0, -step),
      '+': () => zoomAt(view.current, w, h, w / 2, h / 2, 1.5),
      '=': () => zoomAt(view.current, w, h, w / 2, h / 2, 1.5),
      '-': () => zoomAt(view.current, w, h, w / 2, h / 2, 1 / 1.5),
    };
    const f = keys[e.key];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    setView(f());
  };

  const toggleFollow = () => {
    const v = view.current;
    setView(
      v.follow
        ? { ...v, follow: false }
        : followTo({ ...v, follow: true }, store.map.pose, SHEET_OFFSET),
    );
  };
  const onZero = () => {
    if (!armed) return setArmed(true);
    setArmed(false);
    ctl.zero();
  };
  const onTruth = () => {
    truthOn = !truth;
    setTruth(truthOn);
  };

  const barMm = scaleBarMm(scale);
  const why = running
    ? 'Scan and Home wait until this run ends.'
    : !live
      ? 'Scan, Home and Zero need a connected robot.'
      : null;

  return (
    <main class="map" aria-label="Map">
      <canvas
        ref={canvasRef}
        class="map-canvas"
        role="img"
        tabIndex={0}
        aria-label="Map of the run: path, obstacle hits and scans. Drag to pan, pinch or plus and minus to zoom."
        data-testid="map-canvas"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
        onDblClick={onDouble}
        onKeyDown={onKey}
      />
      <p class={`status-line map-pose${live ? '' : ' is-stale'}`} data-testid="map-pose">
        <span class="status-mode">Pose</span>
        {t && typeof t.x === 'number' && typeof t.y === 'number' ? (
          <span class="map-pose-v num">
            {!live && <em>last</em>}
            <i>x</i>
            {signed(t.x)}
            <small>mm</small>
            <i>y</i>
            {signed(t.y)}
            <small>mm</small>
            <i>h</i>
            {signed(t.h ?? 0)}
            <small class="deg">°</small>
          </span>
        ) : (
          <span>no pose yet</span>
        )}
      </p>

      {hit && (
        <p class="map-note" ref={noteRef} data-testid="map-nearest">
          <span>
            nearest <b class="num">{Math.round(hit.d)}</b> mm at <b class="num">{signed(hit.h)}°</b>
          </span>
        </p>
      )}

      {empty && (
        <p class="map-empty" data-testid="map-empty">
          Drive, or run Scan, and the map draws itself here. Squares are 10 cm.
        </p>
      )}

      <div class="map-tools" role="toolbar" aria-label="Map tools" aria-orientation="vertical">
        <button
          type="button"
          class="map-tool"
          aria-pressed={follow}
          onClick={toggleFollow}
          data-testid="map-follow"
        >
          Follow
        </button>
        <button
          type="button"
          class="map-tool"
          disabled={!canAuto}
          onClick={() => ctl.auto('SCAN')}
          data-testid="map-scan"
        >
          Scan
        </button>
        <button
          type="button"
          class="map-tool"
          disabled={!canAuto}
          onClick={() => ctl.auto('HOME')}
          data-testid="map-home"
        >
          Home
        </button>
        <span class="map-tools-gap" />
        <button
          type="button"
          class={`map-tool is-quiet${armed ? ' is-armed' : ''}`}
          disabled={!live}
          onClick={onZero}
          aria-label={armed ? 'Tap again to zero odometry' : 'Zero odometry'}
          data-testid="map-zero"
        >
          {armed ? 'Zero?' : 'Zero'}
        </button>
        <button
          type="button"
          class="map-tool is-quiet"
          disabled={empty}
          onClick={() => ctl.clearMap()}
          data-testid="map-clear"
        >
          Clear
        </button>
      </div>

      <div class="map-foot">
        {armed ? (
          <p class="map-why is-armed" role="status">
            Tap again: pose goes to 0 here.
          </p>
        ) : (
          why && <p class="map-why">{why}</p>
        )}
        <p class="map-scale" aria-label={`Scale bar: ${lengthText(barMm)}`}>
          <i style={{ width: `${Math.round(barMm * scale)}px` }} />
          {lengthText(barMm)}
        </p>
        <p class="map-counts" data-testid="map-counts">
          path <b class="num">{lengthText(m.pathLengthMm)}</b> · <b class="num">{m.hits}</b>{' '}
          {m.hits === 1 ? 'hit' : 'hits'} · <b class="num">{m.scans.length}</b>{' '}
          {m.scans.length === 1 ? 'scan' : 'scans'}
        </p>
        {truthSrc && (
          <button
            type="button"
            role="switch"
            aria-checked={truth}
            class="map-truth"
            onClick={onTruth}
            data-testid="map-truth"
          >
            <span class="switch">
              <span />
            </span>
            <i class="map-truth-key" aria-hidden="true" />
            Truth <small>real arena, Demo</small>
          </button>
        )}
      </div>
    </main>
  );
}
