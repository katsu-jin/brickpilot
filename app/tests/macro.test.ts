// U-macro: the studio-macro format, the recorder and the precise conversion (04-APP §5.4).
import { describe, expect, it } from 'vitest';
import {
  lineCommand,
  loadMacros,
  MacroRecorder,
  makeMacro,
  MAX_STEPS,
  nextName,
  parseMacro,
  shareJson,
  simplify,
  toPrecise,
  wrap,
  type Pose,
} from '../src/core/app/macro';

const GOOD = {
  kind: 'studio-macro',
  v: 1,
  name: 'Crate run',
  build: 'MULE',
  created: 1,
  steps: [
    [0, 'D 60 0'],
    [1200, 'D 0 0'],
    [1400, 'L 35'],
    [2100, 'G C'],
  ],
  precise: ['A MOVE 412', 'A TURN -90', 'L 35', 'G C'],
};

/** Samples every 20 mm from (x0,y0) to (x1,y1), facing h. */
function line(x0: number, y0: number, x1: number, y1: number, h: number): Pose[] {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 20));
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: x0 + ((x1 - x0) * i) / n,
    y: y0 + ((y1 - y0) * i) / n,
    h,
  }));
}

/** Where precise steps take a robot that starts at `p`. */
function run(steps: string[], p: Pose): Pose {
  let { x, y, h } = p;
  for (const s of steps) {
    const [, name, v] = s.split(' ');
    if (name === 'MOVE') {
      x += Number(v) * Math.cos((h * Math.PI) / 180);
      y += Number(v) * Math.sin((h * Math.PI) / 180);
    } else if (name === 'TURN') h = wrap(h + Number(v));
  }
  return { x, y, h };
}

describe('macro lines', () => {
  it('timed lines: D L J G S only, in range', () => {
    expect(lineCommand('D 60 -20', 'timed')).toEqual({ c: 'D', s: 60, t: -20 });
    expect(lineCommand('J -50', 'timed')).toEqual({ c: 'J', v: -50 });
    expect(lineCommand('S', 'timed')).toEqual({ c: 'S' });
    for (const bad of [
      'D 101 0',
      'X',
      'A PICK',
      'A MOVE 10',
      'C hz 2',
      'Z',
      'L 101',
      'G Q',
      'd 1 1',
      '',
    ])
      expect(lineCommand(bad, 'timed'), bad).toBeNull();
  });

  it('precise lines: A MOVE / A TURN in the hub limits, L and G', () => {
    expect(lineCommand('A MOVE -3000', 'precise')).toEqual({ c: 'A', name: 'MOVE', args: [-3000] });
    expect(lineCommand('A TURN 720', 'precise')).toEqual({ c: 'A', name: 'TURN', args: [720] });
    for (const bad of ['A MOVE 3001', 'A TURN 721', 'A PICK', 'D 1 1', 'J 50', 'A STOP'])
      expect(lineCommand(bad, 'precise'), bad).toBeNull();
  });
});

