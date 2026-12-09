import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTO,
  edgeTarget,
  missingCap,
  reasonText,
  resultText,
  settingParts,
  settingText,
  settingValue,
  stepText,
  stepValue,
} from '../src/core/app/auto';
import { Controller } from '../src/core/app/controller';
import { createStore } from '../src/core/state/store';
import { FakeTransport } from './fakeTransport';

const ID = 'I name=MULE build=mule proto=1 fw=3.6.1 ver=0.1.0 ports=AB.C.D.E.F\n';
function by(name: string) {
  const b = AUTO.find((x) => x.name === name);
  if (!b) throw new Error(name);
  return b;
}
function set(name: string, key: string) {
  const s = by(name).settings.find((x) => x.key === key);
  if (!s) throw new Error(key);
  return s;
}

describe('auto catalogue and wording (04-APP §5.4)', () => {
  it('Fetch leads, every 04 §5.4 behaviour is offered once', () => {
    expect(AUTO.map((b) => b.name)).toEqual([
      'FETCH',
      'PICK',
      'DROP',
      'LINE',
      'SCAN',
      'HOME',
      'CAL',
    ]);
  });

  it('settings follow the protocol ranges (02 §5)', () => {
    expect(set('PICK', 'grab')).toMatchObject({ def: 70, range: [45, 200] });
    expect(set('PICK', 'carry')).toMatchObject({ def: 35, range: [0, 100] });
    expect(set('LINE', 'ltgt')).toMatchObject({ def: 50, range: [5, 95] });
    expect(set('LINE', 'lkd')).toMatchObject({ def: 100, range: [0, 2000] });
  });

  it('edge target is the midpoint, clamped like the hub', () => {
    expect(edgeTarget(8, 92)).toBe(50);
    expect(edgeTarget(7, 90)).toBe(49); // 48.5 rounds up
    expect(edgeTarget(0, 4)).toBe(5);
    expect(edgeTarget(100, 100)).toBe(95);
  });

  it('steps snap to the grid and clamp', () => {
    const grab = set('PICK', 'grab');
    expect(stepValue(grab, 70, 1)).toBe(75);
    expect(stepValue(grab, 72, 1)).toBe(75);
    expect(stepValue(grab, 72, -1)).toBe(70);
    expect(stepValue(grab, 45, -1)).toBe(45);
    expect(stepValue(grab, 200, 1)).toBe(200);
  });

  it('a saved value wins over the hub, the hub over the default', () => {
    const s = set('PICK', 'grab');
    expect(settingValue(s, {}, {})).toBe(70);
    expect(settingValue(s, { grab: 80 }, {})).toBe(80);
    expect(settingValue(s, { grab: 80 }, { grab: 90 })).toBe(90);
  });

  it('folded line words', () => {
    expect(settingText(set('PICK', 'grab'), 70)).toBe('grabs at 70 mm');
    expect(settingText(set('LINE', 'ledge'), 'R')).toBe('right edge');
    expect(settingText(set('LINE', 'lcol'), 'NONE')).toBe('stops on never');
    expect(settingText(set('LINE', 'lspd'), 120)).toBe('120 mm/s');
    expect(settingParts(set('PICK', 'grab'), 70)).toEqual({
      label: 'grabs at',
      value: '70',
      unit: 'mm',
      labelAfter: false,
    });
    expect(settingParts(set('LINE', 'ledge'), 'L')).toEqual({
      label: 'edge',
      value: 'left',
      unit: '',
      labelAfter: true,
    });
  });

  it('results, reasons and steps in words', () => {
    const base = { kv: {}, at: 0, ms: 41_000 };
    expect(resultText({ ...base, name: 'FETCH', ok: true })).toBe('done in 0:41');
    expect(resultText({ ...base, name: 'FETCH', ok: true, ms: null })).toBe('done');
    expect(resultText({ ...base, name: 'SCAN', ok: true, kv: { min_h: '34', min_d: '412' } })).toBe(
      'nearest 412 mm at 34°',
    );
    expect(resultText({ ...base, name: 'SCAN', ok: true, kv: { min_h: '0', min_d: '-1' } })).toBe(
      'nothing in range',
    );
    expect(resultText({ ...base, name: 'LINE', ok: true, kv: { reason: 'color' } })).toBe(
      'reached the stop colour',
    );
    expect(resultText({ ...base, name: 'LINE', ok: false, reason: 'lost' })).toBe('lost the line');
    expect(reasonText('unsupported')).toBe('not in this hub program yet');
    expect(reasonText('missing_claw')).toBe('needs a claw');
    expect(reasonText('missing_dist')).toBe('needs a distance sensor');
    expect(reasonText('weird_thing')).toBe('weird thing');
    expect(stepText('APPROACH')).toBe('approaching');
    expect(stepText('NEW_STEP')).toBe('new step');
    expect(stepText(null)).toBe('starting');
  });

  it('a missing device is named only once the hub has said its caps', () => {
    expect(missingCap(by('PICK'), null)).toBeNull();
    expect(missingCap(by('PICK'), ['drive', 'lift', 'dist', 'color'])).toBe('claw');
    expect(missingCap(by('CAL'), ['drive'])).toBeNull();
  });
});

