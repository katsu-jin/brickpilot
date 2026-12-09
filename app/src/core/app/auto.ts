// The Auto screen's facts (04-APP §5.4): which behaviours the app offers, the config keys each one
// reads (02-PROTOCOL §5), and how a result or a step is said in words. Framework-free.
import type { Behaviour } from '../protocol/codec';

export interface AutoSetting {
  key: string;
  label: string;
  /** Protocol default, shown until the hub's `K` or a saved value says otherwise. */
  def: number | string;
  /** Numeric range and step; absent for choice settings. */
  range?: readonly [number, number];
  step?: number;
  unit?: string;
  /** Choice settings: value → word. */
  choices?: readonly (readonly [string, string])[];
  /** Shown in the row's folded line. */
  fold?: boolean;
}

export interface AutoBehaviour {
  name: Behaviour;
  label: string;
  explainer: string;
  /** Hub caps the behaviour needs (02 §3 "Needs"). */
  needs: readonly string[];
  settings: readonly AutoSetting[];
}

const LINE_COLOURS = [
  ['GREEN', 'green'],
  ['RED', 'red'],
  ['BLUE', 'blue'],
  ['YELLOW', 'yellow'],
  ['NONE', 'never'],
] as const;

/** Fetch leads; the rest in 04 §5.4 order. */
export const AUTO: readonly AutoBehaviour[] = [
  {
    name: 'FETCH',
    label: 'Fetch',
    explainer: 'Find a crate, bring it home, set it down.',
    needs: ['drive', 'lift', 'claw', 'dist'],
    settings: [],
  },
  {
    name: 'PICK',
    label: 'Seek & Grab',
    explainer: 'Find the nearest crate and lift it.',
    needs: ['drive', 'lift', 'claw', 'dist'],
    settings: [
      {
        key: 'grab',
        label: 'grabs at',
        fold: true,
        def: 70,
        range: [45, 200],
        step: 5,
        unit: 'mm',
      },
      {
        key: 'carry',
        label: 'carries at',
        fold: true,
        def: 35,
        range: [0, 100],
        step: 5,
        unit: '%',
      },
    ],
  },
  {
    name: 'DROP',
    label: 'Drop',
    explainer: 'Lower to the floor, open, back off.',
    needs: ['lift', 'claw'],
    settings: [],
  },
  {
    name: 'LINE',
    label: 'Follow Line',
    explainer: 'Follow a dark line by one edge.',
    needs: ['drive', 'color'],
    settings: [
      {
        key: 'ledge',
        label: 'edge',
        fold: true,
        def: 'L',
        choices: [
          ['L', 'left'],
          ['R', 'right'],
        ],
      },
      { key: 'lspd', label: '', fold: true, def: 120, range: [40, 300], step: 10, unit: 'mm/s' },
      { key: 'ltgt', label: 'target', def: 50, range: [5, 95], step: 1, unit: '%' },
      { key: 'lkp', label: 'P gain', def: 200, range: [10, 500], step: 10 },
      { key: 'lkd', label: 'D gain', def: 100, range: [0, 2000], step: 50 },
      { key: 'lcol', label: 'stops on', fold: true, def: 'GREEN', choices: LINE_COLOURS },
    ],
  },
  {
    name: 'SCAN',
    label: 'Scan 360',
    explainer: 'Turn once and find the nearest thing.',
    needs: ['drive', 'dist'],
    settings: [],
  },
  {
    name: 'HOME',
    label: 'Return Home',
    explainer: 'Drive back to where you zeroed.',
    needs: ['drive'],
    settings: [],
  },
  {
    name: 'CAL',
    label: 'Recalibrate',
    explainer: 'Find the lift and claw end stops again.',
    needs: [],
    settings: [],
  },
];

export function autoLabel(name: string): string {
  return AUTO.find((b) => b.name === name)?.label ?? name;
}

/**
 * The value a setting shows: the user's saved choice (replayed on every connect), else the hub's
 * applied `K`, else the protocol default. A hub that clamped the saved value is shown beside it.
 */
export function settingValue(
  s: AutoSetting,
  hub: Record<string, number | string>,
  saved: Record<string, number | string>,
): number | string {
  return saved[s.key] ?? hub[s.key] ?? s.def;
}

/** A numeric value stepped by `dir` steps, snapped to the grid and clamped to the range. */
export function stepValue(s: AutoSetting, v: number, dir: 1 | -1): number {
  const [lo, hi] = s.range ?? [-Infinity, Infinity];
  const step = s.step ?? 1;
  const snapped = dir > 0 ? Math.floor(v / step) * step + step : Math.ceil(v / step) * step - step;
  return Math.min(hi, Math.max(lo, snapped));
}

