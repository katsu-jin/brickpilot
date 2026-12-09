import { describe, expect, it } from 'vitest';
import { preset, randomArena } from '../src/core/sim/arenas';
import { parseScript, scanVerdict, SimRun, SCAN_TOL_DEG, type RunKind } from '../src/core/sim/run';

const run = (arena: string, kind: RunKind, script?: string) =>
  new SimRun({ arena: preset(arena) ?? fail(arena), kind, script });
const fail = (id: string): never => {
  throw new Error(`no preset ${id}`);
};

describe('SimRun checks (T6.5)', () => {
  it.each([
    ['crates', 'scan'],
    ['crates', 'fetch'],
    ['track', 'line'],
    ['box', 'home'],
    ['box', 'script'],
  ] as [string, RunKind][])('%s + %s passes', (arena, kind) => {
    const r = run(arena, kind);
    const v = r.runToEnd();
    expect(v, v.detail).toMatchObject({ pass: true, title: 'Pass' });
  });

  it('Scan passes on seeded random arenas and draws its check', () => {
    for (const seed of [1, 2, 3, 7, 41207]) {
      const r = new SimRun({ arena: randomArena(seed), kind: 'scan' });
      const v = r.runToEnd();
      expect(v.pass, v.detail).toBe(true);
      expect(v.marks[0]?.k).toBe('scan');
      expect(r.map.scans.at(-1)?.done).toBe(true);
    }
  });

  it('the scan check fails a wrong bearing and passes a near-tie', () => {
    const ranges = Array.from({ length: 360 }, (_, i) => 1000 + Math.abs(i - 179 - 30) * 10);
    const truth = { h: 30, d: 1000, ranges };
    expect(scanVerdict(30 + SCAN_TOL_DEG, 1000, truth).pass).toBe(true);
    expect(scanVerdict(90, 1000, truth)).toMatchObject({ pass: false, title: 'Fail' });
    expect(
      scanVerdict(-150, 1000, { ...truth, ranges: ranges.map((r, i) => (i === 29 ? 1005 : r)) })
        .pass,
    ).toBe(true);
    expect(scanVerdict(0, 0, null).pass).toBe(false);
  });

  it('a failed behaviour ends the run with its reason in words', () => {
    const v = run('crates', 'home').runToEnd(); // the second MOVE meets a crate
    expect(v).toMatchObject({ pass: false, title: 'Fail' });
    expect(v.detail).toMatch(/^Move failed: /);
  });

  it('a drive script off the table edge fails', () => {
    const v = run('table', 'script', 'D 80 0\nwait 4000\nS').runToEnd();
    expect(v).toMatchObject({ pass: false });
    expect(v.detail).toMatch(/off the arena/);
  });

  it('keeps the watchdog fed at any speed (sim-time heartbeat)', () => {
    const r = run('box', 'script', 'D 30 0\nwait 3000\nwait 3000\nS');
    r.runToEnd();
    expect(r.events.some((e) => e.code === 'LINK_LOST')).toBe(false);
    expect(r.map.pathLengthMm).toBeGreaterThan(500);
  });

  it('Stop ends the run where it stands', () => {
    const r = run('track', 'line');
    r.step(2000);
    r.abort();
    expect(r.verdict).toMatchObject({ pass: false, title: 'Stopped' });
    expect(r.t).toBe(2000);
  });
});

describe('parseScript', () => {
  it('reads SP1 lines and waits, skipping comments', () => {
    const p = parseScript('# hi\nD 30 0\n\nwait 500\nA SCAN\nwait done');
    expect(p).toEqual({
      steps: [
        { n: 2, send: 'D 30 0' },
        { n: 4, waitMs: 500 },
        { n: 5, send: 'A SCAN' },
        { n: 6, waitDone: true },
      ],
    });
  });

  it('names the first bad line', () => {
    expect(parseScript('D 30 0\nwait soon')).toEqual({
      error: 'line 2: wait takes ms (0–60000) or done',
    });
    expect(parseScript('drive fast')).toEqual({
      error: 'line 1: "drive fast" is not an SP1 command',
    });
    expect(parseScript('# only\n')).toEqual({ error: 'the script is empty' });
  });

  it('a script error fails the run before it starts', () => {
    const r = run('box', 'script', 'wait forever');
    expect(r.verdict).toMatchObject({ pass: false, title: 'Script error' });
  });
});
