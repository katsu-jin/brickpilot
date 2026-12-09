// U-macro-play: timed and precise macro playback (04-APP §5.4).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encode, type Command } from '../src/core/protocol/codec';
import { PrecisePlayer, TimedPlayer, type MacroEnd } from '../src/core/app/macroPlayer';
import type { Step } from '../src/core/app/macro';

function port() {
  const sent: string[] = [];
  const state = { ok: true, accept: true };
  return {
    sent,
    state,
    port: {
      ok: () => state.ok,
      send: (c: Command) => {
        if (!state.accept) return false;
        sent.push(encode(c).trim());
        return true;
      },
    },
  };
}

describe('TimedPlayer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const STEPS: Step[] = [
    [0, 'D 60 0'],
    [500, 'J 50'],
    [800, 'J 0'],
    [1000, 'G C'],
  ];

  it('sends each step at its offset and ends with D 0 0 after driving', () => {
    const { sent, port: p } = port();
    const ends: MacroEnd[] = [];
    const pl = new TimedPlayer(
      STEPS,
      p,
      (e) => ends.push(e),
      () => Date.now(),
    );
    pl.start();
    expect(sent).toEqual(['D 60 0']);
    vi.advanceTimersByTime(499);
    expect(sent).toEqual(['D 60 0']);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['D 60 0', 'J 50']);
    vi.advanceTimersByTime(500);
    expect(sent).toEqual(['D 60 0', 'J 50', 'J 0', 'G C', 'D 0 0']);
    expect(ends).toEqual([{ ok: true, done: 4 }]);
  });

  it('a stop between steps ends it at the next step and sends nothing more', () => {
    const { sent, state, port: p } = port();
    const ends: MacroEnd[] = [];
    new TimedPlayer(
      STEPS,
      p,
      (e) => ends.push(e),
      () => Date.now(),
    ).start();
    state.ok = false;
    vi.advanceTimersByTime(2000);
    expect(sent).toEqual(['D 60 0']);
    expect(ends).toEqual([{ ok: false, reason: 'stopped', done: 1 }]);
  });

  it('abort: a user Abort stops the drive (and a running jog); a quiet one sends nothing', () => {
    const a = port();
    const ends: MacroEnd[] = [];
    const pl = new TimedPlayer(
      STEPS,
      a.port,
      (e) => ends.push(e),
      () => Date.now(),
    );
    pl.start();
    vi.advanceTimersByTime(600); // jogging
    pl.abort('aborted');
    expect(a.sent.slice(-2)).toEqual(['D 0 0', 'J 0']);
    expect(ends.at(-1)).toEqual({ ok: false, reason: 'aborted', done: 2 });
    vi.advanceTimersByTime(2000);
    expect(a.sent).toHaveLength(4);

    const b = port();
    const q = new TimedPlayer(
      STEPS,
      b.port,
      () => {},
      () => Date.now(),
    );
    q.start();
    q.abort('stick', true);
    expect(b.sent).toEqual(['D 60 0']);
  });

  it('a refused send ends it', () => {
    const { state, port: p } = port();
    state.accept = false;
    const ends: MacroEnd[] = [];
    new TimedPlayer(
      STEPS,
      p,
      (e) => ends.push(e),
      () => Date.now(),
    ).start();
    expect(ends).toEqual([{ ok: false, reason: 'refused', done: 0 }]);
  });
});

describe('PrecisePlayer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function start(lines: string[]) {
    const p = port();
    const ends: MacroEnd[] = [];
    const pl = new PrecisePlayer(lines, p.port, (e) => ends.push(e));
    pl.start();
    return { ...p, ends, pl };
  }

  it('waits for each step: MOVE/TURN results, lift height, grab, open', () => {
    const { sent, ends, pl } = start(['A MOVE 300', 'A TURN -90', 'L 35', 'G C', 'G O', 'G F']);
    expect(sent).toEqual(['A MOVE 300']);
    pl.onEvent('AUTO_DONE', { name: 'TURN' }); // not this step's
    expect(sent).toHaveLength(1);
    pl.onEvent('AUTO_DONE', { name: 'MOVE', dist: '299' });
    expect(sent.at(-1)).toBe('A TURN -90');
    pl.onEvent('AUTO_DONE', { name: 'TURN' });
    expect(sent.at(-1)).toBe('L 35');
    pl.onTelemetry({ lp: 20 });
    expect(sent.at(-1)).toBe('L 35');
    pl.onTelemetry({ lp: 33 });
    expect(sent.at(-1)).toBe('G C');
    pl.onEvent('GRAB_OK', {});
    expect(sent.at(-1)).toBe('G O');
    pl.onTelemetry({ g: 'MOVE' });
    pl.onTelemetry({ g: 'OPEN' });
    expect(sent.at(-1)).toBe('G F');
    expect(ends).toEqual([{ ok: true, done: 6 }]);
    expect(pl.index).toBe(6);
  });

  it('the first failure ends the run with the hub reason', () => {
    const a = start(['A MOVE 300', 'A TURN 90']);
    a.pl.onEvent('AUTO_FAIL', { name: 'MOVE', reason: 'blocked' });
    expect(a.ends).toEqual([{ ok: false, reason: 'blocked', done: 0 }]);
    expect(a.sent).toEqual(['A MOVE 300']);

    const b = start(['G C']);
    b.pl.onEvent('GRAB_EMPTY', {});
    expect(b.ends[0]?.reason).toBe('grab_empty');

    const c = start(['L 80']);
    c.pl.onEvent('LIFT_STALL', { lp: '40' });
    expect(c.ends[0]?.reason).toBe('lift_stall');

    const d = start(['L 80']);
    d.pl.onEvent('ERR', { code: 'missing_lift', cmd: 'L' });
    expect(d.ends[0]?.reason).toBe('missing_lift');
  });

  it('times out past the hub limit plus a margin', () => {
    const { ends } = start(['A MOVE 1000']); // hub: 20 s + 3 s
    vi.advanceTimersByTime(24_999);
    expect(ends).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ends).toEqual([{ ok: false, reason: 'timeout', done: 0 }]);
  });

  it('a user Abort during MOVE sends A STOP; a stop ends it quietly', () => {
    const a = start(['A MOVE 300']);
    a.pl.abort('aborted');
    expect(a.sent).toEqual(['A MOVE 300', 'A STOP']);
    const b = start(['A MOVE 300']);
    b.pl.abort('stopped', true);
    expect(b.sent).toEqual(['A MOVE 300']);
    b.pl.onEvent('AUTO_DONE', { name: 'MOVE' });
    expect(b.sent).toEqual(['A MOVE 300']);
  });
});
