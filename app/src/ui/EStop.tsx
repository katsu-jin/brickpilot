import { autoLabel, clockText, stepText } from '../core/app/auto';
import { IconStop } from './icons';
import { ctl, ready, store } from './runtime';
import { useTick } from './screens/Auto';

/** Always in the top bar: 56 px, red, priority lane (04-APP §5.1). */
export function EStopButton() {
  return (
    <button
      type="button"
      class="estop"
      aria-label="Emergency stop"
      title="Emergency stop (Space or Esc)"
      onClick={() => ctl.estop()}
    >
      <IconStop size={22} />
      <span>STOP</span>
    </button>
  );
}

/** Shown while the hub (or the app) is in ESTOP; clears on the next motion. */
export function Banners() {
  const e = store.estop.value;
  const link = store.link.value;
  const r = store.reconnect.value;
  return (
    <div class="banners" aria-live="polite">
      {e.on && (
        <div class="banner banner-danger" role="status" data-testid="estop-banner">
          <strong>{e.src === 'tilt' ? 'Tipped over.' : 'Stopped.'}</strong>
          <span>
            {e.src === 'tilt'
              ? ' Set MULE upright, then move the stick.'
              : ' Motors are off. Move the stick to drive again.'}
          </span>
        </div>
      )}
      <MacroBanner />
      <RunBanner />
      {(link === 'lost' || link === 'gave_up') && (
        <div class="banner banner-warn" role="status">
          <strong>Link lost.</strong>
          <span>
            {link === 'lost'
              ? ` Reconnecting (${r.n}/${r.of}). Controls are off.`
              : ' Tap the status pill to reconnect.'}
          </span>
        </div>
      )}
    </div>
  );
}

/** While a behaviour runs, on every screen: its name, step, elapsed time and a big Abort (04 §5.4). */
function RunBanner() {
  const b = store.behaviour.value;
  const macro = store.macroRun.value.mode !== 'idle';
  const now = useTick(!!b.name && !macro);
  // A precise macro's MOVE / TURN steps are the macro's: its banner says where it is.
  if (!b.name || macro) return null;
  return (
    <div class="banner banner-run" role="status" data-testid="run-banner">
      <p class="run-text">
        <strong>{autoLabel(b.name)}</strong>
        <span>
          {stepText(b.step)}
          {b.startedAt !== null && <span class="num"> · {clockText(now - b.startedAt)}</span>}
        </span>
        <span class="run-hint">The stick takes over at once.</span>
      </p>
      <button
        type="button"
        class="run-abort"
        disabled={!ready.value}
        onClick={() => ctl.abortAuto()}
        data-testid="run-abort"
      >
        Abort
      </button>
    </div>
  );
}

/**
 * While a macro records or plays, on every screen (04 §5.4). Recording: elapsed and steps, Save
 * ends it. Playing: the macro, where it is, and the same big Abort as a behaviour run.
 */
function MacroBanner() {
  const r = store.macroRun.value;
  const now = useTick(r.mode !== 'idle', 500);
  if (r.mode === 'idle') return null;
  const t = clockText(now - r.startedAt);
  if (r.mode === 'recording')
    return (
      <div class="banner banner-run banner-rec" role="status" data-testid="macro-banner">
        <p class="run-text">
          <strong>
            <span class="rec-dot" aria-hidden="true" />
            Recording
          </strong>
          <span>
            <span class="num">{t}</span> · <span class="num">{r.steps}</span>{' '}
            {r.steps === 1 ? 'step' : 'steps'}
          </span>
          <span class="run-hint">Drive, lift and grab as usual. Save keeps it in Auto.</span>
        </p>
        <button
          type="button"
          class="run-abort"
          onClick={() => ctl.stopRecording()}
          data-testid="macro-save"
        >
          Save
        </button>
      </div>
    );
  return (
    <div class="banner banner-run" role="status" data-testid="macro-banner">
      <p class="run-text">
        <strong>{r.name}</strong>
        <span>
          {r.precise ? (
            <>
              step <span class="num">{Math.min(r.step + 1, r.of)}</span> of{' '}
              <span class="num">{r.of}</span>
            </>
          ) : (
            <>
              <span class="num">{t}</span> of <span class="num">{clockText(r.of)}</span>
            </>
          )}
        </span>
        <span class="run-hint">The stick takes over at once.</span>
      </p>
      <button
        type="button"
        class="run-abort"
        disabled={!ready.value}
        onClick={() => ctl.abortMacro()}
        data-testid="macro-abort"
      >
        Abort
      </button>
    </div>
  );
}
