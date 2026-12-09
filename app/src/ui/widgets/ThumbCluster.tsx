import { IconShield } from '../icons';
import { ctl, ready, store } from '../runtime';
import { SpeedSeg } from './SpeedSeg';
import { guardBands } from './TelemetryStrip';

/**
 * The Top speed row (04-APP §5.1): Slow / Normal / Turbo and the Guard toggle, on the lanes'
 * spine. Above the stick in portrait; under the lanes, by the right thumb, in landscape.
 */
export function ThumbCluster() {
  return (
    <section class="thumbs" aria-label="Top speed and guard">
      <span class="lane-label" id="lbl-thumb-speed">
        Top speed
      </span>
      <SpeedSeg labelledBy="lbl-thumb-speed" testid="pad-speed" />
      <GuardToggle />
    </section>
  );
}

/**
 * Shield on/off → `C guard 1|0`. Live only: every connect starts with the hub's guard on. On is
 * the quiet default (a solid shield over "Guard"); off is the state to notice (a hollow shield
 * over "Off" in umber, and the distance note says "guard off"). The state follows the hub's
 * `K guard` reply through `store.config`.
 */
export function GuardToggle() {
  const on = guardBands(store.config.value).on;
  return (
    <button
      type="button"
      class="icon-btn guard-btn"
      aria-label="Collision guard"
      aria-pressed={on}
      title={on ? 'Collision guard on' : 'Collision guard off'}
      disabled={!ready.value}
      onClick={() => ctl.setGuard(!on)}
      data-testid="guard-toggle"
    >
      <IconShield size={20} />
      <span class="guard-word" aria-hidden="true">
        {on ? 'Guard' : 'Off'}
      </span>
    </button>
  );
}
