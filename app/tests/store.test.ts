import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../src/core/link/session';
import { parse } from '../src/core/protocol/codec';
import {
  createStore,
  DEFAULT_SETTINGS,
  MAX_CONSOLE,
  MAX_EVENTS,
  Ring,
  SETTINGS_KEY,
  type StorageLike,
} from '../src/core/state/store';
import { FakeTransport } from './fakeTransport';

class MemStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const feed = (store: ReturnType<typeof createStore>, ...lines: string[]) =>
  lines.forEach((l) => store.apply(parse(l)));

describe('Ring', () => {
  it('keeps the newest values, oldest first', () => {
    const r = new Ring(3);
    [1, 2, 3, 4, 5].forEach((v) => r.push(v));
    expect(r.values()).toEqual([3, 4, 5]);
    expect(r.length).toBe(3);
  });
});

describe('store', () => {
  it('stamps each config key with the time its K reply landed', () => {
    let t = 1000;
    const s = createStore({ storage: new MemStorage(), now: () => t });
    feed(s, 'K hz=10 vmax=60');
    t = 2500;
    feed(s, 'K vmax=100');
    expect(s.configAt.value).toEqual({ hz: 1000, vmax: 2500 });
  });

  it('identity, config merge and latest telemetry', () => {
    const s = createStore({ storage: new MemStorage() });
    feed(
      s,
      'I proto=1 build=MULE',
      'K hz=0 vmax=60 ledge=L',
      'K hz=10',
      'T t=1 d=400',
      'T t=2 d=-1',
    );
    expect(s.identity.value?.build).toBe('MULE');
    expect(s.config.value).toEqual({ hz: 10, vmax: 60, ledge: 'L' });
    expect(s.telemetry.value?.t).toBe(2);
  });

  it('histories: 10 s at the telemetry rate, NaN for no reading', () => {
    const s = createStore({ storage: new MemStorage() });
    feed(s, 'K hz=2');
    expect(s.histories.d.capacity).toBe(20);
    for (let i = 0; i < 25; i++) feed(s, `T t=${i} d=${i === 24 ? -1 : i} bat=8000`);
    expect(s.histories.d.length).toBe(20);
    expect(s.histories.d.values().slice(-2)).toEqual([23, NaN]);
    expect(s.histories.bat.values().at(-1)).toBe(8000);
    expect(s.histories.v.values().at(-1)).toBeNaN();
    feed(s, 'T t=25 p=12 q=-7');
    expect(s.histories.p.values().at(-1)).toBe(12);
    expect(s.histories.q.values().at(-1)).toBe(-7);
    expect(s.historyTick.value).toBe(26);
  });

  it('events capped at 200, console at 500 with direction', () => {
    const s = createStore({ storage: new MemStorage(), now: () => 42 });
    for (let i = 0; i < MAX_EVENTS + 5; i++) feed(s, `E OBSTACLE d=${i}`);
    expect(s.events.value).toHaveLength(MAX_EVENTS);
    expect(s.events.value[0]?.kv.d).toBe('5');
    for (let i = 0; i < MAX_CONSOLE; i++) s.out(`C hz ${i}\n`);
    expect(s.consoleLines.value).toHaveLength(MAX_CONSOLE);
    expect(s.consoleLines.value.at(-1)).toEqual({
      at: 42,
      dir: 'out',
      text: `C hz ${MAX_CONSOLE - 1}`,
    });
    feed(s, '# hi');
    expect(s.consoleLines.value.at(-1)).toEqual({ at: 42, dir: 'in', text: '# hi' });
  });

  it('console: telemetry has its own ring, so it never pushes events out', () => {
    const s = createStore({ storage: new MemStorage(), now: () => 7 });
    feed(s, 'E READY');
    for (let i = 0; i < MAX_CONSOLE + 20; i++) feed(s, `T d=${i}`);
    expect(s.consoleLines.value.map((l) => l.text)).toEqual(['E READY']);
    expect(s.telemetryLines.value).toHaveLength(MAX_CONSOLE);
    expect(s.telemetryLines.value.at(-1)?.text).toBe(`T d=${MAX_CONSOLE + 19}`);
  });

  it('console: consecutive H / D sends fold into one counted row; others do not', () => {
    let t = 0;
    const s = createStore({ storage: new MemStorage(), now: () => ++t });
    s.out('H\n');
    s.out('H\n');
    s.out('D 30 0\n');
    s.out('D 40 5\n');
    s.out('D 0 0\n');
    s.out('C hz 2\n');
    s.out('C hz 2\n');
    expect(s.consoleLines.value).toEqual([
      { at: 2, dir: 'out', text: 'H', n: 2 },
      { at: 5, dir: 'out', text: 'D 0 0', n: 3 },
      { at: 6, dir: 'out', text: 'C hz 2' },
      { at: 7, dir: 'out', text: 'C hz 2' },
    ]);
  });

  it('console: a rejected line stays, with its reason, and never folds', () => {
    const s = createStore({ storage: new MemStorage(), now: () => 1 });
    s.out('D 10 0\n');
    s.reject('D 30 0', 'link not ready');
    s.out('D 20 0\n');
    expect(s.consoleLines.value.map((l) => [l.text, l.void, l.n])).toEqual([
      ['D 10 0', undefined, undefined],
      ['D 30 0', 'link not ready', undefined],
      ['D 20 0', undefined, undefined],
    ]);
  });

  it('behaviour: start, step from T, done / fail result', () => {
    let t = 100;
    const s = createStore({ storage: new MemStorage(), now: () => t });
    feed(s, 'E AUTO_START name=PICK', 'T m=AUTO a=PICK st=APPROACH');
    expect(s.behaviour.value).toMatchObject({ name: 'PICK', step: 'APPROACH', startedAt: 100 });
    t = 200;
    feed(s, 'E AUTO_FAIL name=PICK reason=empty');
    expect(s.behaviour.value).toEqual({
      name: null,
      step: null,
      startedAt: null,
      lastResult: {
        name: 'PICK',
        ok: false,
        reason: 'empty',
        kv: { name: 'PICK', reason: 'empty' },
      },
      results: {
        PICK: {
          name: 'PICK',
          ok: false,
          reason: 'empty',
          kv: { name: 'PICK', reason: 'empty' },
          at: 200,
          ms: 100,
        },
      },
    });
    feed(s, 'E AUTO_START name=SCAN', 'E AUTO_DONE name=SCAN min_h=10 min_d=300');
    expect(s.behaviour.value.lastResult).toMatchObject({
      name: 'SCAN',
      ok: true,
      kv: { min_d: '300' },
    });
  });

  it('estop: local mark, hub event, tilt, cleared when the mode leaves ESTOP', () => {
    const s = createStore({ storage: new MemStorage() });
    s.markEstop();
    expect(s.estop.value).toEqual({ on: true, src: 'app' });
    feed(s, 'T m=ESTOP');
    expect(s.estop.value.on).toBe(true);
    feed(s, 'T m=MAN');
    expect(s.estop.value).toEqual({ on: false });
    feed(s, 'E ESTOP src=button');
    expect(s.estop.value).toEqual({ on: true, src: 'button' });
    feed(s, 'T m=MAN', 'E TILT p=40 q=0');
    expect(s.estop.value).toEqual({ on: true, src: 'tilt' });
  });

  it('settings persist, load, and survive bad or missing storage', () => {
    const mem = new MemStorage();
    const a = createStore({ storage: mem });
    expect(a.settings.value).toEqual(DEFAULT_SETTINGS);
    a.updateSettings({ hz: 20, config: { guard: 0 } });
    expect(JSON.parse(mem.getItem(SETTINGS_KEY) ?? '')).toMatchObject({ hz: 20 });
    expect(createStore({ storage: mem }).settings.value).toMatchObject({
      hz: 20,
      config: { guard: 0 },
    });

    mem.setItem(SETTINGS_KEY, '{not json');
    expect(createStore({ storage: mem }).settings.value.hz).toBe(10);
    mem.setItem(SETTINGS_KEY, '{"hz":"fast","slot":1}');
    expect(createStore({ storage: mem }).settings.value).toMatchObject({ hz: 10, slot: 1 });

    const broken: StorageLike = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const b = createStore({ storage: broken });
    b.updateSettings({ hz: 5 });
    expect(b.settings.value.hz).toBe(5);
  });

  it('updateSettings sanitizes; resetSettings restores and persists the defaults', () => {
    const mem = new MemStorage();
    const a = createStore({ storage: mem });
    a.updateSettings({ hz: 400, speed: 'turbo', expo: 0.6 });
    expect(a.settings.value).toMatchObject({ hz: 20, speed: 'turbo', expo: 0.6 });
    a.resetSettings();
    expect(a.settings.value).toEqual(DEFAULT_SETTINGS);
    expect(JSON.parse(mem.getItem(SETTINGS_KEY) ?? '')).toEqual(DEFAULT_SETTINGS);
  });

  describe('attach(session)', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('mirrors link state, status, lines and sends', async () => {
      const store = createStore({ storage: new MemStorage() });
      const t = new FakeTransport();
      const session = new Session(t, { settings: () => store.settings.value });
      store.attach(session);
      expect(store.link.value).toBe('idle');
      await session.connect();
      await vi.advanceTimersByTimeAsync(1);
      expect(store.link.value).toBe('handshaking');
      expect(store.hubStatus.value).not.toBe(0);
      t.hub('I proto=1 build=MULE\n');
      await vi.advanceTimersByTimeAsync(5);
      expect(store.link.value).toBe('ready');
      expect(store.identity.value?.build).toBe('MULE');
      expect(store.consoleLines.value.map((l) => `${l.dir} ${l.text}`)).toEqual([
        'out ?',
        'in I proto=1 build=MULE',
        'out C hz 10',
      ]);
      t.failConnects = Infinity;
      t.drop();
      expect(store.link.value).toBe('lost');
      expect(store.reconnect.value).toEqual({ n: 1, of: 5 });
    });
  });
});

