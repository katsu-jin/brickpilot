import { STATUS } from '../core/ble/pybricks';
import type { SessionState } from '../core/link/session';
import { batteryLevel, batteryPercent } from '../core/state/battery';
import { ctl, sheetOpen, store, tab, toggleSettings } from './runtime';
import { EStopButton } from './EStop';
import { IconBattery, IconPlay, IconSettings, IconSquare } from './icons';

const LABEL: Record<SessionState, string> = {
  idle: 'Not connected',
  connecting: 'Connecting',
  not_running: 'Program stopped',
  starting: 'Starting',
  handshaking: 'Handshake',
  no_reply: 'No reply',
  ready: 'Ready',
  incompatible: 'Update needed',
  lost: 'Link lost',
  gave_up: 'Link lost',
  error: 'Not connected',
};

function tone(s: SessionState): string {
  if (s === 'ready') return 'ok';
  if (s === 'lost' || s === 'gave_up' || s === 'incompatible' || s === 'no_reply') return 'bad';
  if (s === 'idle' || s === 'error') return 'off';
  return 'busy';
}

export function TopBar() {
  const link = store.link.value;
  const name = store.identity.value?.name;
  const demo = ctl.kind.value === 'demo';
  const r = store.reconnect.value;
  const label = link === 'lost' ? `Link lost (${r.n}/${r.of})` : LABEL[link];
  return (
    <header class="topbar">
      <button
        type="button"
        class={`pill pill-${tone(link)}`}
        // WCAG 2.5.3: the name starts with the words shown ("MULE Ready in Demo").
        aria-label={`${name ?? 'MULE'} ${label}${demo ? ' in Demo' : ''}: connection. Open connection panel`}
        onClick={() => (sheetOpen.value = true)}
        data-testid="link-pill"
      >
        <span class="dot" aria-hidden="true" />
        <span class="pill-text">
          <span class="pill-name">{name ?? 'MULE'}</span>{' '}
          <span class="pill-state">
            {label}
            {demo && <span class="pill-demo"> in Demo</span>}
          </span>
        </span>
      </button>
      <div class="topbar-end">
        <Battery />
        <ProgramButton />
        <button
          type="button"
          class="icon-btn gear"
          aria-label="Settings"
          aria-pressed={tab.value === 'settings'}
          onClick={toggleSettings}
          data-testid="settings-gear"
        >
          <IconSettings size={22} />
        </button>
        <EStopButton />
      </div>
    </header>
  );
}

function Battery() {
  const t = store.telemetry.value;
  const pct = batteryPercent(t?.bat);
  if (pct === null) return null;
  const level = batteryLevel(store.hubStatus.value, t?.f);
  return (
    <div class={`battery battery-${level}`} title={`${t?.bat} mV`}>
      <IconBattery pct={pct} />
      <span class="num">{pct}%</span>
      <span class="sr-only">battery{level !== 'ok' ? `, ${level}` : ''}</span>
    </div>
  );
}

/** ▶/■ for the hub program. BLE only: the simulator's program always runs. */
function ProgramButton() {
  const link = store.link.value;
  if (ctl.kind.value !== 'ble') return null;
  if (!['ready', 'not_running', 'handshaking', 'no_reply', 'incompatible'].includes(link))
    return null;
  const running = (store.hubStatus.value & STATUS.PROGRAM_RUNNING) !== 0;
  return (
    <button
      type="button"
      class="icon-btn"
      aria-label={running ? 'Stop hub program' : 'Start hub program'}
      onClick={() => void (running ? ctl.stopProgram() : ctl.startProgram())}
    >
      {running ? <IconSquare /> : <IconPlay />}
    </button>
  );
}
