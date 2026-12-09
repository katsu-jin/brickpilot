// A scriptable Transport for sendQueue and session tests. Writes resolve after `writeDelayMs`.
import { STATUS } from '../src/core/ble/pybricks';
import { TransportBase } from '../src/core/transport/listeners';
import type { Transport } from '../src/core/transport/types';

const enc = new TextEncoder();
const dec = new TextDecoder();

export class FakeTransport extends TransportBase implements Transport {
  readonly kind = 'ble' as const;
  maxPayload = 99;
  writeDelayMs = 0;
  /** Each write as text. */
  writes: string[] = [];
  /** Writes in flight right now (should never exceed 1). */
  inFlight = 0;
  maxInFlight = 0;
  failWrites = false;
  /** Connect attempts that should fail before one succeeds (`Infinity` = always fail). */
  failConnects = 0;
  connects = 0;
  /** Status flags reported on every successful connect; null = report nothing. */
  statusOnConnect: number | null = STATUS.PROGRAM_RUNNING;
  starts: (number | undefined)[] = [];
  /** Reject startProgram(slot) (old firmware), or every startProgram. */
  rejectSlotStart = false;
  rejectAllStarts = false;
  /** Report the program running right after a successful startProgram. */
  runOnStart = true;

  async connect(): Promise<void> {
    const again = this.state === 'lost';
    this.connects++;
    this.setState('connecting');
    await Promise.resolve();
    if (this.failConnects > 0) {
      this.failConnects--;
      const err = new Error('NetworkError');
      this.setState(again ? 'lost' : 'error', err);
      throw err;
    }
    this.setState('connected');
    if (this.statusOnConnect !== null) this.status.emit(this.statusOnConnect, 0);
  }

  async disconnect(): Promise<void> {
    this.setState('idle');
  }

  drop(): void {
    this.setState('lost');
  }

  send(payload: Uint8Array): Promise<void> {
    if (payload.length > this.maxPayload) return Promise.reject(new RangeError('too big'));
    this.writes.push(dec.decode(payload));
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    const fail = this.failWrites;
    return new Promise((res, rej) =>
      setTimeout(() => {
        this.inFlight--;
        if (fail) rej(new Error('write failed'));
        else res();
      }, this.writeDelayMs),
    );
  }

  async startProgram(slot?: number): Promise<void> {
    this.starts.push(slot);
    if (this.rejectAllStarts || (this.rejectSlotStart && slot !== undefined))
      throw new Error('invalid');
    if (this.runOnStart) queueMicrotask(() => this.status.emit(STATUS.PROGRAM_RUNNING, 0));
  }

  async stopProgram(): Promise<void> {}

  status_(flags: number): void {
    this.status.emit(flags, 0);
  }

  /** Hub stdout. */
  hub(text: string): void {
    this.bytes.emit(enc.encode(text));
  }

  /** All writes joined, split into lines (what the hub would read). */
  lines(): string[] {
    return this.writes.join('').split('\n').filter(Boolean);
  }
}
