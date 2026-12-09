import { PybricksHub } from '../ble/pybricks';
import { TransportBase, toError } from './listeners';
import type { Transport } from './types';

/** Transport over a real hub (PybricksHub). Reconnect policy lives in the session (T4.2). */
export class WebBluetoothTransport extends TransportBase implements Transport {
  readonly kind = 'ble' as const;

  constructor(private readonly hub: PybricksHub = new PybricksHub()) {
    super();
    hub.onStdout = (b) => this.bytes.emit(b);
    hub.onStatus = (s) => this.status.emit(s.flags, s.programId);
    // Only an unexpected drop counts as `lost`; disconnect() moves to idle first.
    hub.onDisconnect = () => {
      if (this.state === 'connected') this.setState('lost');
    };
  }

  get maxPayload(): number {
    return this.hub.maxWrite - 1;
  }

  get firmware(): string {
    return this.hub.firmware;
  }

  async connect(): Promise<void> {
    if (this.state === 'connecting' || this.state === 'connected') return;
    const again = this.state === 'lost' && this.hub.hasDevice;
    this.setState('connecting');
    try {
      await (again ? this.hub.reconnect() : this.hub.requestAndConnect());
    } catch (e) {
      const err = toError(e);
      // A reconnect failure stays `lost` so the session can retry; a cancelled chooser is just idle.
      if (again) this.setState('lost', err);
      else this.setState(err.name === 'NotFoundError' ? 'idle' : 'error', err);
      throw err;
    }
    this.setState('connected');
  }

  async disconnect(): Promise<void> {
    if (this.state === 'idle') return;
    this.setState('idle');
    this.hub.disconnect();
  }

  send(payload: Uint8Array): Promise<void> {
    if (this.state !== 'connected') return Promise.reject(new Error('not connected'));
    return this.hub.writeStdin(payload);
  }

  startProgram(slot?: number): Promise<void> {
    return this.hub.startProgram(slot);
  }

  stopProgram(): Promise<void> {
    return this.hub.stopProgram();
  }
}
