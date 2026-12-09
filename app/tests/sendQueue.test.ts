import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendQueue } from '../src/core/link/sendQueue';
import { FakeTransport } from './fakeTransport';

function setup(maxPayload = 99, writeDelayMs = 10) {
  const t = new FakeTransport();
  t.maxPayload = maxPayload;
  t.writeDelayMs = writeDelayMs;
  const q = new SendQueue(t);
  const sent: string[] = [];
  q.onSent((l) => sent.push(l));
  q.start();
  return { t, q, sent };
}

describe('sendQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends nothing until started, and drops sends while stopped', () => {
    const t = new FakeTransport();
    const q = new SendQueue(t);
    expect(q.send({ c: '?' })).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(t.writes).toEqual([]);
  });

  it('packs queued lines into one write while the first is in flight', async () => {
    const { t, q } = setup();
    q.send({ c: '?' }); // goes out at once
    q.send({ c: 'C', key: 'hz', value: 10 });
    q.send({ c: 'L', p: 30 });
    await vi.advanceTimersByTimeAsync(10);
    expect(t.writes).toEqual(['?\n', 'C hz 10\nL 30\n']);
  });

  it('keeps exactly one write in flight', async () => {
    const { t, q } = setup(99, 30);
    for (let i = 0; i < 20; i++) {
      q.send({ c: 'J', v: i });
      await vi.advanceTimersByTimeAsync(7);
    }
    await vi.advanceTimersByTimeAsync(200);
    expect(t.maxInFlight).toBe(1);
    expect(t.lines().filter((l) => l.startsWith('J'))).toEqual(
      Array.from({ length: 20 }, (_, i) => `J ${i}`),
    );
  });

  it('FIFO keeps command order', async () => {
    const { t, q } = setup(20);
    const cmds = ['L 10', 'G C', 'A PICK', 'Z', 'B 440 50', 'W HI', 'S'];
    for (const c of cmds) q.sendLine(c + '\n');
    await vi.advanceTimersByTimeAsync(200);
    expect(t.lines()).toEqual(cmds);
  });

  it('drive mailbox is latest-wins and counts dropped values', async () => {
    const { t, q } = setup();
    q.send({ c: 'L', p: 1 }); // in flight
    q.drive(10, 0);
    q.drive(20, 0);
    q.drive(30, 5);
    await vi.advanceTimersByTimeAsync(30);
    expect(t.writes).toEqual(['L 1\n', 'D 30 5\n']);
    expect(q.stats.droppedDrive).toBe(2);
  });

  it('X jumps ahead of queued commands and clears the pending drive', async () => {
    const { t, q } = setup();
    q.send({ c: 'L', p: 1 }); // in flight
    q.send({ c: 'G', mode: 'C' });
    q.drive(80, 0);
    q.estop();
    await vi.advanceTimersByTimeAsync(30);
    expect(t.writes).toEqual(['L 1\n', 'X\nG C\n']);
    expect(t.lines()).not.toContain('D 80 0');
  });

  it('serves lanes in order: X, then FIFO, then the drive', async () => {
    const { t, q } = setup();
    q.send({ c: 'L', p: 1 }); // in flight
    q.drive(50, 0);
    q.send({ c: 'Z' });
    q.sendLine('X\n');
    q.drive(40, 0);
    await vi.advanceTimersByTimeAsync(30);
    expect(t.writes[1]).toBe('X\nZ\nD 40 0\n');
  });

  it('packs whole lines to maxPayload 19 (20-byte fallback)', async () => {
    const { t, q } = setup(19);
    q.send({ c: 'H' }); // in flight
    q.send({ c: 'C', key: 'hz', value: 10 }); // 8
    q.send({ c: 'L', p: 100 }); // 6
    q.send({ c: 'G', mode: 'O' }); // 4 → 18 total
    q.send({ c: 'J', v: -100 }); // 7: next write
    q.drive(-100, -100); // 12
    await vi.advanceTimersByTimeAsync(100);
    expect(t.writes.slice(1)).toEqual(['C hz 10\nL 100\nG O\n', 'J -100\nD -100 -100\n']);
    expect(t.writes.every((w) => w.length <= 19)).toBe(true);
  });

  it('packs to maxPayload 99', async () => {
    const { t, q } = setup(99);
    q.send({ c: 'H' }); // in flight
    for (let i = 0; i < 12; i++) q.send({ c: 'C', key: 'stop', value: 100 + i }); // 11 bytes each
    await vi.advanceTimersByTimeAsync(100);
    expect(t.writes.slice(1).map((w) => w.length)).toEqual([99, 33]);
    expect(t.lines()).toHaveLength(13);
  });

  it('splits a line longer than one write, and nothing cuts into it', async () => {
    const { t, q } = setup(19);
    q.send({ c: 'C', key: 'rejoin', value: 'v'.repeat(30) }); // 40 bytes: chunk 1 in flight
    q.estop(); // waits for the line to finish, then shares the last write
    await vi.advanceTimersByTimeAsync(100);
    expect(t.writes.map((w) => w.length)).toEqual([19, 19, 4]);
    expect(t.lines()).toEqual(['C rejoin ' + 'v'.repeat(30), 'X']);
  });

  it('after a failed mid-line write, the next write first flushes the hub buffer', async () => {
    const { t, q } = setup(19);
    q.send({ c: 'C', key: 'rejoin', value: 'v'.repeat(30) }); // chunk 1 goes out OK
    await vi.advanceTimersByTimeAsync(5);
    t.failWrites = true;
    await vi.advanceTimersByTimeAsync(10); // chunk 2 sent and failed
    t.failWrites = false;
    await vi.advanceTimersByTimeAsync(10);
    q.send({ c: 'S' });
    await vi.advanceTimersByTimeAsync(20);
    // chunk 1, chunk 2 (failed), then 0xFF + LF so the hub drops the half line.
    expect(t.writes[2]).toBe('\ufffd\n');
    expect(t.writes.slice(3).join('')).toContain('S\n');
    expect(q.stats.errors).toBe(1);
  });

  it('heartbeat H after 250 ms of silence, not while busy', async () => {
    const { t, q } = setup(99, 5);
    await vi.advanceTimersByTimeAsync(249);
    expect(t.writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.writes).toEqual(['H\n']);
    // Keep sending every 100 ms: no heartbeat in between.
    for (let i = 0; i < 5; i++) {
      q.drive(i + 1, 0);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(t.writes.filter((w) => w === 'H\n')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(t.writes.at(-1)).toBe('H\n');
  });

  it('a slow write delays the heartbeat instead of stacking writes', async () => {
    const { t } = setup(99, 600);
    await vi.advanceTimersByTimeAsync(260); // H goes out, takes 600 ms
    expect(t.writes).toEqual(['H\n']);
    await vi.advanceTimersByTimeAsync(500);
    expect(t.writes).toEqual(['H\n']);
    expect(t.maxInFlight).toBe(1);
  });

  it('stop() clears every lane and the heartbeat', async () => {
    const { t, q } = setup();
    q.send({ c: 'L', p: 1 });
    q.send({ c: 'Z' });
    q.drive(10, 0);
    q.stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.writes).toEqual(['L 1\n']);
    expect(q.isRunning).toBe(false);
  });

  it('stats: writes, bytes, writes/s, latency', async () => {
    const { q } = setup(99, 20);
    q.send({ c: '?' });
    await vi.advanceTimersByTimeAsync(25);
    q.send({ c: 'Z' });
    await vi.advanceTimersByTimeAsync(25);
    const s = q.stats;
    expect(s.writes).toBe(2);
    expect(s.bytes).toBe(4);
    expect(s.writesPerSec).toBe(2);
    expect(s.avgLatencyMs).toBe(20);
    await vi.advanceTimersByTimeAsync(1000);
    expect(q.stats.writesPerSec).toBeGreaterThanOrEqual(1); // heartbeats only
    expect(q.stats.writesPerSec).toBeLessThanOrEqual(4);
  });

  it('reports each sent line', async () => {
    const { q, sent } = setup();
    q.send({ c: '?' });
    q.send({ c: 'Z' });
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toEqual(['?\n', 'Z\n']);
  });
});
