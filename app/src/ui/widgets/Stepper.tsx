import { IconMinus, IconPlus } from '../icons';

/** Two 48 px buttons around a tabular value with its grey unit (DESIGN.md Settings controls). */
export function Stepper(props: {
  labelId: string;
  what: string;
  value: number;
  unit?: string;
  range: readonly [number, number];
  onChange: (v: number) => void;
  testid: string;
  /** The value one step down (-1) or up (1); default ±1. */
  next?: (dir: 1 | -1) => number;
  disabled?: boolean;
}) {
  const next = props.next ?? ((d: 1 | -1) => props.value + d);
  const [lo, hi] = props.range;
  return (
    <div class="stepper" role="group" aria-labelledby={props.labelId}>
      <button
        type="button"
        aria-label={`Lower ${props.what}`}
        disabled={props.disabled || props.value <= lo}
        onClick={() => props.onChange(next(-1))}
      >
        <IconMinus />
      </button>
      <output class="v num" aria-live="polite" data-testid={props.testid}>
        {props.value}
        {props.unit && <small>{props.unit}</small>}
      </output>
      <button
        type="button"
        aria-label={`Raise ${props.what}`}
        disabled={props.disabled || props.value >= hi}
        onClick={() => props.onChange(next(1))}
      >
        <IconPlus />
      </button>
    </div>
  );
}
