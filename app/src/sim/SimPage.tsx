import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { MapModel } from '../core/map/mapModel';
import { MapRenderer, type MapColors } from '../core/map/render';
import { truthOf, worldToOdom } from '../core/map/truth';
import {
  fit,
  pan,
  scaleBarMm,
  screenToWorld,
  worldToScreen,
  zoomAt,
  type View,
} from '../core/map/view';
import {
  arenaBounds,
  COLORS,
  eraseNear,
  parseArena,
  preset,
  PRESETS,
  randomArena,
  REFLECTION,
  toWorld,
  type ArenaSpec,
} from '../core/sim/arenas';
import { DEFAULT_DRIVE_SCRIPT, RUN_KINDS, SimRun, type RunKind } from '../core/sim/run';
import { drawDraft, drawMarks, type Draft, type MarkColors } from './marks';

type Speed = 1 | 2 | 4 | 8 | 0; // 0 = Max
const SPEEDS: { v: Speed; label: string }[] = [
  { v: 1, label: '1×' },
  { v: 2, label: '2×' },
  { v: 4, label: '4×' },
  { v: 8, label: '8×' },
  { v: 0, label: 'Max' },
];
type Tool = 'wall' | 'crate' | 'line' | 'patch' | 'erase';
const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'wall', label: 'Wall', hint: 'Drag to draw a wall.' },
  { id: 'crate', label: 'Crate', hint: 'Click to place a 60 mm crate.' },
  {
    id: 'line',
    label: 'Line',
    hint: 'Click points; double-click or Enter to finish, Esc to drop.',
  },
  { id: 'patch', label: 'Patch', hint: 'Drag a colour patch.' },
  { id: 'erase', label: 'Erase', hint: 'Click a wall, crate, line or patch to remove it.' },
];
const SAVED_KEY = 'studio.sim.arenas';
const SNAP = 50;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
const MAX_FRAME_MS = 24; // Max speed: simulate for this long per frame, then draw

function loadSaved(): ArenaSpec[] {
  try {
    const raw = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as unknown[];
    return raw.flatMap((r) => {
      const p = parseArena(JSON.stringify(r));
      return 'spec' in p ? [p.spec] : [];
    });
  } catch {
    return [];
  }
}

function storeSaved(list: ArenaSpec[]): void {
  localStorage.setItem(SAVED_KEY, JSON.stringify(list));
}

function arenaFor(source: string, seed: number, saved: ArenaSpec[]): ArenaSpec {
  if (source === 'random') return randomArena(seed);
  if (source.startsWith('saved:')) {
    const s = saved.find((a) => a.name === source.slice(6));
    if (s) return structuredClone(s);
  }
  return preset(source) ?? (preset('crates') as ArenaSpec);
}

const fmtClock = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
};

const lengthText = (mm: number) =>
  mm < 1000 ? `${Math.round(mm)} mm` : `${(mm / 1000).toFixed(1)} m`;

/**
 * 04-APP §5.7 Sim page (T6.5, desktop). One run bar across the top and the sheet everywhere else:
 * VirtualMule in its true arena, driven hands-free by a script, the verdict drawn on the sheet.
 */
