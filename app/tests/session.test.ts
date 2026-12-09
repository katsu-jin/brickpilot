import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATUS } from '../src/core/ble/pybricks';
import {
  DEFAULT_SESSION_SETTINGS,
  Session,
  type SessionSettings,
  type SessionState,
} from '../src/core/link/session';
import { FakeTransport } from './fakeTransport';

const ID = 'I proto=1 build=MULE ver=0.1.0 fw=v4.1.1 name=MULE caps=drive\n';

function setup(settings: Partial<SessionSettings> = {}) {
  const t = new FakeTransport();
  const s = new Session(t, { settings: () => ({ ...DEFAULT_SESSION_SETTINGS, ...settings }) });
  const states: SessionState[] = [];
  s.onState((x) => states.push(x));
  return { t, s, states };
}

describe('session', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('running program: ? → I → C hz + saved config → ready', async () => {
    const { t, s, states } = setup({ hz: 15, config: { guard: 0, lcol: 'RED', hz: 5 } });
    await s.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.lines()).toEqual(['?']);
    expect(s.state).toBe('handshaking');
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    expect(t.lines()).toEqual(['?', 'C hz 15', 'C guard 0', 'C lcol RED']);
    expect(s.state).toBe('ready');
    expect(s.ready).toBe(true);
    expect(s.identity?.build).toBe('MULE');
    expect(states).toEqual(['connecting', 'handshaking', 'ready']);
    expect(t.starts).toEqual([]);
  });

  it('auto-start: program not running → startProgram(slot 0) → handshake', async () => {
    const { t, s, states } = setup();
    t.statusOnConnect = 0;
    await s.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.starts).toEqual([0]);
    expect(states).toEqual(['connecting', 'starting', 'handshaking']);
    expect(t.lines()).toEqual(['?']);
  });

  it('auto-start falls back to startProgram() with no slot (old firmware)', async () => {
    const { t, s } = setup({ slot: 2 });
    t.statusOnConnect = 0;
    t.rejectSlotStart = true;
    await s.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.starts).toEqual([2, undefined]);
    expect(s.state).toBe('handshaking');
  });

  it('auto-start off, or a start that fails → not_running', async () => {
    const a = setup({ autoStart: false });
    a.t.statusOnConnect = 0;
    await a.s.connect();
    expect(a.s.state).toBe('not_running');
    expect(a.t.starts).toEqual([]);

    const b = setup();
    b.t.statusOnConnect = 0;
    b.t.rejectAllStarts = true;
    await b.s.connect();
    await vi.advanceTimersByTimeAsync(1);
    expect(b.s.state).toBe('not_running');
    expect(b.s.lastError?.message).toBe('invalid');
  });

  it('a start that never shows the program running times out to not_running', async () => {
    const { t, s } = setup();
    t.statusOnConnect = 0;
    t.runOnStart = false;
    await s.connect();
    await vi.advanceTimersByTimeAsync(2999);
    expect(s.state).toBe('starting');
    await vi.advanceTimersByTimeAsync(2);
    expect(s.state).toBe('not_running');
  });

  it('no I within 3 s → no_reply; a late I still completes', async () => {
    const { t, s } = setup();
    await s.connect();
    await vi.advanceTimersByTimeAsync(3001);
    expect(s.state).toBe('no_reply');
    t.hub(ID);
    expect(s.state).toBe('ready');
  });

  it('proto above APP_MAX_PROTO (or missing) → incompatible, no config sent', async () => {
    for (const line of ['I proto=2 build=MULE\n', 'I build=MULE\n']) {
      const { t, s } = setup();
      await s.connect();
      t.hub(line);
      await vi.advanceTimersByTimeAsync(5);
      expect(s.state).toBe('incompatible');
      expect(t.lines()).toEqual(['?']);
    }
  });

  it('E READY sends ? again and replays config', async () => {
    const { t, s } = setup();
    await s.connect();
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    t.hub('E READY build=MULE ver=0.1.0\n');
    expect(s.state).toBe('handshaking');
    await vi.advanceTimersByTimeAsync(5);
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    expect(t.lines()).toEqual(['?', 'C hz 10', '?', 'C hz 10']);
    expect(s.state).toBe('ready');
  });

  it('program stops (centre button) → not_running, sending stops, no restart', async () => {
    const { t, s } = setup();
    await s.connect();
    t.hub(ID);
    t.status_(0);
    expect(s.state).toBe('not_running');
    expect(s.queue.isRunning).toBe(false);
    expect(t.starts).toEqual([]);
    // Started again from the hub: handshake again.
    t.status_(STATUS.PROGRAM_RUNNING);
    expect(s.state).toBe('handshaking');
  });

  it('lost → clears the drive, retries at 1, 2, 4, 8, 8 s, then gives up', async () => {
    const { t, s, states } = setup();
    await s.connect();
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    s.queue.send({ c: 'L', p: 1 });
    s.queue.drive(50, 0);
    t.failConnects = Infinity;
    const before = t.connects;
    t.drop();
    expect(s.state).toBe('lost');
    expect(s.ready).toBe(false);
    expect(s.queue.isRunning).toBe(false);
    const at: number[] = [];
    let last = t.connects;
    for (let ms = 0; ms <= 24000; ms += 100) {
      await vi.advanceTimersByTimeAsync(100);
      if (t.connects !== last) {
        at.push(ms + 100);
        last = t.connects;
      }
    }
    expect(t.connects - before).toBe(5);
    expect(at).toEqual([1000, 3000, 7000, 15000, 23000]);
    expect(s.state).toBe('gave_up');
    expect(states.filter((x) => x === 'lost')).toHaveLength(5);
    expect(t.lines()).not.toContain('D 50 0');
  });

  it('reconnect succeeds on attempt 2 → handshake again (with auto-start)', async () => {
    const { t, s } = setup();
    await s.connect();
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    t.failConnects = 1;
    t.statusOnConnect = 0; // the hub's program exited (rejoin) while we were away
    t.drop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.state).toBe('lost');
    expect(s.attempt).toBe(2);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.starts).toEqual([0]);
    expect(s.state).toBe('handshaking');
    t.hub(ID);
    await vi.advanceTimersByTimeAsync(5);
    expect(s.state).toBe('ready');
    expect(s.attempt).toBe(0);
  });

  it('Reconnect after gave_up: one manual try, no new retry cycle on failure', async () => {
    const { t, s } = setup({ hz: 10 });
    await s.connect();
    t.failConnects = Infinity;
    t.drop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(s.state).toBe('gave_up');
    const n = t.connects;
    await s.connect();
    expect(t.connects).toBe(n + 1);
    expect(s.state).toBe('gave_up');
    await vi.advanceTimersByTimeAsync(30000);
    expect(t.connects).toBe(n + 1);
    t.failConnects = 0;
    await s.connect();
    expect(s.state).toBe('handshaking');
  });

  it('disconnect() → idle and stops retrying', async () => {
    const { t, s } = setup();
    await s.connect();
    t.failConnects = Infinity;
    t.drop();
    await s.disconnect();
    expect(s.state).toBe('idle');
    const n = t.connects;
    await vi.advanceTimersByTimeAsync(30000);
    expect(t.connects).toBe(n);
  });

  it('forwards parsed lines and sent lines', async () => {
    const { t, s } = setup();
    const got: string[] = [];
    const sent: string[] = [];
    s.onLine((l) => got.push(l.kind));
    s.onSent((l) => sent.push(l));
    await s.connect();
    t.hub('# hi\nT t=1\n');
    await vi.advanceTimersByTimeAsync(1);
    expect(got).toEqual(['log', 'telemetry']);
    expect(sent).toEqual(['?\n']);
  });
});
