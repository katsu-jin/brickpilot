import { describe, expect, it } from 'vitest';
import {
  CMD_START,
  CMD_STDIN,
  CMD_STOP,
  DEFAULT_MAX_WRITE,
  PYBRICKS_SERVICE,
  PybricksHub,
  STATUS,
  parseEvent,
} from '../src/core/ble/pybricks';
import { FakeBluetooth } from './fakeBluetooth';

async function connected(setup?: (bt: FakeBluetooth) => void) {
  const bt = new FakeBluetooth();
  setup?.(bt);
  const hub = new PybricksHub(bt.asBluetooth());
  await hub.requestAndConnect();
  return { bt, hub, cmd: bt.hub.cmd };
}

describe('parseEvent', () => {
  it('decodes stdout', () => {
    const ev = parseEvent(Uint8Array.of(1, 0x49, 0x0a));
    expect(ev).toEqual({ kind: 'stdout', bytes: Uint8Array.of(0x49, 0x0a) });
  });

  it('decodes status with and without the program id', () => {
    expect(parseEvent(Uint8Array.of(0, 0x40, 0x02, 0, 0))).toEqual({
      kind: 'status',
      status: { flags: STATUS.PROGRAM_RUNNING | STATUS.HOST_CONNECTED, programId: undefined },
    });
    expect(parseEvent(Uint8Array.of(0, 0x40, 0, 0, 0, 3))).toEqual({
      kind: 'status',
      status: { flags: STATUS.PROGRAM_RUNNING, programId: 3 },
    });
  });

  it('ignores empty, short and unknown events', () => {
    expect(parseEvent(new Uint8Array())).toBeNull();
    expect(parseEvent(Uint8Array.of(0, 1, 2))).toBeNull();
    expect(parseEvent(Uint8Array.of(2, 1, 2))).toBeNull(); // WRITE_APP_DATA: unused
  });
});

describe('PybricksHub', () => {
  it('is unsupported without navigator.bluetooth (node)', () => {
    expect(PybricksHub.isSupported()).toBe(false);
  });

  it('filters the chooser on the Pybricks service and reads caps + DIS', async () => {
    const { bt, hub } = await connected();
    expect(bt.lastOptions?.filters).toEqual([{ services: [PYBRICKS_SERVICE] }]);
    expect(hub.maxWrite).toBe(100);
    expect(hub.firmware).toBe('v4.1.1');
    expect(hub.profile).toBe('1.4.0');
    expect(hub.connected).toBe(true);
  });

  it('falls back to 20-byte writes when capabilities are unreadable', async () => {
    const { hub } = await connected((bt) => (bt.hub.maxCharSize = null));
    expect(hub.maxWrite).toBe(DEFAULT_MAX_WRITE);
  });

  it('frames stdin with the WRITE_STDIN opcode', async () => {
    const { hub, cmd } = await connected();
    await hub.writeStdin(new TextEncoder().encode('?\n'));
    expect(cmd.writes).toEqual([[CMD_STDIN, 0x3f, 0x0a]]);
  });

  it('rejects payloads over maxWrite - 1', async () => {
    const { hub, cmd } = await connected((bt) => (bt.hub.maxCharSize = 20));
    await expect(hub.writeStdin(new Uint8Array(20))).rejects.toThrow(RangeError);
    await hub.writeStdin(new Uint8Array(19));
    expect(cmd.writes).toHaveLength(1);
  });

  it('keeps exactly one write in flight, in order', async () => {
    const { hub, cmd } = await connected();
    const enc = new TextEncoder();
    await Promise.all(['a', 'b', 'c', 'd'].map((s) => hub.writeStdin(enc.encode(s))));
    expect(cmd.maxInFlight).toBe(1);
    expect(cmd.writes.map((w) => String.fromCharCode(w[1] ?? 0))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a failed write does not block the next one', async () => {
    const { hub, cmd } = await connected();
    cmd.failWrites = true;
    await expect(hub.writeStdin(Uint8Array.of(0x41))).rejects.toThrow('GATT write failed');
    cmd.failWrites = false;
    await expect(hub.writeStdin(Uint8Array.of(0x42))).resolves.toBeUndefined();
  });

  it('sends start (with optional slot) and stop', async () => {
    const { hub, cmd } = await connected();
    await hub.startProgram();
    await hub.startProgram(2);
    await hub.stopProgram();
    expect(cmd.writes).toEqual([[CMD_START], [CMD_START, 2], [CMD_STOP]]);
  });

  it('routes stdout and status notifications', async () => {
    const { hub, cmd } = await connected();
    const out: number[][] = [];
    const st: unknown[] = [];
    hub.onStdout = (b) => out.push(Array.from(b));
    hub.onStatus = (s) => st.push(s);
    cmd.notify([1, 0x4b, 0x0a]);
    cmd.notify([0, 0x40, 0, 0, 0, 0]);
    expect(out).toEqual([[0x4b, 0x0a]]);
    expect(st).toEqual([{ flags: STATUS.PROGRAM_RUNNING, programId: 0 }]);
  });

  it('reports a drop, refuses writes, then reconnects without the chooser', async () => {
    const { bt, hub } = await connected();
    let drops = 0;
    hub.onDisconnect = () => drops++;
    bt.hub.device.drop();
    expect(drops).toBe(1);
    expect(hub.connected).toBe(false);
    await expect(hub.writeStdin(Uint8Array.of(0x41))).rejects.toThrow('not connected');
    bt.cancel = true; // the chooser must not be needed
    await hub.reconnect();
    expect(bt.hub.connects).toBe(2);
    await expect(hub.writeStdin(Uint8Array.of(0x41))).resolves.toBeUndefined();
  });

  it('reconnect without a chosen device throws', async () => {
    await expect(new PybricksHub(new FakeBluetooth().asBluetooth()).reconnect()).rejects.toThrow(
      'no device',
    );
  });
});
