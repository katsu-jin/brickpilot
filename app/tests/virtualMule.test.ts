import { describe, expect, it } from 'vitest';
import { VirtualMule } from '../src/core/sim/virtualMule';
import { World, arena3m } from '../src/core/sim/world';
import { SimTransport } from '../src/core/transport/sim';

function harness(world = arena3m()) {
  const vm = new VirtualMule({ world, noise: 0 });
  const lines: string[] = [];
  const dec = new TextDecoder();
  vm.onOutput((b) => lines.push(...dec.decode(b).split('\n').filter(Boolean)));
  const send = (s: string) => vm.input(new TextEncoder().encode(s + '\n'));
  vm.hostConnected(true);
  return { vm, lines, send };
}

describe('VirtualMule', () => {
  it('drives forward along +x and turns clockwise with +t', () => {
    const { vm, send } = harness();
    send('D 50 0');
    for (let i = 0; i < 4; i++) {
      vm.advance(250);
      send('H');
    }
    expect(vm.pose.x).toBeGreaterThan(100);
    expect(Math.abs(vm.pose.y)).toBeLessThan(1);
    send('D 0 50');
    vm.advance(500);
    expect(vm.pose.h).toBeGreaterThan(20);
  });

  it('never drives through a wall, even with the guard off', () => {
    const { vm, send } = harness(new World().addArena(1500).addWall([300, -500], [300, 500]));
    send('C guard 0');
    send('D 100 0');
    for (let i = 0; i < 20; i++) {
      vm.advance(250);
      send('H');
    }
    expect(vm.pose.x).toBeLessThan(300 - 80);
    expect(vm.v).toBe(0);
  });

  it('host disconnect stops the drive and turns telemetry off', () => {
    const { vm, lines, send } = harness();
    send('C hz 10');
    send('D 50 0');
    vm.advance(200);
    vm.hostConnected(false);
    vm.advance(500);
    expect(vm.v).toBe(0);
    expect(vm.cfg.hz).toBe(0);
    const n = lines.length;
    vm.hostConnected(true);
    vm.advance(500);
    expect(lines.length).toBe(n);
  });

  it('low battery caps the speed at vmax 50 and sets B', () => {
    const { vm, lines, send } = harness();
    vm.bat = 7000;
    send('C vmax 100');
    send('C hz 10');
    send('D 100 0');
    vm.advance(240);
    send('H');
    vm.advance(240);
    send('H');
    vm.advance(240);
    expect(vm.v).toBeLessThanOrEqual(250);
    expect(lines.filter((l) => l.startsWith('T ')).pop()).toMatch(/ f=B$/);
  });

  it('answers bad and unknown behaviours like the hub', () => {
    const { vm, lines, send } = harness();
    send('A');
    send('A NOPE');
    send('L 101');
    send('J');
    send('G X');
    vm.advance(20);
    expect(lines.slice(1)).toEqual([
      'E ERR code=bad_args cmd=A',
      'E ERR code=bad_args cmd=A',
      'E ERR code=bad_args cmd=J',
      'E ERR code=bad_args cmd=G',
    ]);
  });

  it('plays the hub behind SimTransport, with a real-time loop', async () => {
    const vm = new VirtualMule().start();
    const t = new SimTransport(vm);
    const got: string[] = [];
    t.onBytes((b) => got.push(new TextDecoder().decode(b)));
    await t.connect();
    await t.send(new TextEncoder().encode('?\n'));
    await new Promise((r) => setTimeout(r, 60));
    vm.stop();
    expect(got.join('')).toMatch(/^I proto=1 build=MULE /m);
  });
});

describe('MULE geometry (sensor on the arm)', () => {
  it('the sensor face is 186 mm ahead at the low stop and ~203 mm at the top', async () => {
    const { distanceMount, armDeg } = await import('../src/core/sim/geometry');
    expect(distanceMount(0).x).toBeCloseTo(186);
    expect(distanceMount(0).h).toBeCloseTo(16.8);
    expect(distanceMount(45).x).toBeCloseTo(202.5, 0);
    expect(distanceMount(45).h).toBeCloseTo(111.4, 0);
    expect(armDeg(110)).toBe(45);
  });

  it('reads the wall from the arm-mounted sensor, low and raised', () => {
    const { vm, send } = harness();
    send('L 0');
    vm.advance(1500);
    expect(vm.d).toBe(Math.round(1500 - vm.sensorX()));
    expect(vm.sensorX()).toBeLessThan(190);
    send('L 100');
    vm.advance(1500);
    expect(vm.sensorX()).toBeGreaterThan(198);
    expect(vm.d).toBe(Math.round(1500 - vm.sensorX()));
  });

  it("the claw's cage stops it before the jaws reach a wall (guard off)", () => {
    const { vm, send } = harness(new World().addArena(1500).addWall([600, -500], [600, 500]));
    send('C guard 0');
    send('D 100 0');
    for (let i = 0; i < 20; i++) {
      vm.advance(250);
      send('H');
    }
    expect(vm.pose.x).toBeLessThan(600 - 220);
    expect(vm.pose.x).toBeGreaterThan(600 - 300);
  });
});
