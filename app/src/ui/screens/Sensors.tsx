import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { clockText } from '../../core/app/auto';
import { batteryLevel, batteryPercent } from '../../core/state/battery';
import { flagName, portRows } from '../../core/state/sensors';
import { IconCheck, IconClose, IconMinus } from '../icons';
import { ctl, sheetOpen, store } from '../runtime';
import { shareFile } from '../shareFile';
import {
  DIST_MAX,
  FLOOR,
  guardBands,
  guardNote,
  guardWord,
  num,
  SPEED_MAX,
} from '../widgets/TelemetryStrip';
import { Lane, Trace, V } from '../widgets/Trace';

const MODE: Record<string, string> = {
  MAN: 'Manual',
  AUTO: 'Auto',
  ESTOP: 'E-stop',
  CAL: 'Calibrating',
};
/** Turn rate lane range (°/s), symmetric about zero. */
const TURN_MAX = 180;
const LANE_H = 44;

/**
 * 04-APP §5.2. Strip-chart lanes on one time axis (the last 10 s, newest at the right edge), the
 * live value at each lane's end; then heading, claw, battery, ports and the raw `T` line.
 */
export function Sensors() {
  const t = store.telemetry.value;
  const cfg = store.config.value;
  const id = store.identity.value;
  const g = guardBands(cfg);
  const tiltMax = num(cfg.tilt, 30);
  const caps = id?.caps;
  const has = (cap: string) => !caps || caps.includes(cap);

  const d = t?.d ?? null;
  const zone =
    d === null ? 'none' : g.on && d <= g.stop ? 'stop' : g.on && d <= g.slow ? 'slow' : 'clear';
  const pct = batteryPercent(t?.bat);
  const level = batteryLevel(store.hubStatus.value, t?.f ?? []);
  const p = t?.p ?? 0;
  const q = t?.q ?? 0;
  const tiltNear = Math.max(Math.abs(p), Math.abs(q)) >= tiltMax * 0.66;
  const word = guardWord(t?.f);
  const tiltSpan = tiltMax + 20;

  return (
    <main class="sensors" aria-label="Sensors" aria-live="off" tabIndex={0}>
      <p class="status-line" data-testid="status-row">
        {t && <span class="status-mode">{t.m ? (MODE[t.m] ?? t.m) : 'Waiting for mode'}</span>}
        {t?.a && <span>{t.st ? `${t.a}, step ${t.st}` : t.a}</span>}
        {(t?.f ?? []).map((f) => (
          <span key={f} class="status-flag">
            {flagName(f)}
          </span>
        ))}
        {ctl.log.value.mode === 'logging' && (
          <span class="status-log">
            <span class="rec-dot" aria-hidden="true" />
            logging
          </span>
        )}
        {!t && (
          <button type="button" class="link-btn" onClick={() => (sheetOpen.value = true)}>
            Connect, or try Demo mode
          </button>
        )}
      </p>

      {/* In landscape these two columns scroll on their own: the keyboard must reach them. */}
      <div class="lanes" tabIndex={0} role="group" aria-label="Sensor traces">
        {has('dist') ? (
          <Lane
            label="Distance"
            tone={word ? 'stop' : ''}
            value={
              <span class={`v num zone-${zone}`} data-testid="s-distance">
                {d === null ? (t ? 'no echo' : '—') : d}
                {d !== null && <small>mm</small>}
              </span>
            }
            note={guardNote(word, g)}
          >
            <Trace
              k="d"
              min={0}
              max={DIST_MAX}
              h={LANE_H}
              label="Distance, last 10 seconds"
              bands={g.bands}
            />
          </Lane>
        ) : (
          <Absent label="Distance" what="distance sensor" />
        )}

        {has('color') && t?.c !== null ? (
          <Lane
            label="Floor"
            value={
              t?.c && t.c !== 'NONE' ? (
                <span class="v floor">
                  <span class="swatch" style={{ background: FLOOR[t.c] ?? 'transparent' }} />
                  {t.c.toLowerCase()}
                </span>
              ) : (
                <span class="v is-word">{t?.c === 'NONE' ? 'none' : '—'}</span>
              )
            }
            note={typeof t?.r === 'number' ? `reflects ${t.r}%` : undefined}
          >
            <Trace k="r" min={0} max={100} h={LANE_H} label="Reflection, last 10 seconds" />
          </Lane>
        ) : (
          <Absent label="Floor" what="colour sensor" />
        )}

        <Lane label="Speed" value={<V v={t?.v} unit="mm/s" testid="s-speed" />}>
          <Trace
            k="v"
            min={-SPEED_MAX}
            max={SPEED_MAX}
            h={LANE_H}
            label="Speed, last 10 seconds"
            rules={[0]}
          />
        </Lane>

        <Lane label="Turn" value={<V v={t?.w} unit="°/s" />}>
          <Trace
            k="w"
            min={-TURN_MAX}
            max={TURN_MAX}
            h={LANE_H}
            label="Turn rate, last 10 seconds"
            rules={[0]}
          />
        </Lane>

        <Lane
          label="Tilt"
          tone={tiltNear ? 'warn' : ''}
          value={
            <span class="v num">
              {t ? (
                <span class="tilt-pair">
                  <span>
                    <small>p</small>
                    {p}°
                  </span>
                  <span>
                    <small>r</small>
                    {q}°
                  </span>
                </span>
              ) : (
                '—'
              )}
            </span>
          }
          note={`pitch solid, roll dashed; trips at ${tiltMax}°`}
        >
          <Trace
            k={['p', 'q']}
            min={-tiltSpan}
            max={tiltSpan}
            h={LANE_H}
            label="Pitch and roll, last 10 seconds"
            rules={[-tiltMax, 0, tiltMax]}
          />
        </Lane>

        {has('lift') && t?.lp !== null ? (
          <Lane
            label="Lift"
            value={<V v={t?.lp} unit="%" />}
            note={typeof t?.la === 'number' ? `motor ${t.la}°` : undefined}
          >
            <Trace k="lp" min={0} max={100} h={LANE_H} label="Lift position, last 10 seconds" />
          </Lane>
        ) : (
          <Absent label="Lift" what="lift" />
        )}

        <div class="lane-axis" aria-hidden="true">
          <span>−10 s</span>
          <span>−5 s</span>
          <span>now</span>
        </div>
      </div>

      <div class="sheet-rows" tabIndex={0} role="group" aria-label="Sensor readings">
        <LogRow />

        <Row label="Heading">
          <div class="heading-row">
            <Compass h={t?.h ?? 0} live={typeof t?.h === 'number'} />
            <dl class="pairs num">
              <dt>heading</dt>
              <dd>{typeof t?.h === 'number' ? `${t.h}°` : '—'}</dd>
              <dt>x</dt>
              <dd>{typeof t?.x === 'number' ? `${t.x} mm` : '—'}</dd>
              <dt>y</dt>
              <dd>{typeof t?.y === 'number' ? `${t.y} mm` : '—'}</dd>
            </dl>
          </div>
        </Row>

        <Row label="Claw" tone={t?.g === 'HOLD' ? 'ok' : ''}>
          {has('claw') && t?.g !== 'NA' ? (
            <span class="v">{t?.g ? t.g.toLowerCase() : '—'}</span>
          ) : (
            <p class="absent">No claw on this build</p>
          )}
        </Row>

        <Row label="Battery" tone={level === 'ok' ? '' : 'warn'}>
          <span class="v num" data-testid="s-battery">
            {pct === null ? '—' : pct}
            {pct !== null && <small>%</small>}
          </span>
          <span class="row-note num">
            {typeof t?.bat === 'number' ? `${(t.bat / 1000).toFixed(2)} V` : ''}
            {level !== 'ok' && <b>{level === 'critical' ? ', critical' : ', low'}</b>}
          </span>
        </Row>

        <Row label="Ports">
          <ul class="ports" data-testid="ports">
            {portRows(id).map((r) => (
              <li key={r.port} class={r.id ? '' : 'is-empty'}>
                <span class="port-letter">{r.port}</span>
                <span class="port-dev">{r.device}</span>
                <span class="port-role">{r.role ?? (r.id ? 'unused' : '')}</span>
                {r.cal && <Cal state={r.cal} />}
              </li>
            ))}
          </ul>
          {id && (
            <p class="row-foot num">
              {id.build} {id.ver}, firmware {id.fw}
            </p>
          )}
        </Row>

        <Row label="Raw">
          {t ? (
            <dl class="raw" data-testid="raw">
              {Object.entries(t.kv).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p class="absent">Waiting for the first T line.</p>
          )}
        </Row>
      </div>
    </main>
  );
}

/** 04-APP §5.2 Log (T8.3): record every `T` line to a CSV, then share the file. */
function LogRow() {
  const log = ctl.log.value;
  const [, tick] = useState(0);
  useEffect(() => {
    if (log.mode !== 'logging') return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [log.mode]);
  const rows = (n: number) => (
    <>
      <span class="num">{n.toLocaleString('en')}</span> {n === 1 ? 'row' : 'rows'}
    </>
  );
  const download = () => {
    const csv = ctl.logCsv();
    if (log.mode === 'done' && csv)
      void shareFile(log.file, csv, 'text/csv', { title: log.file, download: true });
  };
  return (
    <Row label="Log">
      {log.mode === 'logging' ? (
        <>
          <p class="log-meta" data-testid="log-meta" aria-live="off">
            <span class="rec-dot" aria-hidden="true" />
            Logging <span class="num">{clockText(Date.now() - log.startedAt)}</span> ·{' '}
            {rows(log.rows)}
          </p>
          <button
            type="button"
            class="auto-start log-btn"
            data-testid="log-stop"
            onClick={() => ctl.stopLog()}
          >
            Stop
          </button>
        </>
      ) : log.mode === 'done' ? (
        <>
          <p class="log-meta" data-testid="log-meta">
            Last log <span class="num">{clockText(log.ms)}</span> · {rows(log.rows)}
          </p>
          <button
            type="button"
            class="auto-start is-primary log-btn"
            data-testid="log-download"
            onClick={download}
          >
            Download CSV
          </button>
          <p class="row-foot log-foot">
            Kept until the next log.
            <button
              type="button"
              class="macro-link"
              data-testid="log-record"
              onClick={() => ctl.startLog()}
            >
              Record again
            </button>
          </p>
        </>
      ) : (
        <>
          <p class="log-meta is-idle">Records every telemetry line to a CSV.</p>
          <button
            type="button"
            class="auto-start log-btn"
            data-testid="log-record"
            onClick={() => ctl.startLog()}
          >
            Record
          </button>
        </>
      )}
    </Row>
  );
}

export function Row(props: { label: string; tone?: string; children: ComponentChildren }) {
  return (
    <section class={`row ${props.tone ? `tone-${props.tone}` : ''}`} aria-label={props.label}>
      <h2 class="lane-label">{props.label}</h2>
      <div class="row-body">{props.children}</div>
    </section>
  );
}

function Absent({ label, what }: { label: string; what: string }) {
  return (
    <Lane label={label} value={null}>
      <p class="absent">No {what} on this build</p>
    </Lane>
  );
}

function Cal({ state }: { state: 'ok' | 'fail' | 'skip' }) {
  const label =
    state === 'ok' ? 'calibrated' : state === 'fail' ? 'calibration failed' : 'not calibrated';
  return (
    <span class={`cal cal-${state}`} title={label}>
      {state === 'ok' ? (
        <IconCheck size={16} />
      ) : state === 'fail' ? (
        <IconClose size={16} />
      ) : (
        <IconMinus size={16} />
      )}
      <span class="sr-only">{label}</span>
    </span>
  );
}

/** Compass card: north up, needle along the robot's heading (clockwise positive). */
function Compass({ h, live }: { h: number; live: boolean }) {
  return (
    <svg class={`dial ${live ? '' : 'is-off'}`} viewBox="-32 -32 64 64" aria-hidden="true">
      <circle class="dial-rim" r="30" />
      {[0, 90, 180, 270].map((a) => (
        <line
          key={a}
          class={a === 0 ? 'dial-north' : 'dial-tick'}
          x1="0"
          x2="0"
          y1="-30"
          y2="-25"
          transform={`rotate(${a})`}
        />
      ))}
      <g transform={`rotate(${h})`}>
        <path class="needle" d="M0 -22L5 6L0 2L-5 6Z" />
      </g>
    </svg>
  );
}
