import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  AUTO,
  deviceWord,
  edgeTarget,
  missingCap,
  resultText,
  settingParts,
  settingValue,
  stepText,
  stepValue,
  type AutoBehaviour,
  type AutoSetting,
} from '../../core/app/auto';
import { clock } from '../../core/app/console';
import { MarkCal, MarkDrop, MarkFetch, MarkGrab, MarkHome, MarkLine, MarkScan } from '../icons';
import { ctl, ready, sheetOpen, store, tab } from '../runtime';
import { Stepper } from '../widgets/Stepper';
import { Macros } from './Macros';

const MARKS: Record<string, (p: { size?: number }) => JSX.Element> = {
  FETCH: MarkFetch,
  PICK: MarkGrab,
  DROP: MarkDrop,
  LINE: MarkLine,
  SCAN: MarkScan,
  HOME: MarkHome,
  CAL: MarkCal,
};

/** Re-render every `ms` while `on`, for elapsed clocks. */
export function useTick(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [on, ms]);
  return now;
}

/**
 * 04-APP §5.4. One ruled row per behaviour on the red spine: its mark in the gutter, what it does,
 * its settings folded into one line, its last result, and Start under the right thumb. Fetch leads.
 */
export function Auto() {
  const b = store.behaviour.value;
  const live = ready.value;
  const macro = store.macroRun.value;
  return (
    <main class="auto" aria-label="Auto">
      <p class="status-line" data-testid="auto-status">
        {macro.mode === 'recording' ? (
          <>
            <span class="status-mode">Recording</span>
            <span>Save on the banner to keep it.</span>
          </>
        ) : b.name || macro.mode === 'playing' ? (
          <>
            <span class="status-mode">Busy</span>
            <span>Others wait until this run ends.</span>
          </>
        ) : live ? (
          <>
            <span class="status-mode">Idle</span>
            <span>Touching the stick aborts a run.</span>
          </>
        ) : (
          <>
            <span>Connect to start a behaviour.</span>
            <button type="button" class="link-btn" onClick={() => (sheetOpen.value = true)}>
              Connect
            </button>
          </>
        )}
      </p>
      <ul class="auto-rows">
        {AUTO.map((x) => (
          <AutoRow key={x.name} b={x} />
        ))}
      </ul>
      <Macros />
    </main>
  );
}

function AutoRow({ b }: { b: AutoBehaviour }) {
  const [open, setOpen] = useState(false);
  const run = store.behaviour.value;
  const live = ready.value;
  const caps = store.identity.value?.caps ?? null;
  const saved = store.settings.value.config;
  const hub = store.config.value;
  const missing = missingCap(b, caps);
  const running = run.name === b.name;
  const busy = !!run.name || store.macroRun.value.mode !== 'idle';
  const result = run.results[b.name];
  const Mark = MARKS[b.name] ?? MarkFetch;
  const hero = b.name === 'FETCH';
  const id = `auto-${b.name.toLowerCase()}`;
  const folded = b.settings
    .filter((s) => s.fold)
    .map((s) => settingParts(s, settingValue(s, hub, saved)));

  const start = () => {
    const args =
      b.name === 'LINE'
        ? [String(settingValue(b.settings[0] as AutoSetting, hub, saved))]
        : undefined;
    ctl.auto(b.name, args);
  };

  let note: JSX.Element;
  if (running) note = <span class="auto-res is-run">running, {stepText(run.step)}</span>;
  else if (missing)
    note = <span class="auto-res is-warn">needs a {deviceWord(missing)} on this build</span>;
  else if (result)
    note = (
      <span class={`auto-res ${result.ok ? 'is-ok' : 'is-warn'}`}>
        {resultText(result)}
        <time class="auto-at num">{clock(result.at)}</time>
        {b.name === 'SCAN' && result.ok && (
          <button
            type="button"
            class="auto-open-map"
            onClick={() => (tab.value = 'map')}
            data-testid="scan-open-map"
          >
            Open map
          </button>
        )}
      </span>
    );
  else note = <span class="auto-res">not run yet</span>;

  return (
    <li
      class={`auto-row${hero ? ' auto-hero' : ''}${running ? ' is-running' : ''}`}
      data-testid={id}
    >
      <span class="auto-mark" aria-hidden="true">
        <Mark size={hero ? 36 : 32} />
      </span>
      <h2 id={`${id}-name`} class="auto-name">
        {b.label}
      </h2>
      <button
        type="button"
        class={`auto-start${hero ? ' is-primary' : ''}`}
        disabled={!live || busy || !!missing}
        aria-describedby={`${id}-name ${id}-last`}
        onClick={start}
        data-testid={`${id}-start`}
      >
        {running ? 'Running' : 'Start'}
      </button>
      <div class="auto-body">
        <p class="auto-explain">{b.explainer}</p>
        {hero && (
          <p class="auto-chain">
            <span>Seek &amp; Grab</span>
            <span aria-label="then">→</span>
            <span>Return Home</span>
            <span aria-label="then">→</span>
            <span>Drop</span>
          </p>
        )}
        {b.settings.length > 0 && (
          <button
            type="button"
            class="auto-fold"
            aria-expanded={open}
            aria-controls={`${id}-more`}
            onClick={() => setOpen(!open)}
            data-testid={`${id}-fold`}
          >
            <span class="auto-fold-text">
              {folded.map((p, i) => {
                const val = (
                  <span class="auto-fold-v num">
                    {p.value}
                    {p.unit && <small> {p.unit}</small>}
                  </span>
                );
                return (
                  <span key={i} class="auto-fold-part">
                    {i > 0 && <span class="auto-fold-sep"> · </span>}
                    {p.labelAfter ? (
                      <>
                        {val} {p.label}
                      </>
                    ) : (
                      <>
                        {p.label && <>{p.label} </>}
                        {val}
                      </>
                    )}
                  </span>
                );
              })}
            </span>
            <svg class="auto-chev" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M3 4.5l3 3 3-3" />
            </svg>
            <span class="sr-only">{open ? ', hide settings' : ', change settings'}</span>
          </button>
        )}
        {open && b.settings.length > 0 && (
          <div class="auto-more" id={`${id}-more`}>
            {b.settings.map((s) => (
              <SettingRow key={s.key} s={s} id={id} />
            ))}
          </div>
        )}
        <p class="auto-last" id={`${id}-last`} data-testid={`${id}-result`}>
          {note}
        </p>
      </div>
    </li>
  );
}

