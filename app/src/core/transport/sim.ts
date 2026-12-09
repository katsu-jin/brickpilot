import { STATUS } from '../ble/pybricks';
import { TransportBase } from './listeners';
import type { Transport } from './types';

/** Whatever plays the hub in Demo mode (VirtualMule, T4.3). Speaks SP1 bytes both ways. */
export interface SimDevice {
  /** Bytes the app wrote to the hub's stdin. */
  input(bytes: Uint8Array): void;
  /** Register for the hub's stdout. */
  onOutput(cb: (bytes: Uint8Array) => void): void;
  /** Host link up/down, so the device can run its disconnect stop. */
  hostConnected?(connected: boolean): void;
}

export interface SimOptions {
  /** One-way delay for writes and stdout, ms. 0 = next microtask. */
  latencyMs?: number;
}

/** Transport over a simulated hub. The program is always "running"; start/stop are no-ops. */
export class SimTransport extends TransportBase implements Transport {
  readonly kind = 'sim' as const;
  readonly maxPayload = 512;
  private readonly latencyMs: number;

  constructor(
    private readonly device: SimDevice,
    opts: SimOptions = {},
  ) {
    super();
    this.latencyMs = opts.latencyMs ?? 0;
    device.onOutput((b) => {
      const copy = b.slice();
      void this.later().then(() => {
        if (this.state === 'connected') this.bytes.emit(copy);
      });
    });
  }

  private later(): Promise<void> {
    if (this.latencyMs <= 0) return Promise.resolve();
    return new Promise((res) => setTimeout(res, this.latencyMs));
  }

  async connect(): Promise<void> {
    if (this.state === 'connecting' || this.state === 'connected') return;
    this.setState('connecting');
    await this.later();
    this.setState('connected');
    this.device.hostConnected?.(true);
    this.status.emit(STATUS.PROGRAM_RUNNING | STATUS.HOST_CONNECTED, 0);
  }

  async disconnect(): Promise<void> {
    if (this.state === 'idle') return;
    this.setState('idle');
    this.device.hostConnected?.(false);
  }

  /** Simulate a dropped link (Demo-mode testing of reconnect, E-04). */
  drop(): void {
    if (this.state !== 'connected') return;
    this.setState('lost');
    this.device.hostConnected?.(false);
  }

  async send(payload: Uint8Array): Promise<void> {
    if (this.state !== 'connected') throw new Error('not connected');
    if (payload.length > this.maxPayload)
      throw new RangeError(`payload ${payload.length} > ${this.maxPayload}`);
    const copy = payload.slice();
    await this.later();
    if (this.state !== 'connected') throw new Error('not connected');
    this.device.input(copy);
  }

  async startProgram(): Promise<void> {}

  async stopProgram(): Promise<void> {}
}
