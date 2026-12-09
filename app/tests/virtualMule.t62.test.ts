// T6.2: VirtualMule lift, claw, floor and behaviours, on the hub scenarios they mirror (08-TESTING §2).
import { describe, expect, it } from 'vitest';
import { VirtualMule } from '../src/core/sim/virtualMule';
import { type Crate, World, arena3m, demoWorld } from '../src/core/sim/world';

function harness(world: World = arena3m(), pose?: { x: number; y: number; h: number }) {
  const vm = new VirtualMule({ world, noise: 0, pose });
  const lines: string[] = [];
  const dec = new TextDecoder();
  vm.onOutput((b) => lines.push(...dec.decode(b).split('\n').filter(Boolean)));
  const send = (s: string) => vm.input(new TextEncoder().encode(s + '\n'));
  vm.hostConnected(true);
  /** Advance until a line matches (or ms pass); returns the line or null. */
  const until = (rx: RegExp, ms: number): string | null => {
    const from = lines.length;
    for (let t = 0; t < ms; t += 10) {
      vm.tick();
      const hit = lines.slice(from).find((l) => rx.test(l));
      if (hit) return hit;
    }
    return null;
  };
  const lastT = () => lines.filter((l) => l.startsWith('T ')).pop() ?? '';
  const num = (line: string, key: string) => Number(new RegExp(` ${key}=(-?\\d+)`).exec(line)?.[1]);
  return { vm, lines, send, until, lastT, num };
}

const crateAt = (x: number, y: number) => arena3m().addCrate(x, y);

describe('VirtualMule lift and claw (H-11, H-12)', () => {
  it('reports lift and claw in I, calibrated', () => {
    const { vm } = harness();
    expect(vm.identity()).toMatch(/ roles=left:A,right:B,lift:C,claw:D,dist:E,color:F /);
    expect(vm.identity()).toMatch(/ caps=drive,lift,claw,dist,color,imu cal=lift:ok,claw:ok$/);
  });

  it('L 50 lands at 47-53 %; jogging stops at the soft limits', () => {
    const { vm, send, lastT, num } = harness();
    send('C hz 20');
    send('L 50');
    vm.advance(1000);
    expect(num(lastT(), 'lp')).toBeGreaterThanOrEqual(47);
    expect(num(lastT(), 'lp')).toBeLessThanOrEqual(53);
    send('J 100');
    vm.advance(1500);
    expect(num(lastT(), 'lp')).toBe(100);
    expect(vm.lift.angle).toBeLessThan(vm.lift.top); // held at hi, off the hard stop
    expect(vm.lift.state).toBe('IDLE');
    send('J -100');
    vm.advance(1500);
    expect(num(lastT(), 'lp')).toBe(0);
    expect(vm.lift.angle).toBeGreaterThan(0);
  });

  it('G C on a crate: GRAB_OK, g=HOLD, the crate rides along; G O leaves it behind', () => {
    const w = crateAt(290, 0); // against the claw's cage
    const { vm, send, until, lastT } = harness(w);
    send('C hz 20');
    send('G C');
    expect(until(/^E GRAB/, 2000)).toBe('E GRAB_OK ga=55');
    vm.advance(100);
    expect(lastT()).toMatch(/ g=HOLD /);
    const crate = w.crates[0] as Crate;
    expect(crate.held).toBe(true);
    send('D 40 0'); // the guard ignores the held crate in the sensor's view
    for (let i = 0; i < 4; i++) {
      vm.advance(250);
      send('H');
    }
    send('D 0 0');
    vm.advance(300);
    expect(vm.pose.x).toBeGreaterThan(100);
    expect(crate.x).toBeCloseTo(290 + vm.pose.x, 0);
    send('G O');
    vm.advance(500);
    expect(crate.held).toBe(false);
    const left = crate.x;
    send('D -40 0');
    vm.advance(500);
    expect(crate.x).toBe(left);
  });

  it('G C on nothing: GRAB_EMPTY, g=CLOSED', () => {
    const { vm, send, until, lastT } = harness();
    send('C hz 20');
    send('G C');
    expect(until(/^E GRAB/, 2000)).toMatch(/^E GRAB_EMPTY ga=8\d$/);
    vm.advance(100);
    expect(lastT()).toMatch(/ g=CLOSED /);
  });

  it('a calibration cut short takes the lift away until the next CAL (H-13 shape)', () => {
    const { vm, lines, send, until } = harness();
    send('A CAL');
    expect(until(/^E CAL_START dev=lift$/, 100)).not.toBeNull();
    send('X');
    vm.advance(50);
    expect(lines).toContain('E CAL_FAIL dev=lift reason=aborted');
    expect(lines).toContain('E AUTO_FAIL name=CAL reason=aborted');
    expect(vm.identity()).toMatch(/ caps=drive,claw,dist,color,imu cal=lift:fail,claw:ok$/);
    send('L 50');
    send('A PICK');
    vm.advance(20);
    expect(lines.slice(-2)).toEqual([
      'E ERR code=missing_lift cmd=L',
      'E AUTO_FAIL name=PICK reason=missing_lift',
    ]);
    send('A CAL');
    expect(until(/^E AUTO_DONE name=CAL$/, 10000)).not.toBeNull();
    expect(lines.filter((l) => l.startsWith('E CAL_OK'))).toEqual([
      'E CAL_OK dev=lift range=110',
      'E CAL_OK dev=claw range=90',
    ]);
    expect(vm.identity()).toMatch(/ cal=lift:ok,claw:ok$/);
  });
});

