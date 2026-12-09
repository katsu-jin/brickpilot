import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { stickCurve, stickToDrive } from '../../core/input/joystick';
import { clock } from '../../core/app/console';
import { APP_MAX_PROTO } from '../../core/link/session';
import { DEFAULT_SETTINGS, LIMITS, SPEED_VMAX } from '../../core/state/settings';
import { canVibrate } from '../../core/platform/haptics';
import { SPEED_LABEL, SpeedSeg } from '../widgets/SpeedSeg';
import { Stepper } from '../widgets/Stepper';
import { ctl, ready, store, wake } from '../runtime';

/** No-break space: a number never wraps away from its unit. */
const NB = '\u00a0';
const D = DEFAULT_SETTINGS;
const DEFAULTS_HINT = `${D.hz}${NB}Hz, ${SPEED_LABEL[D.speed]}, expo ${D.expo.toFixed(2)}, ${Math.round(D.deadzone * 100)}${NB}%`;
const RESET_ARM_MS = 4000;

/**
 * Settings (04-APP §5.6), grouped by when a change takes effect: Now (sent to the hub at once,
 * with the line sent and the hub's `K` reply under it), Next connect, This phone, App.
 */
export function Settings() {
  const s = store.settings.value;
  return (
    <main class="settings" aria-label="Settings" data-testid="settings">
      <h2 class="settings-title">Settings</h2>
      <div class="set-cols">
        <div class="set-col">
          <Group label="Now" note="sent live">
            <div class="set-row">
              <span class="set-label" id="lbl-hz">
                Telemetry rate
              </span>
              <Stepper
                labelId="lbl-hz"
                what="telemetry rate"
                value={s.hz}
                unit="Hz"
                range={LIMITS.hz}
                onChange={(hz) => ctl.setSettings({ hz })}
                testid="set-hz"
              />
            </div>
            <Receipt cfgKey="hz" sent={s.hz} />

            <div class="set-stack">
              <span class="set-label" id="lbl-speed">
                Speed
              </span>
              <SpeedSeg labelledBy="lbl-speed" testid="set-speed" />
            </div>
            <Receipt cfgKey="vmax" sent={SPEED_VMAX[s.speed]} />
          </Group>

          <Group label="Next connect">
            <Switch
              label="Start the program on connect"
              on={s.autoStart}
              onChange={(autoStart) => ctl.setSettings({ autoStart })}
              testid="set-autostart"
            />
            <div class="set-row">
              <span class="set-label" id="lbl-slot">
                Program slot
              </span>
              <Stepper
                labelId="lbl-slot"
                what="program slot"
                value={s.slot}
                range={LIMITS.slot}
                onChange={(slot) => ctl.setSettings({ slot })}
                testid="set-slot"
              />
            </div>
          </Group>
        </div>

        <div class="set-col">
          <Group label="This phone">
            <Curve expo={s.expo} deadzone={s.deadzone} />
            <Slider
              label="Stick expo"
              value={s.expo}
              range={LIMITS.expo}
              step={0.05}
              show={(v) => v.toFixed(2)}
              onChange={(expo) => ctl.setSettings({ expo })}
              testid="set-expo"
            />
            <Slider
              label="Stick deadzone"
              value={s.deadzone}
              range={LIMITS.deadzone}
              step={0.01}
              show={(v) => `${Math.round(v * 100)}`}
              unit="%"
              onChange={(deadzone) => ctl.setSettings({ deadzone })}
              testid="set-deadzone"
            />
            <Switch
              label="Vibrate on stops and events"
              note={canVibrate() ? undefined : 'not on this phone'}
              on={s.haptics}
              onChange={(haptics) => ctl.setSettings({ haptics })}
              testid="set-haptics"
            />
            <Switch
              label="Keep screen awake"
              note={wake.supported ? 'while connected' : 'not on this browser'}
              on={s.keepAwake}
              onChange={(keepAwake) => ctl.setSettings({ keepAwake })}
              testid="set-keepawake"
            />
            <div class="set-row">
              <span class="set-label" id="lbl-offset">
                Distance sensor ahead of centre <small>for the Map</small>
              </span>
              <Stepper
                labelId="lbl-offset"
                what="sensor offset"
                value={s.sensorOffsetMm}
                unit="mm"
                range={LIMITS.sensorOffsetMm}
                next={(d) => s.sensorOffsetMm + 5 * d}
                onChange={(sensorOffsetMm) => ctl.setSettings({ sensorOffsetMm })}
                testid="set-offset"
              />
            </div>
          </Group>

          <Group label="App">
            <DemoRow />
            <ResetRow />
            <About />
          </Group>
        </div>
      </div>
    </main>
  );
}

