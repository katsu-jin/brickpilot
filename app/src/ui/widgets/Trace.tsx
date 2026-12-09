import type { ComponentChildren } from 'preact';
import { eventTicks, sparkPath } from '../../core/state/sensors';
import { HISTORY_SECONDS, type HistoryKey } from '../../core/state/store';
import { store } from '../runtime';

const W = 300;
/** Event tick height (px), standing on the trace's floor. */
const TICK = 8;

export interface Band {
  from: number;
  to: number;
  cls: string;
}

/**
 * One strip-chart trace of the last 10 s (the store's history rings), newest at the right edge.
 * Bands shade value ranges (the guard's zones); `rules` draw dashed limits (tilt trip). Stop events
 * (guard stop, E-STOP, tilt, watchdog) tick the time axis in Margin Red, so every lane shows when.
 */
export function Trace(props: {
  k: HistoryKey | HistoryKey[];
  min: number;
  max: number;
  h: number;
  label: string;
  bands?: Band[];
  rules?: number[];
  /** Event ticks on the axis; off for a trace whose width differs from the lane above it. */
  ticks?: boolean;
}) {
  void store.historyTick.value; // re-render on each new sample
  const { min, max, h } = props;
  const keys = Array.isArray(props.k) ? props.k : [props.k];
  const y = (v: number) => h - ((Math.min(max, Math.max(min, v)) - min) / (max - min)) * h;
  const cap = store.histories.d.capacity;
  const ticks =
    props.ticks === false
      ? []
      : eventTicks(store.events.value, store.lastSampleAt, cap, W, (HISTORY_SECONDS * 1000) / cap);
  return (
    <svg
      class="trace"
      viewBox={`0 0 ${W} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={props.label}
      style={{ '--h': `${h}px` }}
    >
      {(props.bands ?? []).map((b) => (
        <rect key={b.cls} class={b.cls} x="0" width={W} y={y(b.to)} height={y(b.from) - y(b.to)} />
      ))}
      {(props.rules ?? []).map((r) => (
        <line key={r} class="trace-rule" x1="0" x2={W} y1={y(r)} y2={y(r)} />
      ))}
      <line class="trace-axis" x1="0" x2={W} y1={h} y2={h} />
      {ticks.map((x, i) => (
        <line key={i} class="trace-tick" x1={x} x2={x} y1={h - TICK} y2={h} />
      ))}
      {keys.map((k, i) => {
        const ring = store.histories[k];
        return (
          <path
            key={k}
            class={i ? 'trace-line trace-line-2' : 'trace-line'}
            d={sparkPath(ring.values(), ring.capacity, W, h, min, max)}
          />
        );
      })}
    </svg>
  );
}

/**
 * A lane: label in the gutter, the trace on the margin rule, the live value at the right edge; the
 * note runs under the trace from the rule, so long notes never print over it.
 */
export function Lane(props: {
  label: string;
  value: ComponentChildren;
  note?: ComponentChildren;
  tone?: string;
  hero?: boolean;
  class?: string;
  children: ComponentChildren;
}) {
  const cls = [
    'lane',
    props.hero ? 'lane-hero' : '',
    props.tone ? `tone-${props.tone}` : '',
    props.class ?? '',
  ];
  return (
    <section class={cls.join(' ')} aria-label={props.label}>
      <h2 class="lane-label">{props.label}</h2>
      <div class="lane-trace">{props.children}</div>
      <div class="lane-value">{props.value}</div>
      {props.note && <span class="lane-note">{props.note}</span>}
    </section>
  );
}

/** Value with a small unit; a dash when there is no number. */
export function V(props: {
  v: number | string | null | undefined;
  unit?: string;
  testid?: string;
}) {
  const ok = typeof props.v === 'number' || (typeof props.v === 'string' && props.v !== '');
  return (
    <span class="v num" data-testid={props.testid}>
      {ok ? props.v : '—'}
      {ok && props.unit && <small class={props.unit === '°' ? 'deg' : ''}>{props.unit}</small>}
    </span>
  );
}
