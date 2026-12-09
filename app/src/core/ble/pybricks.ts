// Pybricks GATT client (04-APP §11; UUIDs and opcodes from 09-REFERENCE "Pybricks BLE profile").
export const PYBRICKS_SERVICE = 'c5f50001-8280-46da-89f4-6d8051e4aeef';
export const PYBRICKS_CMD_EVT = 'c5f50002-8280-46da-89f4-6d8051e4aeef';
export const PYBRICKS_CAPS = 'c5f50003-8280-46da-89f4-6d8051e4aeef';

export const CMD_STOP = 0x00;
export const CMD_START = 0x01;
export const CMD_STDIN = 0x06;
export const EVT_STATUS = 0x00;
export const EVT_STDOUT = 0x01;

/** Fallback when the capabilities characteristic can't be read (BLE default MTU 23 - 3). */
export const DEFAULT_MAX_WRITE = 20;

export const STATUS = {
  BATTERY_LOW: 1 << 0,
  BATTERY_CRITICAL: 1 << 1,
  PROGRAM_RUNNING: 1 << 6,
  HOST_CONNECTED: 1 << 9,
} as const;

export interface HubStatus {
  flags: number;
  programId?: number;
}

export type HubEvent =
  { kind: 'stdout'; bytes: Uint8Array } | { kind: 'status'; status: HubStatus };

/** Decode one notification from the command/event characteristic. Unknown events → null. */
export function parseEvent(data: Uint8Array): HubEvent | null {
  if (data.length === 0) return null;
  if (data[0] === EVT_STDOUT) return { kind: 'stdout', bytes: data.slice(1) };
  if (data[0] === EVT_STATUS && data.length >= 5) {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return {
      kind: 'status',
      status: { flags: dv.getUint32(1, true), programId: data.length >= 6 ? data[5] : undefined },
    };
  }
  return null;
}

export class PybricksHub {
  private device?: BluetoothDevice;
  private char?: BluetoothRemoteGATTCharacteristic;
  private queue: Promise<unknown> = Promise.resolve();
  maxWrite = DEFAULT_MAX_WRITE;
  firmware = '';
  profile = '';
  onStdout: (bytes: Uint8Array) => void = () => {};
  onStatus: (s: HubStatus) => void = () => {};
  onDisconnect: () => void = () => {};

  /** `bluetooth` is injectable for tests; defaults to `navigator.bluetooth`. */
  constructor(private readonly bluetooth?: Bluetooth) {}

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  get hasDevice(): boolean {
    return this.device !== undefined;
  }

  get connected(): boolean {
    return this.char !== undefined;
  }

  /** Must be called from a user gesture (tap). */
  async requestAndConnect(): Promise<void> {
    const bt = this.bluetooth ?? navigator.bluetooth;
    const device = await bt.requestDevice({
      filters: [{ services: [PYBRICKS_SERVICE] }],
      optionalServices: ['device_information'],
    });
    if (device !== this.device) {
      device.addEventListener('gattserverdisconnected', () => {
        this.char = undefined;
        this.onDisconnect();
      });
      this.device = device;
    }
    await this.connectGatt();
  }

  /** Reconnect to the same device without showing the chooser. */
  async reconnect(): Promise<void> {
    if (!this.device) throw new Error('no device chosen yet');
    await this.connectGatt();
  }

  private async connectGatt(): Promise<void> {
    const gatt = this.device?.gatt;
    if (!gatt) throw new Error('no device chosen yet');
    const server = await gatt.connect();
    const svc = await server.getPrimaryService(PYBRICKS_SERVICE);
    const ch = await svc.getCharacteristic(PYBRICKS_CMD_EVT);
    ch.addEventListener('characteristicvaluechanged', () => {
      const v = ch.value;
      if (v) this.handleEvent(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    });
    await ch.startNotifications();
    try {
      const caps = await (await svc.getCharacteristic(PYBRICKS_CAPS)).readValue();
      this.maxWrite = caps.getUint16(0, true);
    } catch {
      this.maxWrite = DEFAULT_MAX_WRITE;
    }
    try {
      const dis = await server.getPrimaryService('device_information');
      const dec = new TextDecoder();
      this.firmware = dec.decode(
        await (await dis.getCharacteristic('firmware_revision_string')).readValue(),
      );
      this.profile = dec.decode(
        await (await dis.getCharacteristic('software_revision_string')).readValue(),
      );
    } catch {
      /* optional: some platforms hide DIS */
    }
    this.char = ch;
  }

  private handleEvent(data: Uint8Array): void {
    const ev = parseEvent(data);
    if (ev?.kind === 'stdout') this.onStdout(ev.bytes);
    else if (ev?.kind === 'status') this.onStatus(ev.status);
  }

  /** All GATT writes go through here: exactly one in flight. */
  private write(bytes: Uint8Array): Promise<void> {
    const ch = this.char;
    if (!ch) return Promise.reject(new Error('not connected'));
    const run = this.queue.then(() => ch.writeValueWithResponse(bytes as Uint8Array<ArrayBuffer>));
    this.queue = run.catch(() => undefined);
    return run;
  }

  writeStdin(payload: Uint8Array): Promise<void> {
    if (payload.length > this.maxWrite - 1) {
      return Promise.reject(new RangeError(`payload ${payload.length} > ${this.maxWrite - 1}`));
    }
    const b = new Uint8Array(payload.length + 1);
    b[0] = CMD_STDIN;
    b.set(payload, 1);
    return this.write(b);
  }

  startProgram(slot?: number): Promise<void> {
    return this.write(
      slot === undefined ? Uint8Array.of(CMD_START) : Uint8Array.of(CMD_START, slot),
    );
  }

  stopProgram(): Promise<void> {
    return this.write(Uint8Array.of(CMD_STOP));
  }

  disconnect(): void {
    this.char = undefined;
    this.device?.gatt?.disconnect();
  }
}