describe('parseMacro', () => {
  it('round-trips through the shared JSON (without the local id)', () => {
    const p = parseMacro(GOOD, 5);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.macro.name).toBe('Crate run');
    const shared = shareJson(p.macro);
    expect(JSON.parse(shared).id).toBeUndefined();
    const again = parseMacro(shared);
    expect(again.ok && again.macro.steps).toEqual(p.macro.steps);
    expect(again.ok && again.macro.precise).toEqual(GOOD.precise);
  });

  it('refuses with a reason', () => {
    const cases: [unknown, RegExp][] = [
      ['{nope', /not JSON/],
      [{ ...GOOD, kind: 'x' }, /not a studio-macro/],
      [{ ...GOOD, v: 2 }, /version 2/],
      [{ ...GOOD, name: '' }, /name/],
      [{ ...GOOD, name: 'x'.repeat(25) }, /name/],
      [{ ...GOOD, steps: [[0, 'X']] }, /step 1: "X" is not allowed/],
      [{ ...GOOD, steps: [[0, 'A FETCH']] }, /not allowed/],
      [
        {
          ...GOOD,
          steps: [
            [100, 'S'],
            [50, 'S'],
          ],
        },
        /step 2: time must rise/,
      ],
      [{ ...GOOD, steps: [[700000, 'S']] }, /time must rise/],
      [{ ...GOOD, steps: Array.from({ length: MAX_STEPS + 1 }, () => [0, 'S']) }, /more than/],
      [{ ...GOOD, precise: ['A PICK'] }, /precise step 1/],
      [{ ...GOOD, steps: [], precise: [] }, /no steps/],
    ];
    for (const [input, re] of cases) {
      const p = parseMacro(input);
      expect(p.ok, String(re)).toBe(false);
      if (!p.ok) expect(p.reason).toMatch(re);
    }
  });

  it('the library drops entries that no longer parse', () => {
    const list = loadMacros(JSON.stringify([GOOD, { ...GOOD, steps: [[0, 'X']] }, 'junk']));
    expect(list.map((m) => m.name)).toEqual(['Crate run']);
    expect(loadMacros('not json')).toEqual([]);
    expect(loadMacros(null)).toEqual([]);
  });

  it('names new macros "Macro N" without clashing', () => {
    expect(nextName([])).toBe('Macro 1');
    expect(nextName([{ name: 'Macro 2' }])).toBe('Macro 3');
    expect(nextName([{ name: 'Macro 3' }, { name: 'x' }])).toBe('Macro 4');
  });
});

describe('MacroRecorder', () => {
  it('records sent commands with ms offsets; equal and tiny D changes fold', () => {
    const clock = { t: 1000 };
    const r = new MacroRecorder(() => clock.t);
    r.record({ c: 'D', s: 50, t: 0 });
    clock.t += 50;
    r.record({ c: 'D', s: 50, t: 0 }); // same
    clock.t += 50;
    r.record({ c: 'D', s: 51, t: 1 }); // tiny, too soon
    clock.t += 300;
    r.record({ c: 'D', s: 51, t: 1 }); // tiny but stale → kept
    clock.t += 50;
    r.record({ c: 'D', s: 0, t: 0 }); // release always kept
    r.record({ c: 'G', mode: 'C' });
    r.record({ c: 'C', key: 'hz', value: 10 }); // not a macro command
    expect(r.finish().steps).toEqual([
      [0, 'D 50 0'],
      [400, 'D 51 1'],
      [450, 'D 0 0'],
      [450, 'G C'],
    ]);
  });

  it('a jog becomes one lift step at the height it settled at', () => {
    const r = new MacroRecorder(() => 0);
    r.sample({ x: 0, y: 0, h: 0, lp: 0 });
    r.record({ c: 'J', v: 50 });
    r.sample({ x: 0, y: 0, h: 0, lp: 20 });
    r.record({ c: 'J', v: 0 });
    r.sample({ x: 0, y: 0, h: 0, lp: 41 });
    r.sample({ x: 0, y: 0, h: 0, lp: 42 });
    const rec = r.finish();
    expect(rec.steps.map((s) => s[1])).toEqual(['J 50', 'J 0']);
    expect(toPrecise(rec)).toEqual(['L 42']);
  });

  it('is full at the step cap', () => {
    const clock = { t: 0 };
    const r = new MacroRecorder(() => clock.t);
    for (let i = 0; i < MAX_STEPS; i++) expect(r.record({ c: 'L', p: i % 2 ? 10 : 20 })).toBe(true);
    expect(r.record({ c: 'L', p: 30 })).toBe(false);
    expect(r.full).toBe(true);
  });

  it('a Zero mid-recording keeps the trail continuous', () => {
    const r = new MacroRecorder(() => 0);
    for (const p of line(0, 0, 300, 0, 90)) r.sample(p); // hub frame: heading 90 (to the right)
    r.zeroed();
    for (const p of line(0, 0, 200, 0, 0)) r.sample(p); // new frame: forward again
    const end = r.trail.at(-1);
    expect(end?.x).toBeCloseTo(300);
    expect(end?.y).toBeCloseTo(200);
    expect(end?.h).toBeCloseTo(90);
  });
});

