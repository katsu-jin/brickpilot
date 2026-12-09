import { store } from '../runtime';
import { Lane, Trace, V } from './Trace';

/** Distance trace range on Drive (mm); further readings pin to the top. */
export const DIST_MAX = 1500;
/** Speed lane range (mm/s), symmetric about zero. */
export const SPEED_MAX = 400;

/** Floor colour names → swatch fills, tuned to read on the paper ground. */
export const FLOOR: Record<string, string> = {
  BLACK: '#15171a',
  WHITE: '#ffffff',
  RED: '#d23a32',
  GREEN: '#2f8f5b',
  BLUE: '#2f5fd0',
  YELLOW: '#f2c814',
  NONE: 'transparent',
};

export function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** The guard's zones as trace bands (none when the guard is off). */
export function guardBands(cfg: Record<string, unknown>) {
  const stop = num(cfg.stop, 120);
  const slow = num(cfg.slow, 350);
  const on = num(cfg.guard, 1) !== 0;
  return {
    stop,
    slow,
    on,
    /** True once the hub has sent its config (K); until then the numbers are only defaults. */
    known: typeof cfg.stop === 'number' || typeof cfg.guard === 'number',
    bands: on
      ? [
          { from: 0, to: stop, cls: 'band-stop' },
          { from: stop, to: slow, cls: 'band-slow' },
        ]
      : [],
  };
}

/** The distance lane's note: the live guard word, else the thresholds once the hub has sent them. */
export function guardNote(word: string | null, g: ReturnType<typeof guardBands>) {
  if (word) return word;
  if (!g.known) return undefined;
  // No-break spaces: a narrow line never strands a number on its own.
  return g.on ? `slows\u00a0${g.slow}, stops\u00a0${g.stop}` : 'guard off';
}

/** What the guard is doing right now, from the hub's flags (O = holding, G = limiting). */
export function guardWord(f: readonly string[] | undefined): string | null {
  if (!f) return null;
  if (f.includes('O')) return 'guard stop';
  if (f.includes('G')) return 'guard slow';
  return null;
}

/**
 * The stick's note while the guard holds forward motion (flag O): what frees the robot. The hub
 * keeps forward blocked after a too-close reading until it backs off or turns on the spot (a turn
 * with any forward push keeps it blocked), so the note says exactly that.
 */
export function guardHint(f: readonly string[] | undefined): string | null {
  return f?.includes('O') ? 'Too close: back off or turn on the spot' : null;
}

/** Drive's readouts (04-APP §5.1): the distance lane, a speed lane in landscape, one ruled line. */
export function TelemetryStrip({ compact = false }: { compact?: boolean }) {
  const t = store.telemetry.value;
  const g = guardBands(store.config.value);
  const caps = store.identity.value?.caps;
  const has = (cap: string) => !caps || caps.includes(cap);
  const d = t?.d ?? null;
  const zone =
    d === null ? 'none' : g.on && d <= g.stop ? 'stop' : g.on && d <= g.slow ? 'slow' : 'clear';
  const word = guardWord(t?.f);
  const claw = t?.g && t.g !== 'NA' ? t.g.toLowerCase() : null;
  const lift = has('lift') && typeof t?.lp === 'number';

  if (compact)
    return (
      <div class="strip strip-3d" aria-live="off">
        <dl class="readline readline-3d">
          <div class="rl-dist">
            <dt>Distance</dt>
            <dd>
              <span class={`v num zone-${zone}`} data-testid="distance">
                {d === null ? (t ? 'no echo' : '—') : `${d} mm`}
              </span>
              {word ? (
                <span class="rl-word">{word}</span>
              ) : (
                // no lanes here to say it, so the readline does (as the lane note does)
                !g.on && <span class="rl-word is-off">guard off</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>
              <V v={t?.v} unit="mm/s" testid="speed" />
            </dd>
          </div>
          <div class="rl-head">
            <dt>Heading</dt>
            <dd>
              <V v={t?.h} unit="°" />
            </dd>
          </div>
        </dl>
      </div>
    );

  return (
    <div class="strip" aria-live="off">
      <Lane
        hero
        label="Distance"
        tone={word ? 'stop' : ''}
        value={
          <span class={`v num zone-${zone}`} data-testid="distance">
            {d === null ? (t ? 'no echo' : '—') : `${d} mm`}
          </span>
        }
        note={guardNote(word, g)}
      >
        <Trace
          k="d"
          min={0}
          max={DIST_MAX}
          h={76}
          label="Distance, last 10 seconds"
          bands={g.bands}
        />
      </Lane>

      <Lane class="lane-drive-speed" label="Speed" value={<V v={t?.v} unit="mm/s" />}>
        <Trace
          k="v"
          min={-SPEED_MAX}
          max={SPEED_MAX}
          h={44}
          label="Speed, last 10 seconds"
          rules={[0]}
          ticks={false}
        />
      </Lane>

      <dl class="readline">
        <div class="rl-speed">
          <dt>Speed</dt>
          <dd>
            <V v={t?.v} unit="mm/s" testid="speed" />
          </dd>
        </div>
        <div>
          <dt>Heading</dt>
          <dd>
            <V v={t?.h} unit="°" />
          </dd>
        </div>
        <div>
          <dt>Floor</dt>
          <dd>
            {!has('color') || t?.c === null ? (
              <span class="v is-word">no sensor</span>
            ) : t?.c && t.c !== 'NONE' ? (
              <span class="v floor">
                <span class="swatch" style={{ background: FLOOR[t.c] ?? 'transparent' }} />
                {t.c.toLowerCase()}
              </span>
            ) : (
              <span class="v is-word">{t?.c === 'NONE' ? 'none' : '—'}</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Odometry</dt>
          <dd>
            <span class="v num" data-testid="odometry">
              {t && typeof t.x === 'number' ? `${t.x}, ${t.y ?? 0}` : '—'}
            </span>
          </dd>
        </div>
        {lift && (
          <div class="rl-lift">
            <dt>Lift</dt>
            <dd>
              <V v={t?.lp ?? null} unit="%" />
            </dd>
          </div>
        )}
        {has('claw') && claw && (
          <div class="rl-claw">
            <dt>Claw</dt>
            <dd>
              <span class={`v ${claw === 'hold' ? 'is-ok' : ''}`}>{claw}</span>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