/** One setting in words for the folded line: "grabs at 70 mm", "left edge", "stops on green". */
export function settingText(s: AutoSetting, v: number | string): string {
  const p = settingParts(s, v);
  const val = p.unit ? `${p.value} ${p.unit}` : p.value;
  return (p.labelAfter ? `${val} ${p.label}` : `${p.label} ${val}`).trim();
}

/** The same words split for the folded line: the label in pencil, the value in ink, its unit small. */
export function settingParts(
  s: AutoSetting,
  v: number | string,
): { label: string; value: string; unit: string; labelAfter: boolean } {
  if (s.choices) {
    const word = s.choices.find(([k]) => k === String(v))?.[1] ?? String(v).toLowerCase();
    return s.key === 'ledge'
      ? { label: 'edge', value: word, unit: '', labelAfter: true }
      : { label: s.label, value: word, unit: '', labelAfter: false };
  }
  return { label: s.label, value: String(v), unit: s.unit ?? '', labelAfter: false };
}

/** Calibrate edge (04 §5.4): the line target is halfway between black and white, as the hub clamps it. */
export function edgeTarget(black: number, white: number): number {
  return Math.min(95, Math.max(5, Math.round((black + white) / 2)));
}

/** ms → m:ss */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const STEP_WORDS: Record<string, string> = {
  PREP: 'getting ready',
  LOOK: 'looking',
  SWEEP: 'sweeping',
  APPROACH: 'approaching',
  GRAB: 'grabbing',
  LIFT: 'lifting',
  BACKOFF: 'backing off',
  LOWER: 'lowering',
  OPEN: 'opening',
  BACK: 'backing off',
  RAISE: 'raising',
  FOLLOW: 'following',
  PAUSE: 'paused, blocked',
  SPIN: 'turning',
  AIM: 'aiming home',
  TURN: 'turning',
  FACE: 'facing the start',
  CLAW: 'claw',
  RUN: 'running',
};

/** A hub step name in words; an unknown one is lower-cased rather than hidden. */
export function stepText(step: string | null | undefined): string {
  if (!step) return 'starting';
  return STEP_WORDS[step] ?? step.toLowerCase().replace(/_/g, ' ');
}

const REASONS: Record<string, string> = {
  nothing: 'found nothing',
  empty: 'closed on nothing',
  lost: 'lost it',
  blocked: 'blocked',
  timeout: 'timed out',
  aborted: 'aborted',
  prep: 'lift or claw not ready',
  unsupported: 'not in this hub program yet',
  lift_fail: 'lift calibration failed',
  claw_fail: 'claw calibration failed',
};

/** A failure reason in words: `missing_claw` → "needs a claw". */
export function reasonText(reason: string | undefined, name?: string): string {
  if (!reason) return 'failed';
  if (reason.startsWith('missing_')) return `needs a ${deviceWord(reason.slice(8))}`;
  if (reason === 'lost' && name === 'LINE') return 'lost the line';
  return REASONS[reason] ?? reason.replace(/_/g, ' ');
}

export function deviceWord(cap: string): string {
  return (
    { dist: 'distance sensor', color: 'colour sensor', drive: 'drive', imu: 'tilt sensor' }[cap] ??
    cap
  );
}

/** First cap the build lacks, or null; null too while the hub has not said its caps. */
export function missingCap(b: AutoBehaviour, caps: readonly string[] | null): string | null {
  if (!caps || caps.length === 0) return null;
  return b.needs.find((n) => !caps.includes(n)) ?? null;
}

export interface AutoResult {
  name: string;
  ok: boolean;
  reason?: string;
  kv: Record<string, string>;
  /** When the result landed (store clock). */
  at: number;
  /** Run time, if the start was seen. */
  ms: number | null;
}

/** The last result in words, for the row and the toast. */
export function resultText(r: AutoResult): string {
  if (!r.ok) return reasonText(r.reason, r.name);
  if (r.name === 'SCAN') {
    const d = Number(r.kv.min_d);
    if (!Number.isFinite(d) || d < 0) return 'nothing in range';
    return `nearest ${d} mm at ${Number(r.kv.min_h) || 0}°`;
  }
  if (r.name === 'LINE' && r.kv.reason === 'color') return 'reached the stop colour';
  return r.ms === null ? 'done' : `done in ${clockText(r.ms)}`;
}