describe('toPrecise', () => {
  const START: Pose = { x: 0, y: 0, h: 0 };

  it('a straight drive is one MOVE', () => {
    expect(toPrecise({ trail: line(0, 0, 500, 0, 0), pins: [] })).toEqual(['A MOVE 500']);
  });

  it('an L: MOVE, TURN, MOVE (clockwise positive, y to the right)', () => {
    const trail = [...line(0, 0, 500, 0, 0), ...line(500, 0, 500, 500, 90)];
    expect(toPrecise({ trail, pins: [] })).toEqual(['A MOVE 500', 'A TURN 90', 'A MOVE 500']);
  });

  it('driving backwards stays a negative MOVE, no U-turn', () => {
    expect(toPrecise({ trail: line(0, 0, -300, 0, 0), pins: [] })).toEqual(['A MOVE -300']);
  });

  it('a spin in place is one TURN', () => {
    const trail = [0, 30, 60, 90].map((h) => ({ x: 0, y: 0, h }));
    expect(toPrecise({ trail, pins: [] })).toEqual(['A TURN 90']);
  });

  it('an arc ends where the recording ended (within 40 mm and 3°)', () => {
    const trail: Pose[] = [];
    for (let a = 0; a <= 90; a += 2) {
      const r = (a * Math.PI) / 180;
      trail.push({ x: 500 * Math.sin(r), y: 500 - 500 * Math.cos(r), h: a });
    }
    const steps = toPrecise({ trail, pins: [] });
    expect(steps.length).toBeGreaterThan(3);
    const end = run(steps, START);
    expect(Math.hypot(end.x - 500, end.y - 500)).toBeLessThan(40);
    expect(Math.abs(wrap(end.h - 90))).toBeLessThan(3);
  });

  it('lift and claw steps stay where they happened, facing the recorded heading', () => {
    const out = line(0, 0, 300, 0, 0);
    const back = line(300, 0, 0, 0, 0);
    const trail = [...out, ...back];
    const pins = [
      { at: out.length, line: 'G C' },
      { at: trail.length, line: 'L 35' },
    ];
    expect(toPrecise({ trail, pins })).toEqual(['A MOVE 300', 'G C', 'A MOVE -300', 'L 35']);
  });

  it('a lift drag keeps only where it ended', () => {
    const trail = line(0, 0, 0, 0, 0);
    const pins = [10, 20, 30].map((p) => ({ at: 1, line: `L ${p}` }));
    expect(toPrecise({ trail, pins })).toEqual(['L 30']);
  });

  it('long moves split at the hub limit; tiny wiggles drop', () => {
    expect(toPrecise({ trail: line(0, 0, 4000, 0, 0), pins: [] })).toEqual([
      'A MOVE 3000',
      'A MOVE 1000',
    ]);
    expect(toPrecise({ trail: line(0, 0, 5, 0, 1), pins: [] })).toEqual([]);
  });

  it('no odometry: only the lift and claw steps', () => {
    expect(toPrecise({ trail: [], pins: [{ at: 0, line: 'G O' }] })).toEqual(['G O']);
  });

  it('simplify keeps the corner of a path', () => {
    const trail = [...line(0, 0, 500, 0, 0), ...line(500, 0, 500, 500, 90).slice(1)];
    const keep = simplify(trail, 0, trail.length - 1);
    expect(keep.map((k) => [Math.round(trail[k]?.x ?? 0), Math.round(trail[k]?.y ?? 0)])).toEqual([
      [0, 0],
      [500, 0],
      [500, 500],
    ]);
  });

  it('makeMacro stores both forms', () => {
    const r = new MacroRecorder(() => 0);
    r.record({ c: 'D', s: 60, t: 0 });
    for (const p of line(0, 0, 200, 0, 0)) r.sample(p);
    r.record({ c: 'D', s: 0, t: 0 });
    const m = makeMacro(r.finish(), 'Macro 1', 'MULE', 7);
    expect(m.steps.map((s) => s[1])).toEqual(['D 60 0', 'D 0 0']);
    expect(m.precise).toEqual(['A MOVE 200']);
    expect(parseMacro(m).ok).toBe(true);
  });
});
