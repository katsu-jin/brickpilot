import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Controller } from '../src/core/app/controller';
import { createStore } from '../src/core/state/store';
import { FakeTransport } from './fakeTransport';

const ID = 'I name=MULE build=mule proto=1 fw=3.6.1 ver=0.1.0 ports=AB.C.D.E.F\n';

function setup(clock = { t: 0 }) {
  const ble = new FakeTransport();
  const demo = new FakeTransport();
  const stops: number[] = [];
  const buzz: (number | number[])[] = [];
  const store = createStore({ storage: { getItem: () => null, setItem: () => {} } });
  const ctl = new Controller({
    store,
    makeBle: () => ble,
    makeDemo: () => ({ transport: demo, stop: () => stops.push(1) }),
    vibrate: (ms) => buzz.push(ms),
    now: () => clock.t,
  });
  return { ctl, ble, demo, stops, buzz, store };
}

async function flush() {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(5);
}

describe('Controller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('Demo reaches ready after the hub answers, and drives', async () => {
    const { ctl, demo, store } = setup();
    await ctl.startDemo();
    await flush();
    expect(store.link.value).toBe('handshaking');
    expect(ctl.drive(50, 0)).toBe(false); // not ready yet
    demo.hub(ID);
    await flush();
    expect(store.link.value).toBe('ready');
    expect(ctl.kind.value).toBe('demo');
    expect(ctl.drive(50, 10)).toBe(true);
    await flush();
    expect(demo.lines()).toContain('D 50 10');
  });

  it('E-STOP shows the banner, sends X and buzzes, even before ready', async () => {
    const { ctl, demo, store, buzz } = setup();
    ctl.estop();
    expect(store.estop.value.on).toBe(true);
    expect(buzz).toEqual([200]);
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    ctl.estop();
    await flush();
    expect(demo.lines()).toContain('X');
  });

  it('after E-STOP the stick is latched: release sends nothing, a new touch resumes', async () => {
    const { ctl, demo, store } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    ctl.drive(80, 0);
    ctl.estop();
    expect(ctl.drive(90, 0)).toBe(false); // finger still down
    expect(ctl.drive(0, 0)).toBe(false); // release: no D 0 0 (it would end the hub's ESTOP)
    await flush();
    expect(
      demo
        .lines()
        .filter((l) => l.startsWith('D'))
        .slice(-1),
    ).toEqual(['D 80 0']);
    expect(store.estop.value.on).toBe(true);
    expect(ctl.drive(40, 0)).toBe(false); // no new touch yet
    ctl.stickPressed();
    expect(ctl.drive(40, 0)).toBe(true); // a new touch resumes
  });

  it('passing through centre while still held does not end the latch', async () => {
    const { ctl, demo } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    ctl.stickPressed();
    ctl.drive(80, 0);
    ctl.estop();
    expect(ctl.drive(0, 0)).toBe(false); // thumb (or tilt) back at centre, still down
    expect(ctl.drive(60, 0)).toBe(false);
    await flush();
    expect(demo.lines().filter((l) => l.startsWith('D'))).toEqual(['D 80 0']);
  });

  it('a new touch ends the latch even without a release', async () => {
    const { ctl, demo } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    ctl.estop();
    expect(ctl.drive(40, 0)).toBe(false);
    ctl.stickPressed();
    expect(ctl.drive(40, 0)).toBe(true);
  });

  it('a hub-side ESTOP (tilt) latches the stick too', async () => {
    const { ctl, demo } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    expect(ctl.drive(50, 0)).toBe(true);
    demo.hub('E TILT p=40 r=2\n');
    await flush();
    expect(ctl.drive(50, 0)).toBe(false);
  });

  it('switching from Demo to BLE stops the simulator and drops the old link', async () => {
    const { ctl, demo, ble, stops, store } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    await ctl.connectBle();
    await flush();
    expect(stops).toEqual([1]);
    expect(demo.state).toBe('idle');
    expect(ble.connects).toBe(1);
    expect(ctl.kind.value).toBe('ble');
    expect(store.link.value).toBe('handshaking');
  });

  it('Reconnect reuses the BLE session', async () => {
    const { ctl, ble } = setup();
    await ctl.connectBle();
    const first = ctl.session;
    await ctl.connectBle();
    expect(ctl.session).toBe(first);
    expect(ble.connects).toBe(2);
  });

  it('disconnect returns to idle', async () => {
    const { ctl, demo, store, stops } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    await ctl.disconnect();
    expect(store.link.value).toBe('idle');
    expect(stops).toEqual([1]);
  });

  it('Console raw line: refused before the link, ? during handshake, D only when ready, X = E-STOP', async () => {
    const { ctl, demo, store, buzz } = setup();
    expect(ctl.sendRaw('?')).toEqual({ ok: false, reason: 'no link: connect or try Demo first' });
    await ctl.startDemo();
    await flush();
    expect(ctl.sendRaw('D 30 0')).toEqual({ ok: false, reason: 'link not ready' });
    expect(ctl.sendRaw('?').ok).toBe(true);
    demo.hub(ID);
    await flush();
    expect(ctl.sendRaw('d 30 0')).toEqual({
      ok: false,
      reason: 'commands are uppercase: D, not d',
    });
    expect(ctl.sendRaw('  D 30 0 ').ok).toBe(true);
    await flush();
    expect(demo.lines()).toContain('D 30 0');
    expect(ctl.sendRaw('X').ok).toBe(true);
    await flush();
    expect(store.estop.value.on).toBe(true);
    expect(buzz).toEqual([200]);
    expect(demo.lines()).toContain('X');
    const refused = store.consoleLines.value.filter((l) => l.void).map((l) => [l.text, l.void]);
    expect(refused).toEqual([
      ['?', 'no link: connect or try Demo first'],
      ['D 30 0', 'link not ready'],
      ['d 30 0', 'commands are uppercase: D, not d'],
    ]);
  });

  it('command (Generic buttons): sent only when ready (T8.1)', async () => {
    const { ctl, demo } = setup();
    expect(ctl.command({ c: 'B', freq: 440, ms: 100 })).toBe(false);
    await ctl.startDemo();
    await flush();
    demo.hub(ID);
    await flush();
    expect(ctl.command({ c: 'B', freq: 440, ms: 100 })).toBe(true);
    expect(ctl.command({ c: 'G', mode: 'O' })).toBe(true);
    expect(ctl.command({ c: 'Z' })).toBe(true);
    await flush();
    expect(demo.lines()).toEqual(expect.arrayContaining(['B 440 100', 'G O', 'Z']));
  });

  it('settings: replay on connect uses the speed mode; live changes send C lines only when ready', async () => {
    const { ctl, demo, store } = setup();
    ctl.setSettings({ speed: 'slow', hz: 5 });
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    expect(demo.lines()).toEqual(['?', 'C hz 5', 'C vmax 30']);
    ctl.setSettings({ speed: 'turbo' });
    ctl.setSettings({ hz: 20 });
    ctl.setSettings({ expo: 0.5 }); // phone-only: nothing sent
    await flush();
    expect(demo.lines().slice(3)).toEqual(['C vmax 100', 'C hz 20']);
    ctl.resetSettings();
    await flush();
    expect(demo.lines().slice(5)).toEqual(['C hz 10', 'C vmax 60']);
    expect(store.settings.value.speed).toBe('normal');
    await ctl.disconnect();
    ctl.setSettings({ speed: 'slow' }); // no link: saved for the next connect
    expect(store.settings.value.speed).toBe('slow');
  });

  it('haptics off silences the E-STOP buzz but not the stop', async () => {
    const { ctl, store, buzz } = setup();
    ctl.setSettings({ haptics: false });
    ctl.estop();
    expect(store.estop.value.on).toBe(true);
    expect(buzz).toEqual([]);
  });

  it('hub events buzz their pattern (04-APP §7), others stay quiet', async () => {
    const { ctl, demo, buzz } = setup();
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    demo.hub('E OBSTACLE d=118\n');
    demo.hub('E GRAB_OK ga=61\n');
    demo.hub('E AUTO_DONE name=FETCH\n');
    demo.hub('E TILT p=48 r=2\n');
    demo.hub('E READY\n');
    await flush();
    expect(buzz).toEqual([60, [30, 60, 30], [30, 60, 30, 60, 30], 200]);
  });

  it("the hub's ESTOP echo of an app E-STOP does not buzz twice; a later one does", async () => {
    const clock = { t: 0 };
    const { ctl, demo, buzz } = setup(clock);
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    ctl.estop();
    clock.t = 300;
    demo.hub('E ESTOP src=app\n');
    await flush();
    expect(buzz).toEqual([200]);
    clock.t = 5000;
    demo.hub('E ESTOP src=button\n');
    await flush();
    expect(buzz).toEqual([200, 200]);
  });

  it('haptics off silences event buzzes too', async () => {
    const { ctl, demo, buzz } = setup();
    ctl.setSettings({ haptics: false });
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    demo.hub('E OBSTACLE d=118\n');
    await flush();
    expect(buzz).toEqual([]);
  });

  describe('T5.1 lift, claw, guard', () => {
    async function ready() {
      const env = setup();
      await env.ctl.startDemo();
      env.demo.hub(ID);
      await flush();
      return env;
    }

    it('sends nothing before the link is ready', async () => {
      const { ctl, demo } = setup();
      await ctl.startDemo();
      await flush();
      expect(ctl.lift(50)).toBe(false);
      expect(ctl.jog(50)).toBe(null);
      expect(ctl.claw('C')).toBe(false);
      expect(ctl.setGuard(false)).toBe(false);
      expect(demo.lines().filter((l) => /^[LJG] |^C guard/.test(l))).toEqual([]);
    });

    it('lift clamps and rounds; claw and guard send their lines', async () => {
      const { ctl, demo } = await ready();
      ctl.lift(140);
      ctl.lift(-3);
      ctl.lift(34.6);
      ctl.claw('C');
      ctl.claw('F');
      ctl.setGuard(false);
      ctl.setGuard(true);
      await flush();
      const sent = demo.lines();
      for (const l of ['L 100', 'L 0', 'L 35', 'G C', 'G F', 'C guard 0', 'C guard 1'])
        expect(sent).toContain(l);
    });

    it('jog release sends J 0, but not after an E-STOP during the hold', async () => {
      const { ctl, demo } = await ready();
      const a = ctl.jog(50);
      expect(a).not.toBe(null);
      expect(ctl.jogStop(a)).toBe(true);
      await flush();
      expect(demo.lines()).toEqual(expect.arrayContaining(['J 50', 'J 0']));
      const b = ctl.jog(-50);
      ctl.estop();
      await flush();
      const before = demo.lines().length;
      expect(ctl.jogStop(b)).toBe(false);
      await flush();
      expect(demo.lines().slice(before)).not.toContain('J 0');
    });

    it('a lift drag stops sending after a hub ESTOP; a new press sends again', async () => {
      const { ctl, demo } = await ready();
      const tok = ctl.hold();
      expect(ctl.lift(20, tok)).toBe(true);
      demo.hub('E ESTOP src=button\n');
      await flush();
      expect(ctl.lift(30, tok)).toBe(false);
      expect(ctl.lift(30, ctl.hold())).toBe(true);
    });
  });
  it('Zero sends Z only when ready and starts a new map; Clear offers Undo (T6.3)', async () => {
    const { ctl, demo, store } = setup();
    expect(ctl.zero()).toBe(false);
    await ctl.startDemo();
    demo.hub(ID);
    await flush();
    demo.hub('T t=100 m=MAN a=- x=0 y=0 h=0 d=300\n');
    demo.hub('T t=200 m=MAN a=- x=100 y=0 h=0 d=300\n');
    await flush();
    expect(store.map.path.n).toBe(2);
    expect(store.map.hits).toBe(2);
    const tick = store.mapTick.value;
    ctl.clearMap();
    expect(store.map.path.n).toBe(0);
    expect(store.mapTick.value).toBeGreaterThan(tick);
    const toast = store.toasts.value.at(-1);
    expect(toast?.text).toBe('Map cleared');
    toast?.action?.run();
    expect(store.map.path.n).toBe(2);
    expect(store.map.hits).toBe(2);
    expect(ctl.zero()).toBe(true);
    await flush();
    expect(demo.lines()).toContain('Z');
    expect(store.map.path.n).toBe(0);
  });

  it('exposes the Demo world as the truth source, and drops it on disconnect', async () => {
    const truth = { world: {} as never, odomOrigin: { x: 0, y: 0, h: 0 } };
    const store = createStore({ storage: { getItem: () => null, setItem: () => {} } });
    const ctl = new Controller({
      store,
      makeBle: () => new FakeTransport(),
      makeDemo: () => ({ transport: new FakeTransport(), stop: () => {}, truth }),
    });
    expect(ctl.truth.value).toBeNull();
    await ctl.startDemo();
    expect(ctl.truth.value).toBe(truth);
    await ctl.disconnect();
    expect(ctl.truth.value).toBeNull();
  });
});

