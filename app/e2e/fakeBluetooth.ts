import type { Page } from '@playwright/test';

// Fake Web Bluetooth bridge (08-TESTING §5, E-05). Defines navigator.bluetooth with the subset
// PybricksHub uses (04-APP §11) and forwards every GATT write, raw, over a WebSocket to
// tools/hubsim/server.py, which runs the real hub program. Server frames come back as
// notifications on the command/event characteristic.

export const HUBSIM_PORT = 8779;
export const HUBSIM = `http://127.0.0.1:${HUBSIM_PORT}`;

export interface FakeBleOptions {
  /** One simulated hub per id: give each test its own. */
  hubId: string;
  /** The hub program, by build: `echo` runs hub/dist/echo.py (T8.4). Default: the server's (mule). */
  program?: string;
  /** Hub capabilities' max write size (the page URL's `?maxWrite=` overrides it). */
  maxWrite?: number;
  /** How long a write-with-response takes: about one BLE connection interval. While it is in
   *  flight the app queues the next commands, which is what makes it pack them. */
  writeMs?: number;
}

/** The test hooks the fake puts on `window.__fakeBle`. */
export interface FakeBleHooks {
  /** Close the socket like a radio drop, and refuse reconnects until `restore()`. */
  drop(): void;
  restore(): void;
  /** Largest GATT write the app made. */
  maxWriteSeen: number;
  writes: number;
}

export async function installFakeBluetooth(page: Page, opts: FakeBleOptions): Promise<void> {
  await page.addInitScript(fakeBluetooth, {
    url:
      `ws://127.0.0.1:${HUBSIM_PORT}/hub/${encodeURIComponent(opts.hubId)}` +
      (opts.program ? `?program=${encodeURIComponent(opts.program)}` : ''),
    maxWrite: opts.maxWrite ?? 20,
    writeMs: opts.writeMs ?? 15,
  });
}

/** Runs in the page (serialised by addInitScript): everything it needs must be inside. */
function fakeBluetooth(cfg: { url: string; maxWrite: number; writeMs: number }): void {
  const SERVICE = 'c5f50001-8280-46da-89f4-6d8051e4aeef';
  const CMD_EVT = 'c5f50002-8280-46da-89f4-6d8051e4aeef';
  const CAPS = 'c5f50003-8280-46da-89f4-6d8051e4aeef';
  const q = new URLSearchParams(location.search).get('maxWrite');
  const maxWrite = q ? Number(q) : cfg.maxWrite;
  const gattError = (msg: string, name = 'NetworkError') => new DOMException(msg, name);

  let ws: WebSocket | null = null;
  let blocked = false;
  const hooks: FakeBleHooks = {
    drop() {
      blocked = true;
      ws?.close();
    },
    restore() {
      blocked = false;
    },
    maxWriteSeen: 0,
    writes: 0,
  };

  class Characteristic extends EventTarget {
    value: DataView | null = null;
    constructor(readonly uuid: string) {
      super();
    }
    startNotifications() {
      return Promise.resolve(this);
    }
    readValue(): Promise<DataView> {
      if (this.uuid !== CAPS) return Promise.reject(gattError('not readable', 'NotSupportedError'));
      // u16 max_char_size, u32 flags, u32 max program size (09-REFERENCE).
      const dv = new DataView(new ArrayBuffer(10));
      dv.setUint16(0, maxWrite, true);
      dv.setUint32(6, 32 * 1024, true);
      return Promise.resolve(dv);
    }
    writeValueWithResponse(data: BufferSource): Promise<void> {
      const sock = ws;
      if (!sock || sock.readyState !== WebSocket.OPEN) {
        return Promise.reject(gattError('GATT Server is disconnected.'));
      }
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      if (bytes.length > maxWrite) {
        return Promise.reject(gattError('write longer than the MTU', 'InvalidModificationError'));
      }
      hooks.writes++;
      hooks.maxWriteSeen = Math.max(hooks.maxWriteSeen, bytes.length);
      sock.send(bytes.slice());
      return new Promise((resolve) => setTimeout(resolve, cfg.writeMs));
    }
  }

  const cmd = new Characteristic(CMD_EVT);
  const caps = new Characteristic(CAPS);
  const service = {
    uuid: SERVICE,
    getCharacteristic: (uuid: string) =>
      uuid === CMD_EVT
        ? Promise.resolve(cmd)
        : uuid === CAPS
          ? Promise.resolve(caps)
          : Promise.reject(gattError('no characteristic', 'NotFoundError')),
  };

  const device = new EventTarget() as EventTarget & { id: string; name: string; gatt: unknown };
  interface FakeGatt {
    connected: boolean;
    connect(): Promise<FakeGatt>;
  }
  const gatt = {
    device,
    connected: false,
    getPrimaryService: (uuid: string) =>
      uuid === SERVICE
        ? Promise.resolve(service)
        : Promise.reject(gattError('no service', 'NotFoundError')), // device_information: optional
    connect(): Promise<FakeGatt> {
      if (blocked) return Promise.reject(gattError('Connection failed for unknown reason.'));
      if (gatt.connected) return Promise.resolve(gatt);
      return new Promise((resolve, reject) => {
        const sock = new WebSocket(cfg.url);
        sock.binaryType = 'arraybuffer';
        sock.onopen = () => {
          ws = sock;
          gatt.connected = true;
          resolve(gatt);
        };
        sock.onerror = () => reject(gattError('hubsim unreachable'));
        sock.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
          cmd.value = new DataView(ev.data);
          cmd.dispatchEvent(new Event('characteristicvaluechanged'));
        };
        sock.onclose = () => {
          if (ws !== sock) return;
          ws = null;
          gatt.connected = false;
          device.dispatchEvent(new Event('gattserverdisconnected'));
        };
      });
    },
    disconnect() {
      ws?.close();
    },
  };
  Object.assign(device, { id: 'fake-mule', name: 'MULE', gatt });

  Object.defineProperty(navigator, 'bluetooth', {
    configurable: true,
    value: {
      requestDevice: () => Promise.resolve(device),
      getAvailability: () => Promise.resolve(true),
    },
  });
  (window as unknown as { __fakeBle: FakeBleHooks }).__fakeBle = hooks;
}