describe('store: behaviour results and toasts', () => {
  it('keeps the last result per behaviour with its run time', () => {
    const clock = { t: 1000 };
    const store = createStore({
      storage: { getItem: () => null, setItem: () => {} },
      now: () => clock.t,
    });
    const ev = (raw: string) => {
      const [code, ...rest] = raw.split(' ');
      const kv = Object.fromEntries(rest.map((p) => p.split('=') as [string, string]));
      store.apply({ kind: 'event', code: code ?? '', kv, raw: 'E ' + raw });
    };
    ev('AUTO_START name=SCAN');
    clock.t = 9000;
    ev('AUTO_DONE name=SCAN min_h=34 min_d=412');
    ev('AUTO_FAIL name=PICK reason=nothing');
    const r = store.behaviour.value.results;
    expect(r.SCAN).toMatchObject({ ok: true, ms: 8000, kv: { min_d: '412' } });
    expect(r.PICK).toMatchObject({ ok: false, reason: 'nothing', ms: null });
    expect(store.behaviour.value.name).toBeNull();
  });

  it('toasts cap at three, newest last, and dismiss by id', () => {
    const store = createStore({ storage: { getItem: () => null, setItem: () => {} } });
    const ids = ['a', 'b', 'c', 'd'].map((t) => store.toast(t));
    expect(store.toasts.value.map((t) => t.text)).toEqual(['b', 'c', 'd']);
    store.dismissToast(ids[2] ?? -1);
    expect(store.toasts.value.map((t) => t.text)).toEqual(['b', 'd']);
  });
});

describe('Controller: Auto', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function flush() {
    for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(5);
  }

  async function setup(saved: Record<string, string> = {}) {
    const demo = new FakeTransport();
    const mem = { ...saved };
    const store = createStore({
      storage: { getItem: (k) => mem[k] ?? null, setItem: (k, v) => (mem[k] = v) },
    });
    const ctl = new Controller({
      store,
      makeBle: () => new FakeTransport(),
      makeDemo: () => ({ transport: demo, stop: () => {} }),
      vibrate: () => {},
    });
    return { ctl, demo, store, mem };
  }

  async function ready(s: Awaited<ReturnType<typeof setup>>) {
    await s.ctl.startDemo();
    await flush();
    s.demo.hub(ID);
    await flush();
    expect(s.store.link.value).toBe('ready');
  }

  it('Start is refused until ready, then sends A NAME [args]', async () => {
    const s = await setup();
    expect(s.ctl.auto('FETCH')).toBe(false);
    await ready(s);
    expect(s.ctl.auto('LINE', ['R'])).toBe(true);
    await flush();
    expect(s.demo.lines()).toContain('A LINE R');
  });

  it('one run at a time: a second Start waits, Abort sends A STOP', async () => {
    const s = await setup();
    await ready(s);
    s.demo.hub('E AUTO_START name=SCAN\n');
    await flush();
    expect(s.ctl.canStartAuto()).toBe(false);
    expect(s.ctl.auto('HOME')).toBe(false);
    expect(s.ctl.abortAuto()).toBe(true);
    await flush();
    expect(s.demo.lines()).toContain('A STOP');
    expect(s.demo.lines()).not.toContain('A HOME');
  });

  it('a result becomes a toast (E-02)', async () => {
    const s = await setup();
    await ready(s);
    s.demo.hub('E AUTO_START name=FETCH\n');
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    s.demo.hub('E AUTO_DONE name=FETCH\n');
    await flush();
    expect(s.store.toasts.value.at(-1)).toMatchObject({ tone: 'ok' });
    expect(s.store.toasts.value.at(-1)?.text).toMatch(/^Fetch: done in 0:0\d$/);
    s.demo.hub('E AUTO_FAIL name=PICK reason=unsupported\n');
    await flush();
    expect(s.store.toasts.value.at(-1)).toMatchObject({
      text: 'Seek & Grab: not in this hub program yet',
      tone: 'warn',
    });
  });

  it('the stick taking over says why the run stopped', async () => {
    const s = await setup();
    await ready(s);
    s.demo.hub('E AUTO_START name=FETCH\n');
    await flush();
    s.ctl.stickPressed();
    expect(s.ctl.drive(0, 0)).toBe(true); // a centred stick does not take over
    expect(s.ctl.drive(40, 0)).toBe(true);
    s.demo.hub('E AUTO_FAIL name=FETCH reason=aborted\n');
    await flush();
    expect(s.store.toasts.value.at(-1)?.text).toBe(
      'Fetch aborted: you took the stick. Driving by hand always wins.',
    );
    // An Abort tap is not the stick's doing.
    s.demo.hub('E AUTO_START name=SCAN\n');
    await flush();
    s.ctl.abortAuto();
    s.demo.hub('E AUTO_FAIL name=SCAN reason=aborted\n');
    await flush();
    expect(s.store.toasts.value.at(-1)?.text).toBe('Scan 360: aborted');
  });

  it('a config change is saved for replay and sent now when ready', async () => {
    const s = await setup();
    expect(s.ctl.setConfig('grab', 90)).toBe(false); // offline: saved only
    expect(s.store.settings.value.config.grab).toBe(90);
    await ready(s);
    const replay = s.demo.lines();
    expect(replay).toContain('C grab 90'); // replayed after I
    expect(s.ctl.setConfig('lcol', 'RED')).toBe(true);
    await flush();
    expect(s.demo.lines()).toContain('C lcol RED');
    expect(JSON.parse(Object.values(s.mem)[0] ?? '{}').config).toMatchObject({
      grab: 90,
      lcol: 'RED',
    });
  });

  it('a lost link ends the run the app can no longer see', async () => {
    const s = await setup();
    await ready(s);
    s.demo.hub('E AUTO_START name=LINE\n');
    await flush();
    expect(s.store.behaviour.value.name).toBe('LINE');
    await s.ctl.disconnect();
    expect(s.store.behaviour.value.name).toBeNull();
  });
});