export function SimPage() {
  const [saved, setSaved] = useState<ArenaSpec[]>(loadSaved);
  const [source, setSource] = useState('crates');
  const [seed, setSeed] = useState(41207);
  const [spec, setSpec] = useState<ArenaSpec>(() => arenaFor('crates', 41207, []));
  const [kind, setKind] = useState<RunKind>('scan');
  const [script, setScript] = useState(DEFAULT_DRIVE_SCRIPT);
  const [speed, setSpeed] = useState<Speed>(4);
  const [truthOn, setTruthOn] = useState(true);
  const [editing, setEditing] = useState(false);
  const [tool, setTool] = useState<Tool>('wall');
  const [patchColor, setPatchColor] = useState('GREEN');
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [, setTick] = useState(0);

  const run = useRef<SimRun | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const size = useRef({ w: 0, h: 0 });
  const view = useRef<View>({ ox: 0, oy: 0, s: 0.2, follow: false });
  const draft = useRef<Draft | null>(null);
  const kick = useRef<() => void>(() => {});
  const playRef = useRef(false);
  const speedRef = useRef<Speed>(speed);
  speedRef.current = speed;
  const truthRef = useRef(truthOn);
  truthRef.current = truthOn;
  const editRef = useRef(editing);
  editRef.current = editing;

  // The idle sheet: the arena's truth and MULE hollow at the start, until a run begins.
  const idle = useMemo(() => {
    const m = new MapModel();
    m.onTelemetry({ t: 0, x: 0, y: 0, h: 0 });
    return { map: m, truth: truthOf({ world: toWorld(spec), odomOrigin: { x: 0, y: 0, h: 0 } }) };
  }, [spec]);
  const idleRef = useRef(idle);
  idleRef.current = idle;

  const fitArena = (s: ArenaSpec = spec) => {
    const { w, h } = size.current;
    if (!w || !h) return;
    const [x1, y1, x2, y2] = arenaBounds(s);
    // Centre the arena in what the verdict note (right) and the foot (bottom) leave clear.
    const NOTE = 336;
    const FOOT = 64;
    const v = fit(view.current, w - NOTE, h - FOOT, { minX: x1, maxX: x2, minY: y1, maxY: y2 }, 32);
    view.current = { ...v, ox: v.ox - FOOT / 2 / v.s, oy: v.oy + NOTE / 2 / v.s };
    kick.current();
  };

  const reset = (next: ArenaSpec | null = null) => {
    playRef.current = false;
    setPlaying(false);
    run.current = null;
    if (next) setSpec(next);
    setTick((n) => n + 1);
    kick.current();
  };

  const loadArena = (src: string, sd = seed, list = saved) => {
    const next = arenaFor(src, sd, list);
    setSource(src);
    setNotice(null);
    reset(next);
    requestAnimationFrame(() => fitArena(next));
  };

  const start = () => {
    if (editing) setEditing(false);
    draft.current = null;
    setNotice(null);
    const r = run.current;
    if (r && !r.done) {
      playRef.current = !playRef.current;
      setPlaying(playRef.current);
      kick.current();
      return;
    }
    run.current = new SimRun({ arena: spec, kind, script, seed });
    playRef.current = !run.current.done;
    setPlaying(playRef.current);
    setTick((n) => n + 1);
    kick.current();
  };

  const stop = () => {
    run.current?.abort();
    playRef.current = false;
    setPlaying(false);
    setTick((n) => n + 1);
    kick.current();
  };

  const edit = (next: ArenaSpec) => {
    if (source !== 'edited') setSource('edited');
    reset(next);
  };

  // Drawing and the run loop: one rAF while playing, or when something changed.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const renderer = new MapRenderer();
    const css = getComputedStyle(canvas);
    const v = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
    const colors: MapColors = {
      ink: v('--ink', '#1d2333'),
      pencil: v('--muted', '#596170'),
      rule: v('--line', '#c6ccbf'),
      info: v('--info', '#2a55a8'),
    };
    const mc: MarkColors = {
      ...colors,
      ok: v('--ok', '#1d7a50'),
      bad: v('--margin', '#c22f26'),
      paper: v('--ground', '#e9ece3'),
    };
    let raf = 0;
    let last = 0;
    let lastUi = 0;
    const frame = (now: number) => {
      raf = 0;
      const r = run.current;
      if (r && playRef.current && !r.done) {
        const dt = last ? Math.min(100, now - last) : 16;
        const sp = speedRef.current;
        if (sp) r.step(dt * sp);
        else {
          const t0 = performance.now();
          while (!r.done && performance.now() - t0 < MAX_FRAME_MS) r.step(500);
        }
        if (r.done) {
          playRef.current = false;
          setPlaying(false);
          setTick((n) => n + 1);
        } else if (now - lastUi > 150) {
          lastUi = now;
          setTick((n) => n + 1);
        }
      }
      last = playRef.current ? now : 0;
      const { w, h } = size.current;
      if (w && h) {
        const view0 = view.current;
        const showTruth = truthRef.current || editRef.current;
        const truth = showTruth ? (r ? truthOf(r.mule) : idleRef.current.truth) : null;
        renderer.draw(ctx, r ? r.map : idleRef.current.map, view0, {
          w,
          h,
          dpr: window.devicePixelRatio || 1,
          colors,
          truth,
          stale: !r,
        });
        const odom = r ? r.mule.odomOrigin : { x: 0, y: 0, h: 0 };
        const toScreen = (x: number, y: number) => {
          const [ox, oy] = worldToOdom(odom, x, y);
          return worldToScreen(view0, w, h, ox, oy);
        };
        if (r?.verdict) drawMarks(ctx, r.verdict.marks, r.verdict.pass, toScreen, view0.s, mc);
        if (draft.current)
          drawDraft(ctx, draft.current, (x, y) => worldToScreen(view0, w, h, x, y), mc);
      }
      if (clockRef.current) clockRef.current.textContent = fmtClock(r?.t ?? 0);
      if (playRef.current) schedule();
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    kick.current = schedule;
    let fitted = false;
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      const { width, height } = e.contentRect;
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: width, h: height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      if (!fitted) {
        fitted = true;
        fitArena();
      }
      schedule();
    });
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      kick.current = () => {};
    };
  }, []);

  useEffect(() => kick.current(), [truthOn, spec, editing]);

  // Keyboard: Space runs or pauses; Enter finishes a line; Escape drops a draft or stops a run.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select')) return;
      const d = draft.current;
      if (e.key === 'Escape') {
        if (d) {
          draft.current = null;
          kick.current();
        } else if (playRef.current) stop();
      } else if (e.key === 'Enter' && d?.k === 'line') {
        finishLine();
      } else if (e.key === ' ' && !editRef.current && !t.closest('button')) {
        e.preventDefault();
        start();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const finishLine = () => {
    const d = draft.current;
    draft.current = null;
    if (d?.k === 'line' && d.pts.length >= 2)
      edit({ ...spec, lines: [...spec.lines, { points: d.pts, width: 20 }] });
    kick.current();
  };

  // Pointer: drag pans (or draws, in edit mode); the wheel zooms about the pointer.
  const drag = useRef<{ x: number; y: number; pan: boolean } | null>(null);
  const toWorldAt = (e: PointerEvent | MouseEvent): [number, number] => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const { w, h } = size.current;
    return screenToWorld(view.current, w, h, e.clientX - rect.left, e.clientY - rect.top);
  };
  const onDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const panning = !editing || e.button !== 0;
    drag.current = { x: e.clientX, y: e.clientY, pan: panning };
    if (panning) return;
    const [x, y] = toWorldAt(e);
    const p: [number, number] = [snap(x), snap(y)];
    if (tool === 'wall') draft.current = { k: 'wall', a: p, b: p };
    else if (tool === 'patch') draft.current = { k: 'patch', a: p, b: p, color: patchColor };
    else if (tool === 'crate') edit({ ...spec, crates: [...spec.crates, [snap(x), snap(y)]] });
    else if (tool === 'erase') {
      const next = eraseNear(spec, x, y, 12 / view.current.s);
      if (next) edit(next);
    } else if (tool === 'line') {
      const d = draft.current;
      if (e.detail >= 2) return finishLine();
      draft.current =
        d?.k === 'line' ? { ...d, pts: [...d.pts, p] } : { k: 'line', pts: [p], hover: null };
    }
    kick.current();
  };
  const onMove = (e: PointerEvent) => {
    const g = drag.current;
    const d = draft.current;
    if (g?.pan) {
      view.current = pan(view.current, e.clientX - g.x, e.clientY - g.y);
      g.x = e.clientX;
      g.y = e.clientY;
      kick.current();
      return;
    }
    if (!d) return;
    const [x, y] = toWorldAt(e);
    const p: [number, number] = [snap(x), snap(y)];
    if (d.k === 'line') draft.current = { ...d, hover: p };
    else if (g) draft.current = { ...d, b: p };
    kick.current();
  };
  const onUp = () => {
    const d = draft.current;
    drag.current = null;
    if (!d || d.k === 'line') return;
    draft.current = null;
    const [ax, ay] = d.a;
    const [bx, by] = d.b;
    if (d.k === 'wall' && Math.hypot(bx - ax, by - ay) >= SNAP)
      edit({ ...spec, walls: [...spec.walls, [ax, ay, bx, by]] });
    else if (d.k === 'patch' && Math.abs(bx - ax) >= SNAP && Math.abs(by - ay) >= SNAP)
      edit({
        ...spec,
        patches: [
          ...spec.patches,
          {
            x1: Math.min(ax, bx),
            y1: Math.min(ay, by),
            x2: Math.max(ax, bx),
            y2: Math.max(ay, by),
            color: d.color,
            reflection: REFLECTION[d.color] ?? 40,
          },
        ],
      });
    kick.current();
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const { w, h } = size.current;
    view.current = zoomAt(
      view.current,
      w,
      h,
      e.clientX - rect.left,
      e.clientY - rect.top,
      Math.exp(-e.deltaY * 0.0015),
    );
    kick.current();
  };

  // Saving, export and import.
  const save = () => {
    const name = spec.name.trim() || 'Untitled arena';
    const next = [...saved.filter((a) => a.name !== name), { ...spec, name }];
    storeSaved(next);
    setSaved(next);
    setSource(`saved:${name}`);
    setNotice({ text: `Saved “${name}” in this browser.`, bad: false });
  };
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(spec, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${
      spec.name
        .trim()
        .replace(/[^\w-]+/g, '-')
        .toLowerCase() || 'arena'
    }.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importJson = async (f: File | undefined) => {
    if (!f) return;
    const p = parseArena(await f.text());
    if ('error' in p) return setNotice({ text: `Can't load ${f.name}: ${p.error}.`, bad: true });
    setSource('edited');
    setNotice({ text: `Loaded “${p.spec.name}”. Save it to keep it here.`, bad: false });
    reset(p.spec);
    requestAnimationFrame(() => fitArena(p.spec));
  };

  const r = run.current;
  const verdict = r?.verdict ?? null;
  const m = r ? r.map : null;
  const kindLabel = RUN_KINDS.find((k) => k.id === kind)?.label ?? '';
  const scaleMm = scaleBarMm(view.current.s);
  const runLabel = r && !r.done ? (playing ? 'Pause' : 'Resume') : r?.done ? 'Run again' : 'Run';

  return (
    <div class={`sim${editing ? ' is-editing' : ''}`}>
      <header class="sim-bar">
        <div class="sim-brand">Sim</div>
        <div class="sim-field">
          <label for="sim-arena">Arena</label>
          {editing ? (
            <input
              id="sim-arena"
              class="sim-input sim-name"
              value={spec.name}
              maxLength={60}
              onInput={(e) => setSpec({ ...spec, name: (e.target as HTMLInputElement).value })}
            />
          ) : (
            <select
              id="sim-arena"
              class="sim-select"
              value={source}
              onChange={(e) => loadArena((e.target as HTMLSelectElement).value)}
            >
              <optgroup label="Presets">
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.spec().name}
                  </option>
                ))}
              </optgroup>
              <option value="random">Random from seed</option>
              {saved.length > 0 && (
                <optgroup label="Saved in this browser">
                  {saved.map((a) => (
                    <option key={a.name} value={`saved:${a.name}`}>
                      {a.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {source === 'edited' && <option value="edited">{spec.name} (unsaved)</option>}
            </select>
          )}
        </div>
        <div class="sim-field sim-seed">
          <label for="sim-seed">Seed</label>
          <div class="sim-seed-row">
            <input
              id="sim-seed"
              class="sim-input"
              inputMode="numeric"
              value={seed}
              aria-describedby="seed-why"
              onChange={(e) => {
                const n = Math.max(
                  0,
                  Math.min(2 ** 31 - 1, parseInt((e.target as HTMLInputElement).value, 10) || 0),
                );
                setSeed(n);
                if (source === 'random') loadArena('random', n);
                else reset();
              }}
            />
            <button
              type="button"
              class="sim-icon"
              aria-label="New seed"
              title="New seed"
              onClick={() => {
                const n = Math.floor(Math.random() * 99999) + 1;
                setSeed(n);
                if (source === 'random') loadArena('random', n);
                else reset();
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M15.5 7A6 6 0 1 0 16 12" />
                <path d="M16 3v4h-4" />
              </svg>
            </button>
          </div>
          <small id="seed-why" class="sr-only">
            Seeds the random arena and the sensor noise; the same seed replays the same run.
          </small>
        </div>
        <div class="sim-field">
          <label for="sim-kind">Behaviour</label>
          <select
            id="sim-kind"
            class="sim-select"
            value={kind}
            onChange={(e) => (setKind((e.target as HTMLSelectElement).value as RunKind), reset())}
          >
            {RUN_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" class="sim-btn sim-run" onClick={start}>
          {runLabel}
        </button>
        <button
          type="button"
          class="sim-btn sim-quiet"
          aria-pressed={editing}
          onClick={() => ((draft.current = null), setEditing(!editing), reset())}
        >
          {editing ? 'Done editing' : 'Edit arena'}
        </button>
        <div class="sim-field">
          <span id="speed-l">Speed</span>
          <div class="sim-seg" role="radiogroup" aria-labelledby="speed-l">
            {SPEEDS.map((s) => (
              <button
                key={s.label}
                type="button"
                role="radio"
                aria-checked={speed === s.v}
                onClick={() => setSpeed(s.v)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <p class="sim-clock" aria-label="Simulated time">
          <span ref={clockRef}>00:00.0</span>
          <small>s</small>
        </p>
        <button type="button" class="sim-stop" onClick={stop} disabled={!r || r.done}>
          Stop
        </button>
      </header>

      <main class="sim-sheet">
        <canvas
          ref={canvasRef}
          class="sim-canvas"
          aria-label={`Sheet: ${spec.name}, ${kindLabel}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onWheel={onWheel}
          onDblClick={() => !editing && fitArena()}
        />

        {editing && (
          <nav class="sim-tools" aria-label="Arena tools">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                type="button"
                class="sim-tool"
                aria-pressed={tool === t.id}
                title={t.hint}
                onClick={() => ((draft.current = null), setTool(t.id), kick.current())}
              >
                {t.label}
              </button>
            ))}
            {tool === 'patch' && (
              <select
                class="sim-select sim-colour"
                aria-label="Patch colour"
                value={patchColor}
                onChange={(e) => setPatchColor((e.target as HTMLSelectElement).value)}
              >
                {COLORS.filter((c) => c !== 'BLACK').map((c) => (
                  <option key={c} value={c}>
                    {c === 'NONE' ? 'Edge' : c[0] + c.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            )}
            <span class="sim-tools-gap" />
            <button type="button" class="sim-tool" onClick={save}>
              Save
            </button>
            <button type="button" class="sim-tool" onClick={exportJson}>
              Export
            </button>
            <button type="button" class="sim-tool" onClick={() => fileRef.current?.click()}>
              Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => void importJson((e.target as HTMLInputElement).files?.[0])}
            />
          </nav>
        )}

        <aside class="sim-note" aria-live="polite">
          {notice ? (
            <p class={`sim-notice${notice.bad ? ' is-bad' : ''}`}>{notice.text}</p>
          ) : editing ? (
            <>
              <h1 class="sim-verdict">Editing {spec.name}</h1>
              <p>
                {TOOLS.find((t) => t.id === tool)?.hint} Everything snaps to 5 cm. MULE starts at
                the hollow triangle, facing up.
              </p>
            </>
          ) : verdict ? (
            <>
              <h1 class={`sim-verdict ${verdict.pass ? 'is-pass' : 'is-fail'}`}>{verdict.title}</h1>
              <p>{verdict.detail}</p>
              <p class="sim-meta">
                {kindLabel} · {spec.name} · seed {seed} · {((r?.t ?? 0) / 1000).toFixed(1)} s
              </p>
            </>
          ) : r ? (
            <>
              <h1 class="sim-verdict">{kindLabel}</h1>
              <p>
                {playing ? 'Running' : 'Paused'}: {r.doing}. The check is drawn on the sheet when it
                ends.
              </p>
            </>
          ) : (
            <>
              <h1 class="sim-verdict">Ready</h1>
              <p>
                {kindLabel} on {spec.name}. Press Run (or Space); MULE runs it hands-free and the
                check is drawn where it was judged.
              </p>
            </>
          )}
          {kind === 'script' && !editing && (
            <label class="sim-script">
              <span>Drive script</span>
              <textarea
                value={script}
                rows={9}
                spellcheck={false}
                onInput={(e) => setScript((e.target as HTMLTextAreaElement).value)}
                onChange={() => reset()}
              />
            </label>
          )}
        </aside>

        <footer class="sim-foot">
          <p class="sim-scale">
            <i style={{ width: `${Math.round(scaleMm * view.current.s)}px` }} />
            <b>{scaleMm >= 1000 ? `${scaleMm / 1000} m` : `${scaleMm / 10} cm`}</b>
          </p>
          {m ? (
            <p>
              <b>{lengthText(m.pathLengthMm)}</b> driven · <b>{m.hits}</b> hits ·{' '}
              <b>{m.scans.length}</b> {m.scans.length === 1 ? 'scan' : 'scans'}
            </p>
          ) : (
            <p>
              <b>{spec.crates.length}</b> {spec.crates.length === 1 ? 'crate' : 'crates'} ·{' '}
              <b>{spec.walls.length}</b> walls · <b>{spec.lines.length}</b>{' '}
              {spec.lines.length === 1 ? 'line' : 'lines'}
            </p>
          )}
          <button
            type="button"
            class="sim-truth"
            role="switch"
            aria-checked={truthOn}
            onClick={() => setTruthOn(!truthOn)}
          >
            <span class="sim-switch">
              <span />
            </span>
            <i class="sim-key" aria-hidden="true" />
            Truth
          </button>
          <button type="button" class="sim-fit" onClick={() => fitArena()}>
            Fit arena
          </button>
        </footer>
      </main>
    </div>
  );
}
