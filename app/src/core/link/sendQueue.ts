// Send queue (04-APP §4.4, 02-PROTOCOL §7): priority lane (X), command FIFO, drive mailbox
// (latest-wins), heartbeat after 250 ms of silence, whole lines packed per write, one write in flight.
import { checkLine, encode, type Command } from '../protocol/codec';
import { Listeners } from '../transport/listeners';
import type { Transport } from '../transport/types';

export const HEARTBEAT_MS = 250;

/** Not valid UTF-8, so the hub drops whatever half line it holds (`E ERR code=bad_bytes`). */
const FLUSH = Uint8Array.of(0xff, 0x0a);

export interface LinkStats {
  writes: number;
  bytes: number;
  /** Writes started in the last second. */
  writesPerSec: number;
  /** Mean of the last 20 completed writes, ms. */
  avgLatencyMs: number;
  /** Drive values replaced before they were sent, or cleared by X / clearDrive(). */
  droppedDrive: number;
  errors: number;
}

const ascii = new TextEncoder();

export class SendQueue {
  private prio: string[] = [];
  private fifo: string[] = [];
  private mailbox: string | null = null;
  /** The rest of a line too long for one write. It goes before everything, even X. */
  private partial: Uint8Array | null = null;
  /** A write failed mid-line: start the next write with FLUSH. */
  private flushNext = false;
  private inFlight = false;
  private running = false;
  private hbTimer: ReturnType<typeof setTimeout> | undefined;
  private lastWriteAt = 0;
  private recent: number[] = [];
  private latencies: number[] = [];
  private counts = { writes: 0, bytes: 0, droppedDrive: 0, errors: 0 };
  private readonly sent = new Listeners<[string]>();

  constructor(
    private readonly link: Pick<Transport, 'send' | 'maxPayload'>,
    private readonly heartbeatMs = HEARTBEAT_MS,
  ) {}

  get stats(): LinkStats {
    const now = Date.now();
    this.recent = this.recent.filter((t) => now - t < 1000);
    const n = this.latencies.length;
    return {
      ...this.counts,
      writesPerSec: this.recent.length,
      avgLatencyMs: n ? this.latencies.reduce((a, b) => a + b, 0) / n : 0,
    };
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Every line as it goes out (for the Console). */
  onSent(cb: (line: string) => void): void {
    this.sent.add(cb);
  }

  /** Start sending and the heartbeat (the session calls this once the program is running). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastWriteAt = Date.now();
    this.armHeartbeat();
    this.pump();
  }

  /** Stop sending and drop everything queued (link lost, program stopped, disconnect). */
  stop(): void {
    this.running = false;
    clearTimeout(this.hbTimer);
    this.prio = [];
    this.fifo = [];
    this.clearDrive();
    if (this.partial) {
      this.partial = null;
      this.flushNext = true;
    }
  }

  send(cmd: Command): boolean {
    return this.sendLine(encode(cmd));
  }

  /** Queue a raw line in its lane: X → priority, D → mailbox, anything else → FIFO. */
  sendLine(line: string): boolean {
    checkLine(line);
    if (!this.running) return false;
    if (line === 'X\n') {
      this.prio.push(line);
      this.clearDrive();
    } else if (line.startsWith('D ')) {
      if (this.mailbox !== null) this.counts.droppedDrive++;
      this.mailbox = line;
    } else {
      this.fifo.push(line);
    }
    this.pump();
    return true;
  }

  drive(s: number, t: number): boolean {
    return this.send({ c: 'D', s, t });
  }

  estop(): boolean {
    return this.send({ c: 'X' });
  }

  clearDrive(): void {
    if (this.mailbox !== null) this.counts.droppedDrive++;
    this.mailbox = null;
  }

  private peek(): string | null {
    return this.prio[0] ?? this.fifo[0] ?? this.mailbox;
  }

  private take(): void {
    if (this.prio.length) this.prio.shift();
    else if (this.fifo.length) this.fifo.shift();
    else this.mailbox = null;
  }

  private pump(): void {
    if (!this.running || this.inFlight) return;
    const max = this.link.maxPayload;
    const out: number[] = [];
    const lines: string[] = [];
    let split = false;
    if (this.flushNext) {
      out.push(...FLUSH);
      this.flushNext = false;
    }
    if (this.partial) {
      const n = Math.min(max - out.length, this.partial.length);
      out.push(...this.partial.subarray(0, n));
      this.partial = n < this.partial.length ? this.partial.slice(n) : null;
      split = true;
    }
    while (!this.partial) {
      const next = this.peek();
      if (next === null) break;
      if (out.length + next.length <= max) {
        out.push(...ascii.encode(next));
      } else if (out.length === 0) {
        // Longer than a whole write (e.g. a 48-byte C line at the 20-byte fallback size).
        const b = ascii.encode(next);
        out.push(...b.subarray(0, max));
        this.partial = b.slice(max);
        split = true;
      } else break;
      this.take();
      lines.push(next);
    }
    if (out.length === 0) return;
    this.write(Uint8Array.from(out), lines, split || this.partial !== null);
  }

  private write(payload: Uint8Array, lines: string[], split: boolean): void {
    const started = Date.now();
    this.inFlight = true;
    this.lastWriteAt = started;
    this.recent.push(started);
    this.counts.writes++;
    this.counts.bytes += payload.length;
    for (const l of lines) this.sent.emit(l);
    this.armHeartbeat();
    this.link.send(payload).then(
      () => {
        this.latencies.push(Date.now() - started);
        if (this.latencies.length > 20) this.latencies.shift();
        this.done();
      },
      () => {
        this.counts.errors++;
        if (split) {
          this.partial = null;
          this.flushNext = true;
        }
        this.done();
      },
    );
  }

  private done(): void {
    this.inFlight = false;
    this.pump();
    if (this.running && !this.inFlight) this.armHeartbeat();
  }

  private armHeartbeat(): void {
    clearTimeout(this.hbTimer);
    if (!this.running) return;
    const wait = Math.max(0, this.lastWriteAt + this.heartbeatMs - Date.now());
    this.hbTimer = setTimeout(() => this.beat(), wait);
  }

  private beat(): void {
    // A write still in flight counts as sending; done() re-arms the timer when it finishes.
    if (!this.running || this.inFlight) return;
    if (Date.now() - this.lastWriteAt >= this.heartbeatMs && this.peek() === null) {
      this.fifo.push('H\n');
      this.pump();
    }
    if (!this.inFlight) this.armHeartbeat();
  }
}