describe('store → map (T6.3)', () => {
  it('feeds T, R and E lines into the map and ticks mapTick', () => {
    const store = createStore({ storage: new MemStorage() });
    const t0 = store.mapTick.value;
    feed(
      store,
      'T t=1 m=MAN a=- x=0 y=0 h=0 d=400',
      'E AUTO_START name=SCAN',
      'R h=0 d=420',
      'R h=2 d=-1',
      'E AUTO_DONE name=SCAN min_h=0 min_d=420',
    );
    expect(store.mapTick.value).toBeGreaterThan(t0);
    expect(store.map.hits).toBe(1);
    expect(store.map.scans).toHaveLength(1);
    expect(store.map.scans[0]?.rays).toEqual([0, 420, 2, -1]);
    expect(store.map.scans[0]?.nearest).toEqual({ h: 0, d: 420 });
    feed(store, 'E ZEROED');
    expect(store.map.scans).toHaveLength(0);
  });

  it('the sensor offset setting reaches the map', () => {
    const store = createStore({ storage: new MemStorage() });
    expect(store.map.sensorOffsetMm).toBe(186);
    store.updateSettings({ sensorOffsetMm: 120 });
    expect(store.map.sensorOffsetMm).toBe(120);
  });

  it('a toast can carry one action', () => {
    const store = createStore({ storage: new MemStorage() });
    const run = vi.fn();
    store.toast('Map cleared', 'info', { label: 'Undo', run });
    expect(store.toasts.value[0]?.action?.label).toBe('Undo');
  });
});
