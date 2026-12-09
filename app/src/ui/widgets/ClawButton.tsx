import { useEffect, useRef } from 'preact/hooks';
import { ctl, ready, store } from '../runtime';

/** Holding the button this long lets the claw go free (`G F`) instead of the tap's action. */
export const CLAW_LONG_MS = 600;

type Face = { act: string; mode: 'O' | 'C'; word: string; tone: '' | 'ok' | 'warn' | 'busy' };

/** The claw's state → what one tap does and the word under it (04-APP §5.1). */
export function clawFace(g: string | undefined): Face {
  switch (g) {
    case 'HOLD':
      return { act: 'Release', mode: 'O', word: 'holding', tone: 'ok' };
    case 'CLOSED':
      return { act: 'Open', mode: 'O', word: 'empty', tone: 'warn' };
    // Opening is always the safe answer while the claw moves.
    case 'MOVE':
      return { act: 'Open', mode: 'O', word: 'moving', tone: 'busy' };
    case 'FREE':
      return { act: 'Grab', mode: 'C', word: 'free', tone: '' };
    case 'OPEN':
      return { act: 'Grab', mode: 'C', word: 'open', tone: '' };
    default:
      return { act: 'Grab', mode: 'C', word: '', tone: '' };
  }
}

/** One big button whose label follows the claw. Tap: grab, release or open. Hold: free. */
export function ClawButton() {
  const on = ready.value;
  const face = clawFace(store.telemetry.value?.g ?? undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const long = useRef(false);

  useEffect(() => () => clearTimeout(timer.current), []);

  function press() {
    if (!on) return;
    long.current = false;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      long.current = true;
      ctl.claw('F');
    }, CLAW_LONG_MS);
  }

  function release() {
    clearTimeout(timer.current);
  }

  return (
    <button
      type="button"
      class={`claw-btn ${face.tone ? `is-${face.tone}` : ''}`}
      disabled={!on}
      aria-describedby="claw-hint"
      data-testid="claw-btn"
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (long.current) {
          long.current = false;
          return;
        }
        ctl.claw(face.mode);
      }}
    >
      <span class="claw-act">{face.act}</span>
      <span class="claw-word" data-testid="claw-word">
        {face.tone === 'busy' && <span class="spin" aria-hidden="true" />}
        {face.word || ' '}
      </span>
      <span id="claw-hint" class="sr-only">
        Claw. Hold to let it go free.
      </span>
    </button>
  );
}