describe('VirtualMule behaviours', () => {
  it('H-24: MOVE 1000 within 2 %, TURN 90 within 3°', () => {
    const { vm, send, until, num } = harness();
    send('A MOVE 1000');
    const mv = until(/^E AUTO_(DONE|FAIL) name=MOVE/, 30000) ?? '';
    expect(mv).toMatch(/^E AUTO_DONE name=MOVE dist=\d+$/);
    expect(Math.abs(num(mv, 'dist') - 1000)).toBeLessThanOrEqual(20);
    expect(Math.abs(vm.pose.x - 1000)).toBeLessThanOrEqual(20);
    send('A TURN 90');
    const tn = until(/^E AUTO_(DONE|FAIL) name=TURN/, 10000) ?? '';
    expect(tn).toMatch(/^E AUTO_DONE name=TURN ang=\d+$/);
    expect(Math.abs(num(tn, 'ang') - 90)).toBeLessThanOrEqual(3);
    vm.advance(200);
    expect(Math.abs(vm.pose.h - 90)).toBeLessThanOrEqual(3);
  });

  it('MOVE forward stops at the guard: blocked; bad args are bad_args', () => {
    const { lines, send, until } = harness(
      new World().addArena(1500).addWall([500, -500], [500, 500]),
    );
    send('A MOVE');
    send('A MOVE x');
    send('A MOVE 1000');
    expect(until(/^E AUTO_FAIL name=MOVE/, 10000)).toBe('E AUTO_FAIL name=MOVE reason=blocked');
    expect(lines.slice(1, 4)).toEqual([
      'E ERR code=bad_args cmd=A',
      'E ERR code=bad_args cmd=A',
      'E AUTO_START name=MOVE',
    ]);
  });

  it('H-16: PICK a crate 400 mm ahead: AUTO_DONE, g=HOLD, lp ≈ carry', () => {
    const { vm, send, until, lastT, num } = harness(crateAt(400, 0));
    send('C hz 10');
    send('A PICK');
    expect(until(/^E AUTO_(DONE|FAIL) name=PICK/, 25000)).toBe('E AUTO_DONE name=PICK');
    vm.advance(150);
    expect(lastT()).toMatch(/ m=MAN a=- /);
    expect(lastT()).toMatch(/ g=HOLD /);
    expect(Math.abs(num(lastT(), 'lp') - 35)).toBeLessThanOrEqual(2);
  });

  it('PICK reports its steps in T (m=AUTO a=PICK st=…)', () => {
    const { send, until } = harness(crateAt(400, 0));
    send('C hz 20');
    send('A PICK');
    expect(until(/^T .* m=AUTO a=PICK st=APPROACH /, 5000)).not.toBeNull();
    expect(until(/^T .* m=AUTO a=PICK st=LIFT /, 10000)).not.toBeNull();
  });

  it('H-17: PICK sweeps to a crate 30° right at 350 mm', () => {
    const r = (30 * Math.PI) / 180;
    const { vm, send, until } = harness(crateAt(350 * Math.cos(r), 350 * Math.sin(r)));
    // Start facing 60° left of it so LOOK misses and SWEEP must find it.
    vm.pose.h = -30;
    send('A PICK');
    expect(until(/^E AUTO_(DONE|FAIL) name=PICK/, 25000)).toBe('E AUTO_DONE name=PICK');
    expect(vm.world.crates[0]?.held).toBe(true);
  });

  it('H-18: PICK in an empty arena fails with nothing', () => {
    const { send, until } = harness();
    send('A PICK');
    expect(until(/^E AUTO_(DONE|FAIL) name=PICK/, 25000)).toBe(
      'E AUTO_FAIL name=PICK reason=nothing',
    );
  });

  it('H-19: a non-zero D mid-approach aborts PICK and drives by hand', () => {
    const { vm, send, until, lastT } = harness(crateAt(600, 0));
    send('C hz 20');
    send('A PICK');
    expect(until(/ st=APPROACH /, 5000)).not.toBeNull();
    send('D 0 0'); // a zero D does not take over
    vm.advance(50);
    expect(vm.mode).toBe('AUTO');
    send('D -40 0');
    expect(until(/^E AUTO_FAIL/, 100)).toBe('E AUTO_FAIL name=PICK reason=aborted');
    vm.advance(300);
    expect(lastT()).toMatch(/ m=MAN a=- v=-\d+ /);
  });

  it('X during a behaviour: AUTO_FAIL aborted, then ESTOP; A STOP also aborts', () => {
    const { vm, lines, send, until } = harness(crateAt(600, 0));
    send('A PICK');
    vm.advance(500);
    send('X');
    vm.advance(20);
    expect(lines.slice(-2)).toEqual(['E AUTO_FAIL name=PICK reason=aborted', 'E ESTOP src=app']);
    expect(vm.mode).toBe('ESTOP');
    send('A SCAN');
    vm.advance(200);
    send('A STOP');
    expect(until(/^E AUTO_FAIL/, 50)).toBe('E AUTO_FAIL name=SCAN reason=aborted');
    expect(vm.mode).toBe('MAN');
  });

  it('H-10: disconnect aborts a behaviour with keep=0; keep=1 lets it finish', () => {
    const a = harness(crateAt(400, 0));
    a.send('A PICK');
    a.vm.advance(300);
    a.vm.hostConnected(false);
    a.vm.advance(50);
    expect(a.vm.mode).toBe('MAN');
    expect(a.vm.beh).toBeNull();

    const b = harness(crateAt(400, 0));
    b.send('C keep 1');
    b.send('A PICK');
    b.vm.advance(300);
    b.vm.hostConnected(false);
    b.vm.advance(15000);
    expect(b.vm.claw.state).toBe('HOLD');
    expect(b.vm.world.crates[0]?.held).toBe(true);
  });

  it('H-20: LINE follows the demo loop and stops on green; on white it is lost', () => {
    // On the loop's right-hand side, heading +y, the colour sensor (32 mm left) on the line's left edge.
    const { send, until } = harness(demoWorld(), { x: 1010 - 32, y: -300, h: 90 });
    send('A LINE');
    expect(until(/^E AUTO_(DONE|FAIL) name=LINE/, 60000)).toBe(
      'E AUTO_DONE name=LINE reason=color',
    );

    const off = harness(arena3m());
    off.send('A LINE');
    expect(off.until(/^E AUTO_(DONE|FAIL) name=LINE/, 3000)).toBe(
      'E AUTO_FAIL name=LINE reason=lost',
    );
  });

  it('H-21: SCAN streams ≥ 150 R samples over 360° and finds the nearest object', () => {
    const { vm, lines, send, until, num } = harness(crateAt(400, 300));
    send('A SCAN');
    const done = until(/^E AUTO_(DONE|FAIL) name=SCAN/, 12000) ?? '';
    expect(done).toMatch(/^E AUTO_DONE name=SCAN min_h=-?\d+ min_d=\d+$/);
    const r = lines.filter((l) => l.startsWith('R '));
    expect(r.length).toBeGreaterThanOrEqual(150);
    expect(r[0]).toMatch(/^R h=-?\d+ d=-?\d+$/);
    const hs = new Set(r.map((l) => Math.floor((num(l, 'h') + 180) / 30)));
    expect(hs.size).toBe(12); // every 30° sector
    const trueH = (Math.atan2(300, 400) * 180) / Math.PI;
    expect(Math.abs(num(done, 'min_h') - trueH)).toBeLessThanOrEqual(10);
    expect(Math.abs(vm.pose.h - 360)).toBeLessThanOrEqual(3);
  });

  it('H-22: HOME after a ~3 m wander ends within 50 mm of the origin, facing 0', () => {
    const { vm, send, until, num } = harness();
    const legs: [string, number][] = [
      ['D 60 0', 1500],
      ['D 0 60', 600],
      ['D 60 15', 2000],
      ['D 0 -60', 900],
      ['D 50 0', 1500],
      ['D 0 60', 500],
      ['D 60 -10', 1500],
    ];
    for (const [cmd, ms] of legs) {
      send(cmd);
      for (let t = 0; t < ms; t += 250) {
        vm.advance(250);
        send('H');
      }
    }
    send('D 0 0');
    vm.advance(300);
    expect(Math.hypot(vm.pose.x, vm.pose.y)).toBeGreaterThan(700);
    send('A HOME');
    const done = until(/^E AUTO_(DONE|FAIL) name=HOME/, 30000) ?? '';
    expect(done).toMatch(/^E AUTO_DONE name=HOME err=\d+$/);
    expect(num(done, 'err')).toBeLessThanOrEqual(50);
    expect(Math.hypot(vm.pose.x, vm.pose.y)).toBeLessThanOrEqual(50);
    vm.advance(200);
    expect(Math.abs((((vm.pose.h % 360) + 540) % 360) - 180)).toBeLessThanOrEqual(3);
  });

  it('HOME uses odometry: after Z it goes back to where Z was sent', () => {
    const { vm, send, until } = harness();
    send('A MOVE 500');
    until(/^E AUTO_DONE name=MOVE/, 10000);
    send('Z');
    send('A MOVE 400');
    until(/^E AUTO_DONE name=MOVE/, 10000);
    send('A HOME');
    expect(until(/^E AUTO_DONE name=HOME/, 30000)).not.toBeNull();
    expect(Math.abs(vm.pose.x - 500)).toBeLessThanOrEqual(50);
  });

  it('H-23: FETCH a crate 500 mm ahead: back near the origin, the crate set down there', () => {
    const w = crateAt(500, 0);
    const { vm, send, until, lastT } = harness(w);
    send('C hz 10');
    send('A FETCH');
    expect(until(/ a=FETCH st=APPROACH /, 5000)).not.toBeNull();
    expect(until(/^E AUTO_(DONE|FAIL) name=FETCH/, 63000)).toBe('E AUTO_DONE name=FETCH');
    vm.advance(150);
    expect(lastT()).toMatch(/ g=OPEN /);
    const c = w.crates[0] as Crate;
    expect(c.held).toBe(false);
    expect(Math.hypot(vm.pose.x, vm.pose.y)).toBeLessThanOrEqual(200);
    expect(Math.hypot(c.x, c.y)).toBeLessThanOrEqual(300);
  });

  it('Demo world, with sensor noise: PICK from the start pose finds the nearby crate', () => {
    const vm = new VirtualMule();
    const lines: string[] = [];
    vm.onOutput((b) => lines.push(...new TextDecoder().decode(b).split('\n').filter(Boolean)));
    vm.hostConnected(true);
    vm.input(new TextEncoder().encode('A PICK\n'));
    vm.advance(25000);
    expect(lines).toContain('E AUTO_DONE name=PICK');
  });

  it('DROP lowers, opens, backs off 120 mm and raises to 10 %', () => {
    const w = crateAt(290, 0);
    const { vm, send, until, lastT, num } = harness(w);
    send('C hz 20');
    send('G C');
    until(/^E GRAB_OK/, 2000);
    send('L 35');
    vm.advance(500);
    send('A DROP');
    expect(until(/^E AUTO_(DONE|FAIL) name=DROP/, 8000)).toBe('E AUTO_DONE name=DROP');
    vm.advance(100);
    expect(w.crates[0]?.held).toBe(false);
    expect(vm.pose.x).toBeLessThan(-100);
    expect(Math.abs(num(lastT(), 'lp') - 10)).toBeLessThanOrEqual(2);
  });
});
