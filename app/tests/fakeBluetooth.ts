// In-memory Web Bluetooth stand-in for unit tests: one Pybricks hub.
import { PYBRICKS_CAPS, PYBRICKS_CMD_EVT, PYBRICKS_SERVICE } from '../src/core/ble/pybricks';

export class FakeCmdChar extends EventTarget {
  value?: DataView;
  writes: number[][] = [];
  inFlight = 0;
  maxInFlight = 0;
  writeDelayMs = 1;
  failWrites = false;

  async startNotifications(): Promise<this> {
    return this;
  }

  writeValueWithResponse(b: Uint8Array): Promise<void> {
    this.writes.push(Array.from(b));
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    return new Promise((res, rej) =>
      setTimeout(() => {
        this.inFlight--;
        if (this.failWrites) rej(new Error('GATT write failed'));
        else res();
      }, this.writeDelayMs),
    );
  }

  /** Hub → app notification. */
  notify(bytes: number[]): void {
    this.value = new DataView(Uint8Array.from(bytes).buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

export class FakeHub {
  cmd = new FakeCmdChar();
  maxCharSize: number | null = 100; // null = capabilities unreadable
  firmware = 'v4.1.1';
  connects = 0;
  failConnect = false;
  device: FakeDevice;

  constructor() {
    this.device = new FakeDevice(this);
  }

  private service = {
    getCharacteristic: async (uuid: string) => {
      if (uuid === PYBRICKS_CMD_EVT) return this.cmd;
      if (uuid === PYBRICKS_CAPS && this.maxCharSize !== null) {
        const dv = new DataView(new ArrayBuffer(10));
        dv.setUint16(0, this.maxCharSize, true);
        return { readValue: async () => dv };
      }
      throw new Error(`no characteristic ${uuid}`);
    },
  };

  private dis = {
    getCharacteristic: async (name: string) => ({
      readValue: async () =>
        new DataView(
          new TextEncoder().encode(name === 'firmware_revision_string' ? this.firmware : '1.4.0')
            .buffer,
        ),
    }),
  };

  server = {
    getPrimaryService: async (uuid: string) => {
      if (uuid === PYBRICKS_SERVICE) return this.service;
      if (uuid === 'device_information') return this.dis;
      throw new Error(`no service ${uuid}`);
    },
  };
}

export class FakeDevice extends EventTarget {
  connected = false;
  constructor(private hub: FakeHub) {
    super();
  }
  gatt = {
    connect: async () => {
      if (this.hub.failConnect) throw new Error('GATT connect failed');
      this.hub.connects++;
      this.connected = true;
      return this.hub.server;
    },
    disconnect: () => this.drop(),
  };
  /** Link drops (out of range, hub off, or gatt.disconnect()). */
  drop(): void {
    if (!this.connected) return;
    this.connected = false;
    this.dispatchEvent(new Event('gattserverdisconnected'));
  }
}

export class FakeBluetooth {
  lastOptions?: { filters?: BluetoothLEScanFilter[]; optionalServices?: BluetoothServiceUUID[] };
  cancel = false;
  constructor(public hub = new FakeHub()) {}
  async requestDevice(opts: RequestDeviceOptions): Promise<FakeDevice> {
    this.lastOptions = opts;
    if (this.cancel)
      throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
    return this.hub.device;
  }
  asBluetooth(): Bluetooth {
    return this as unknown as Bluetooth;
  }
}
