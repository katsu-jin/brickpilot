import { describe, expect, it } from 'vitest';
import { CMD_STDIN, PybricksHub, STATUS } from '../src/core/ble/pybricks';
import { SimTransport, type SimDevice } from '../src/core/transport/sim';
import type { LinkState } from '../src/core/transport/types';
import { WebBluetoothTransport } from '../src/core/transport/webBluetooth';
import { FakeBluetooth } from './fakeBluetooth';

const enc = new TextEncoder();
const dec = new TextDecoder();

function ble() {
  const bt = new FakeBluetooth();
  const t = new WebBluetoothTransport(new PybricksHub(bt.asBluetooth()));
  const states: LinkState[] = [];
  t.onState((s) => states.push(s));
  return { bt, t, states };
}

describe('WebBluetoothTransport', () => {
  it('connects, exposes maxPayload and frames sends', async () => {
    const { bt, t, states } = ble();
    expect(t.kind).toBe('ble');
    await t.connect();
    expect(states).toEqual(['connecting', 'connected']);
    expect(t.maxPayload).toBe(99);
    await t.send(enc.encode('X\n'));
    expect(bt.hub.cmd.writes).toEqual([[CMD_STDIN, 0x58, 0x0a]]);
  });

  it('forwards stdout bytes and status to every listener', async () => {
    const { bt, t } = ble();
    const a: string[] = [];
    const b: string[] = [];
    const st: [number, number | undefined][] = [];
    t.onBytes((x) => a.push(dec.decode(x)));
    t.onBytes((x) => b.push(dec.decode(x)));
    t.onStatus((f, p) => st.push([f, p]));
    await t.connect();
    bt.hub.cmd.notify([1, ...enc.encode('E READY\n')]);
    bt.hub.cmd.notify([0, 0x40, 0, 0, 0, 0]);
    expect(a).toEqual(['E READY\n']);
    expect(b).toEqual(a);
    expect(st).toEqual([[STATUS.PROGRAM_RUNNING, 0]]);
  });

  it('a cancelled chooser goes back to idle', async () => {
    const { bt, t, states } = ble();
    bt.cancel = true;
    await expect(t.connect()).rejects.toThrow();
    expect(states).toEqual(['connecting', 'idle']);
  });

  it('a GATT failure is an error', async () => {
    const { bt, t } = ble();
    bt.hub.failConnect = true;
    await expect(t.connect()).rejects.toThrow('GATT connect failed');
    expect(t.state).toBe('error');
  });

  it('an unexpected drop is lost; connect() then reconnects to the same hub', async () => {
    const { bt, t, states } = ble();
    await t.connect();
    bt.hub.device.drop();
    expect(t.state).toBe('lost');
    await expect(t.send(enc.encode('D 30 0\n'))).rejects.toThrow('not connected');
    bt.cancel = true; // no chooser on reconnect
    await t.connect();
    expect(states).toEqual(['connecting', 'connected', 'lost', 'connecting', 'connected']);
  });

  it('a failed reconnect stays lost so the session can retry', async () => {
    const { bt, t } = ble();
    await t.connect();
    bt.hub.device.drop();
    bt.hub.failConnect = true;
    await expect(t.connect()).rejects.toThrow();
    expect(t.state).toBe('lost');
  });

  it('disconnect() is idle, not lost', async () => {
    const { t, states } = ble();
    await t.connect();
    await t.disconnect();
    expect(states).toEqual(['connecting', 'connected', 'idle']);
  });
});

class EchoDevice implements SimDevice {
  got: string[] = [];
  host: boolean[] = [];
  private out: (b: Uint8Array) => void = () => {};
  input(b: Uint8Array) {
    this.got.push(dec.decode(b));
    this.out(enc.encode('# ' + dec.decode(b)));
  }
  onOutput(cb: (b: Uint8Array) => void) {
    this.out = cb;
  }
  hostConnected(c: boolean) {
    this.host.push(c);
  }
}

describe('SimTransport', () => {
  it('connects with a running program and round-trips bytes', async () => {
    const dev = new EchoDevice();
    const t = new SimTransport(dev, { latencyMs: 1 });
    const flags: number[] = [];
    const got: string[] = [];
    t.onStatus((f) => flags.push(f));
    t.onBytes((b) => got.push(dec.decode(b)));
    expect(t.kind).toBe('sim');
    expect(t.maxPayload).toBe(512);
    await t.connect();
    expect((flags[0] ?? 0) & STATUS.PROGRAM_RUNNING).toBeTruthy();
    expect(dev.host).toEqual([true]);
    await t.send(enc.encode('?\n'));
    await new Promise((r) => setTimeout(r, 5));
    expect(dev.got).toEqual(['?\n']);
    expect(got).toEqual(['# ?\n']);
  });

  it('refuses sends when not connected or over maxPayload', async () => {
    const t = new SimTransport(new EchoDevice());
    await expect(t.send(enc.encode('?\n'))).rejects.toThrow('not connected');
    await t.connect();
    await expect(t.send(new Uint8Array(513))).rejects.toThrow(RangeError);
  });

  it('drop() is lost, tells the device, and blocks stdout until reconnect', async () => {
    const dev = new EchoDevice();
    const t = new SimTransport(dev);
    const got: string[] = [];
    t.onBytes((b) => got.push(dec.decode(b)));
    await t.connect();
    t.drop();
    expect(t.state).toBe('lost');
    expect(dev.host).toEqual([true, false]);
    dev.input(enc.encode('late\n')); // the device still talks; the app must not hear it
    await Promise.resolve();
    expect(got).toEqual([]);
    await t.connect();
    expect(t.state).toBe('connected');
    await t.disconnect();
    expect(t.state).toBe('idle');
  });

  it('start/stop program are no-ops', async () => {
    const t = new SimTransport(new EchoDevice());
    await expect(t.startProgram()).resolves.toBeUndefined();
    await expect(t.stopProgram()).resolves.toBeUndefined();
  });
});