function Group(props: { label: string; note?: string; children: ComponentChildren }) {
  return (
    <section class="set-group" aria-label={props.label}>
      <h3 class="set-group-label">
        {props.label}
        {props.note && <small>{props.note}</small>}
      </h3>
      <div class="set-body">{props.children}</div>
    </section>
  );
}

/** A reply younger than this inks in as it lands; older ones (Settings reopened) just show. */
const FRESH_MS = 1500;

/** The SP1 line a live setting sent and the hub's `K` reply (red when the hub clamped it), with the
 *  time the reply landed. A fresh reply inks in, so the builder sees the change take. */
function Receipt({ cfgKey, sent }: { cfgKey: string; sent: number }) {
  const live = ready.value;
  const got = store.config.value[cfgKey];
  const at = store.configAt.value[cfgKey];
  if (!live)
    return (
      <p class="receipt receipt-off" data-testid={`receipt-${cfgKey}`}>
        Sent on the next connect
      </p>
    );
  const clamped = got !== undefined && String(got) !== String(sent);
  const fresh = at !== undefined && Date.now() - at < FRESH_MS;
  return (
    <p class="receipt" data-testid={`receipt-${cfgKey}`}>
      <code>
        &gt; C {cfgKey} {sent}
      </code>
      {got === undefined ? (
        <span class="receipt-wait">waiting for the hub</span>
      ) : (
        <code
          key={at}
          class={`${clamped ? 'receipt-clamped' : ''}${fresh ? ' receipt-fresh' : ''}`.trim()}
        >
          &lt; K {cfgKey}={got}
          {clamped && <span class="sr-only"> (the hub applied a different value)</span>}
        </code>
      )}
      {got !== undefined && at !== undefined && (
        <time class="receipt-at num" data-testid={`receipt-at-${cfgKey}`}>
          {clock(at)}
        </time>
      )}
    </p>
  );
}

function Switch(props: {
  label: string;
  /** Grey words after the label: when it applies, or why it does nothing here. */
  note?: string;
  on: boolean;
  onChange: (v: boolean) => void;
  testid: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      class="set-row set-switch"
      aria-checked={props.on}
      onClick={() => props.onChange(!props.on)}
      data-testid={props.testid}
    >
      <span class="set-label">
        {props.label}
        {props.note && <small class="set-note">{props.note}</small>}
      </span>
      <span class="switch" aria-hidden="true">
        <span />
      </span>
    </button>
  );
}

function Slider(props: {
  label: string;
  value: number;
  range: readonly [number, number];
  step: number;
  show: (v: number) => string;
  unit?: string;
  onChange: (v: number) => void;
  testid: string;
}) {
  const id = `${props.testid}-in`;
  return (
    <div class="set-slider">
      <label class="set-label" for={id}>
        {props.label}
      </label>
      <span class="v num">
        {props.show(props.value)}
        {props.unit && <small>{props.unit}</small>}
      </span>
      <input
        id={id}
        type="range"
        min={props.range[0]}
        max={props.range[1]}
        step={props.step}
        value={props.value}
        aria-valuetext={`${props.show(props.value)}${props.unit ? `${NB}${props.unit}` : ''}`}
        onInput={(e) => props.onChange(Number((e.currentTarget as HTMLInputElement).value))}
        data-testid={props.testid}
      />
    </div>
  );
}

