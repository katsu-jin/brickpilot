// Transport interface (04-APP §4.1). The session and sendQueue only ever see this.
export type LinkState = 'idle' | 'connecting' | 'connected' | 'lost' | 'error';

export interface Transport {
  readonly kind: 'ble' | 'sim';
  /** BLE: opens the chooser (must run inside a tap handler); after `lost`, reconnects to the same hub. */
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /** ≤ maxPayload bytes of SP1 text. Rejects when not connected. */
  send(payload: Uint8Array): Promise<void>;
  /** BLE: max_char_size - 1; sim: 512. */
  readonly maxPayload: number;
  readonly state: LinkState;
  /** sim: no-op. */
  startProgram(slot?: number): Promise<void>;
  stopProgram(): Promise<void>;
  /** stdout bytes. */
  onBytes(cb: (b: Uint8Array) => void): void;
  onStatus(cb: (flags: number, programId?: number) => void): void;
  onState(cb: (s: LinkState, err?: Error) => void): void;
}