describe('Controller macros (04-APP §5.4)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function ready(clock = { t: 0 }) {
    const s = setup(clock);
    await s.ctl.startDemo();
    s.demo.hub(ID);
    await flush();
    return { ...s, clock };
  }

  const T = (x: number, h = 0, extra = '') =>
    `T t=1 m=MAN a=- x=${x} y=0 h=${h} lp=0 g=OPEN f=-${extra}\n`;

  it('records the human controls, saves "Macro 1" with both forms, Undo removes it', async () => {
    const { ctl, demo, store, clock } = await ready();
    expect(ctl.startRecording()).toBe(true);
    expect(store.macroRun.value.mode).toBe('recording');
    expect(ctl.canStartAuto()).toBe(false); // nothing else starts while recording
    ctl.stickPressed();
    ctl.drive(60, 0);
    for (let x = 0; x <= 300; x += 30) demo.hub(T(x));
    clock.t += 1500;
    ctl.drive(0, 0);
    ctl.claw('C');
    await flush();
    expect(store.macroRun.value).toMatchObject({ mode: 'recording', steps: 3 });
    const m = ctl.stopRecording();
    expect(m?.name).toBe('Macro 1');
    expect(m?.steps).toEqual([
      [0, 'D 60 0'],
      [1500, 'D 0 0'],
      [1500, 'G C'],
    ]);
    expect(m?.precise).toEqual(['A MOVE 300', 'G C']);
    expect(store.macros.value).toHaveLength(1);
    expect(store.macroRun.value.mode).toBe('idle');
    store.toasts.value.at(-1)?.action?.run();
    expect(store.macros.value).toHaveLength(0);
  });

  it('an empty recording saves nothing', async () => {
    const { ctl, store } = await ready();
    ctl.startRecording();
    expect(ctl.stopRecording()).toBeNull();
    expect(store.macros.value).toHaveLength(0);
    expect(store.toasts.value.at(-1)?.text).toMatch(/Nothing was recorded/);
  });

  it('E-STOP and a lost link end a recording and keep what was recorded', async () => {
    const { ctl, demo, store } = await ready();
    ctl.startRecording();
    ctl.claw('O');
    ctl.estop();
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.macros.value[0]?.steps).toEqual([[0, 'G O']]);
    expect(store.toasts.value.at(-1)?.text).toMatch(/Recording stopped \(E-STOP\)\. Saved Macro 1/);
    ctl.stickPressed();
    expect(ctl.startRecording()).toBe(true);
    ctl.claw('C');
    demo.drop();
    await flush();
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.macros.value.map((m) => m.name)).toEqual(['Macro 2', 'Macro 1']);
  });

  it('plays a timed macro through the send queue, then stops the drive', async () => {
    const { ctl, demo, store } = await ready();
    const r = ctl.importMacro(
      JSON.stringify({
        kind: 'studio-macro',
        v: 1,
        name: 'Nudge',
        steps: [
          [0, 'D 40 0'],
          [300, 'G C'],
        ],
      }),
    );
    expect(r.ok).toBe(true);
    const id = store.macros.value[0]?.id ?? '';
    const before = demo.lines().length;
    expect(ctl.playMacro(id)).toBe(true);
    expect(store.macroRun.value).toMatchObject({ mode: 'playing', name: 'Nudge', of: 300 });
    expect(ctl.canStartAuto()).toBe(false);
    await flush();
    await vi.advanceTimersByTimeAsync(400);
    await flush();
    expect(
      demo
        .lines()
        .slice(before)
        .filter((l) => l !== 'H'),
    ).toEqual(['D 40 0', 'G C', 'D 0 0']);
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.toasts.value.at(-1)?.text).toMatch(/^Nudge: done in 0:00/);
  });

  it('the stick, an E-STOP or a lost link end playback; only the user Abort sends a stop', async () => {
    const { ctl, demo, store } = await ready();
    ctl.importMacro(
      JSON.stringify({
        kind: 'studio-macro',
        v: 1,
        name: 'Long',
        steps: [
          [0, 'D 40 0'],
          [5000, 'D 0 0'],
        ],
      }),
    );
    const id = store.macros.value[0]?.id ?? '';

    ctl.playMacro(id);
    ctl.stickPressed();
    ctl.drive(-20, 0);
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.toasts.value.at(-1)?.text).toMatch(/Long stopped: you took the controls/);
    ctl.drive(0, 0);

    ctl.playMacro(id);
    ctl.estop();
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.toasts.value.at(-1)?.text).toMatch(/Long stopped: E-STOP/);
    await flush();
    const afterStop = demo.lines().length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(
      demo
        .lines()
        .slice(afterStop)
        .filter((l) => l !== 'H'),
    ).toEqual([]); // nothing ends the ESTOP

    ctl.stickPressed();
    ctl.playMacro(id);
    ctl.abortMacro();
    await flush();
    expect(
      demo
        .lines()
        .filter((l) => l !== 'H')
        .slice(-2),
    ).toEqual(['D 40 0', 'D 0 0']);
    expect(store.toasts.value.at(-1)?.text).toBe('Long stopped: aborted.');

    ctl.playMacro(id);
    demo.drop();
    await flush();
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.toasts.value.at(-1)?.text).toMatch(/link lost/);
  });

  it('precise playback: one step at a time, no per-step result toasts', async () => {
    const { ctl, demo, store } = await ready();
    ctl.importMacro(
      JSON.stringify({
        kind: 'studio-macro',
        v: 1,
        name: 'Square',
        steps: [],
        precise: ['A MOVE 200', 'A TURN 90'],
      }),
    );
    const id = store.macros.value[0]?.id ?? '';
    expect(ctl.playMacro(id)).toBe(false); // no timed steps
    expect(ctl.playMacro(id, true)).toBe(true);
    await flush();
    expect(demo.lines().at(-1)).toBe('A MOVE 200');
    const toasts = store.toasts.value.length;
    demo.hub('E AUTO_START name=MOVE\n');
    demo.hub('E AUTO_DONE name=MOVE dist=200\n');
    await flush();
    expect(store.macroRun.value).toMatchObject({ mode: 'playing', step: 1, of: 2 });
    expect(
      demo
        .lines()
        .filter((l) => l !== 'H')
        .at(-1),
    ).toBe('A TURN 90');
    demo.hub('E AUTO_DONE name=TURN ang=90\n');
    await flush();
    expect(store.macroRun.value.mode).toBe('idle');
    expect(store.toasts.value.slice(toasts).map((t) => t.text)).toEqual([
      expect.stringMatching(/^Square: done in/),
    ]);
  });

  it('rename, delete with Undo, import refusals, shared JSON', async () => {
    const { ctl, store } = await ready();
    expect(ctl.importMacro('{bad')).toEqual({ ok: false, reason: 'not JSON' });
    ctl.importMacro(JSON.stringify({ kind: 'studio-macro', v: 1, name: 'A', steps: [[0, 'S']] }));
    ctl.importMacro(JSON.stringify({ kind: 'studio-macro', v: 1, name: 'B', steps: [[0, 'S']] }));
    const [b, a] = store.macros.value;
    expect(ctl.renameMacro(a?.id ?? '', '  Crate   run ')).toBe(true);
    expect(store.macros.value[1]?.name).toBe('Crate run');
    expect(ctl.renameMacro(a?.id ?? '', '')).toBe(false);
    ctl.deleteMacro(b?.id ?? '');
    expect(store.macros.value.map((m) => m.name)).toEqual(['Crate run']);
    store.toasts.value.at(-1)?.action?.run();
    expect(store.macros.value.map((m) => m.name)).toEqual(['B', 'Crate run']);
    expect(JSON.parse(ctl.macroJson(b?.id ?? '') ?? '{}')).toMatchObject({
      kind: 'studio-macro',
      name: 'B',
    });
  });
});