const CW = 200;
const CH = 100;

/** Stick response: forward speed against thumb travel, redrawn live from the joystick maths. */
function Curve({ expo, deadzone }: { expo: number; deadzone: number }) {
  const opts = { expo, deadzone };
  const pts: string[] = [];
  for (let i = 0; i <= 50; i++) {
    const m = i / 50;
    pts.push(`${(m * CW).toFixed(1)},${(CH - stickCurve(m, opts) * CH).toFixed(1)}`);
  }
  const half = stickToDrive(0, -0.5, opts).s;
  return (
    <figure class="curve" aria-label={`Stick response: half travel gives ${half}${NB}% speed`}>
      <svg viewBox={`0 0 ${CW} ${CH}`} preserveAspectRatio="none" aria-hidden="true">
        <rect class="curve-dead" x="0" y="0" width={deadzone * CW} height={CH} />
        <line class="curve-ref" x1="0" y1={CH} x2={CW} y2="0" />
        <line class="curve-half" x1={CW / 2} y1={CH} x2={CW / 2} y2={CH - (half / 100) * CH} />
        <polyline class="curve-line" points={pts.join(' ')} />
      </svg>
      <figcaption>
        <span>centre</span>
        <span class="curve-note">
          Half travel gives{' '}
          <b class="num">
            {half}
            {NB}%
          </b>{' '}
          speed
        </span>
        <span>rim</span>
      </figcaption>
    </figure>
  );
}

function DemoRow() {
  const demo = ctl.kind.value === 'demo' && store.link.value !== 'idle';
  const bleUp = ctl.kind.value === 'ble' && store.link.value !== 'idle';
  return (
    <div class="set-row set-action">
      <span class="set-label">
        Demo mode
        <small>
          {demo
            ? 'Running: a simulated MULE'
            : bleUp
              ? 'Disconnects MULE first'
              : 'A simulated MULE, no robot needed'}
        </small>
      </span>
      <button
        type="button"
        class="btn btn-quiet set-btn"
        onClick={() => void (demo ? ctl.disconnect() : ctl.startDemo())}
        data-testid="set-demo"
      >
        {demo ? 'Leave Demo' : 'Try Demo'}
      </button>
    </div>
  );
}

function ResetRow() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), RESET_ARM_MS);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <div class="set-row set-action">
      <span class="set-label">
        Reset to defaults
        <small>{armed ? 'Tap again to reset every setting' : DEFAULTS_HINT}</small>
      </span>
      <button
        type="button"
        class={`btn set-btn ${armed ? 'btn-primary' : 'btn-quiet'}`}
        onClick={() => {
          if (!armed) return setArmed(true);
          setArmed(false);
          ctl.resetSettings();
        }}
        data-testid="set-reset"
      >
        {armed ? 'Reset now' : 'Reset'}
      </button>
    </div>
  );
}

function About() {
  const id = store.identity.value;
  return (
    <dl class="about" data-testid="about">
      <div>
        <dt>Brickpilot</dt>
        <dd class="num">{__APP_VERSION__}</dd>
      </div>
      <div>
        <dt>Protocol</dt>
        <dd class="num">SP1, proto {APP_MAX_PROTO} and older</dd>
      </div>
      <div>
        <dt>Hub</dt>
        <dd class="num">
          {id ? (
            `${id.build} ${id.ver}, proto ${id.proto ?? 'unknown'}`
          ) : (
            <span class="muted">not connected</span>
          )}
        </dd>
      </div>
      <div>
        <dt>Firmware</dt>
        <dd class="num">{id?.fw || <span class="muted">not connected</span>}</dd>
      </div>
    </dl>
  );
}