const LONG: Record<string, string> = {
  grab: 'Grab distance',
  carry: 'Carry height',
  ledge: 'Edge',
  lspd: 'Speed',
  ltgt: 'Target reflection',
  lkp: 'Steering gain (P)',
  lkd: 'Damping gain (D)',
  lcol: 'Stop on colour',
};

function SettingRow({ s, id }: { s: AutoSetting; id: string }) {
  const saved = store.settings.value.config;
  const hub = store.config.value;
  const v = settingValue(s, hub, saved);
  const got = hub[s.key];
  const clamped = got !== undefined && saved[s.key] !== undefined && String(got) !== String(v);
  const labelId = `${id}-${s.key}-label`;
  return (
    <div class="auto-set">
      <div class="auto-set-head">
        <span id={labelId} class="auto-set-label">
          {LONG[s.key] ?? s.label}
        </span>
        {clamped && (
          <span class="auto-clamped" data-testid={`auto-clamped-${s.key}`}>
            hub applied {String(got)}
          </span>
        )}
      </div>
      {s.choices ? (
        <div
          class="seg auto-seg"
          role="radiogroup"
          aria-labelledby={labelId}
          style={{ '--n': s.choices.length }}
        >
          {s.choices.map(([k, word]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={String(v) === k}
              onClick={() => ctl.setConfig(s.key, k)}
              data-testid={`auto-${s.key}-${k}`}
            >
              {word}
            </button>
          ))}
        </div>
      ) : (
        <Stepper
          labelId={labelId}
          what={(LONG[s.key] ?? s.label).toLowerCase()}
          value={Number(v)}
          unit={s.unit}
          range={s.range ?? [0, 0]}
          next={(dir) => stepValue(s, Number(v), dir)}
          onChange={(n) => ctl.setConfig(s.key, n)}
          testid={`auto-${s.key}`}
        />
      )}
      {s.key === 'ltgt' && <CalibrateEdge />}
    </div>
  );
}

/** 04 §5.4: sensor on black, tap; on white, tap; the target becomes the midpoint. */
function CalibrateEdge() {
  const [black, setBlack] = useState<number | null>(null);
  const [white, setWhite] = useState<number | null>(null);
  const [set, setSet] = useState<number | null>(null);
  const r = store.telemetry.value?.r;
  const hasColor = (store.identity.value?.caps ?? ['color']).includes('color');
  const can = ready.value && typeof r === 'number' && hasColor;

  const take = (which: 'black' | 'white') => {
    if (typeof r !== 'number') return;
    const b = which === 'black' ? r : black;
    const w = which === 'white' ? r : white;
    if (which === 'black') setBlack(r);
    else setWhite(r);
    if (b !== null && w !== null) {
      const t = edgeTarget(b, w);
      ctl.setConfig('ltgt', t);
      setSet(t);
    } else setSet(null);
  };

  let note: string;
  if (!hasColor) note = 'No colour sensor on this build.';
  else if (!ready.value) note = 'Connect to read the floor.';
  else if (typeof r !== 'number') note = 'Waiting for a floor reading.';
  else if (set !== null) note = `Target set to ${set} %, halfway between black and white.`;
  else if (black === null) note = 'Put the sensor on black, then tap On black.';
  else note = 'Now put it on white, then tap On white.';

  return (
    <div class="auto-cal" role="group" aria-labelledby="auto-cal-title">
      <p class="auto-cal-title" id="auto-cal-title">
        Calibrate edge
        <span class="auto-cal-now num">
          {typeof r === 'number' ? (
            <>
              reads {r}
              <small> %</small>
            </>
          ) : null}
        </span>
      </p>
      <div class="auto-cal-btns">
        <button
          type="button"
          class="auto-cal-btn"
          disabled={!can}
          onClick={() => take('black')}
          data-testid="auto-cal-black"
        >
          On black
          <small class="num">{black === null ? 'tap there' : `${black} %`}</small>
        </button>
        <button
          type="button"
          class="auto-cal-btn"
          disabled={!can}
          onClick={() => take('white')}
          data-testid="auto-cal-white"
        >
          On white
          <small class="num">{white === null ? 'tap there' : `${white} %`}</small>
        </button>
      </div>
      <p class="auto-cal-note" aria-live="polite" data-testid="auto-cal-note">
        {note}
      </p>
    </div>
  );
}