describe('Controller: telemetry log (04-APP §5.2 Log)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function ready(clock = { t: 0 }) {
    const s = setup(clock);
    await s.ctl.startDemo();
    s.demo.hub(ID);
    await flush();
    return { ...s, clock };
  }
  const T = (t: number, v = 0) => `T t=${t} m=MAN a=- v=${v} d=412 f=-\n`;

  it('logs T lines with the events and sends between them; Stop keeps it to share', async () => {
    const { ctl, demo, clock } = await ready({ t: 5000 });
    ctl.startLog();
    expect(ctl.log.value).toMatchObject({ mode: 'logging', rows: 0 });
    expect(ctl.logCsv()).toBeNull(); // nothing to share while recording
    demo.hub(T(100));
    clock.t += 100;
    ctl.drive(60, 0);
    await flush();
    demo.hub('E OBSTACLE d=180\n');
    demo.hub(T(200, 150));
    expect(ctl.log.value).toMatchObject({ mode: 'logging', rows: 2 });
    clock.t += 400;
    ctl.stopLog();
    expect(ctl.log.value).toEqual({
      mode: 'done',
      rows: 2,
      ms: 100,
      file: expect.stringMatching(/^mule-telemetry-\d{4}-\d\d-\d\d-\d{4}\.csv$/),
    });
    const csv = (ctl.logCsv() ?? '').split('\r\n');
    expect(csv[0]).toMatch(/^ms,t,m,a,/);
    expect(csv[1]).toMatch(/^0,100,MAN,-,,0,/);
    expect(csv[2]).toMatch(/^100,200,MAN,-,,150,.*,OBSTACLE d=180,D 60 0$/);
    demo.hub(T(300));
    expect(ctl.log.value.mode).toBe('done'); // stopped: nothing more is added
  });

  it('keeps logging through a drop and notes the link changes', async () => {
    const { ctl, demo } = await ready();
    ctl.startLog();
    demo.drop();
    await flush();
    expect(ctl.log.value.mode).toBe('logging');
    ctl.stopLog();
    expect(ctl.logCsv()).toContain('link lost');
  });

  it('with no telemetry, Stop says so and keeps nothing', async () => {
    const { ctl, store } = await ready();
    ctl.startLog();
    ctl.stopLog();
    expect(ctl.log.value).toEqual({ mode: 'idle' });
    expect(store.toasts.value.at(-1)?.text).toMatch(/Nothing was logged/);
  });

  it('stops itself at 30 minutes with a toast, and a new Record replaces the last log', async () => {
    const { ctl, demo, store, clock } = await ready();
    ctl.startLog();
    demo.hub(T(1));
    clock.t += 30 * 60_000;
    demo.hub(T(2));
    expect(ctl.log.value).toMatchObject({ mode: 'done', rows: 2 });
    expect(store.toasts.value.at(-1)?.text).toMatch(
      /Log stopped \(30 min or 36,000 rows reached\)\. 2 rows/,
    );
    ctl.startLog();
    expect(ctl.log.value).toMatchObject({ mode: 'logging', rows: 0 });
  });
});
