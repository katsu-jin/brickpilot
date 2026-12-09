import { SPEED_VMAX, type SpeedMode } from '../../core/state/settings';
import { ctl, store } from '../runtime';

export const SPEED_LABEL: Record<SpeedMode, string> = {
  slow: 'Slow',
  normal: 'Normal',
  turbo: 'Turbo',
};
const NB = ' ';

/** Slow / Normal / Turbo → `C vmax` (sent live when ready, replayed on connect). */
export function SpeedSeg(props: { labelledBy?: string; label?: string; testid: string }) {
  const speed = store.settings.value.speed;
  return (
    <div
      class="seg"
      role="radiogroup"
      aria-labelledby={props.labelledBy}
      aria-label={props.labelledBy ? undefined : props.label}
    >
      {(Object.keys(SPEED_VMAX) as SpeedMode[]).map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={speed === m}
          onClick={() => ctl.setSettings({ speed: m })}
          data-testid={`${props.testid}-${m}`}
        >
          {SPEED_LABEL[m]}
          <small class="num">
            {SPEED_VMAX[m]}
            {NB}%
          </small>
        </button>
      ))}
    </div>
  );
}
