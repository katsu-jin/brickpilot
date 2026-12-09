import { describe, expect, it } from 'vitest';
import { arenaPlan, clipRect, distanceRay, RAY_MAX_MM, wallBand } from '../src/core/scene/arena';
import { camSettled, CHASE, chaseView, easeFocus, easeYaw, wrap } from '../src/core/scene/chase';
import {
  CASTOR_AHEAD_MM,
  CASTOR_SIDE_MM,
  pointRoll,
  RollState,
  TRACK_MM,
  WHEEL_RADIUS_MM,
  wheelTravel,
} from '../src/core/scene/motion';
import {
  ahead,
  ARM_HIGH_DEG,
  ARM_LOW_DEG,
  armDeg,
  JAW_CLOSED_DEG,
  JAW_OPEN_DEG,
  jawDeg,
  scenePose,
  type SceneSource,
} from '../src/core/scene/pose';
import { CLAW_TOP_DEG, LIFT_TOP_DEG } from '../src/core/sim/actuators';
import { VirtualMule } from '../src/core/sim/virtualMule';
import { distanceMount } from '../src/core/sim/geometry';

const SENSOR_X_MM = distanceMount(0).x;
import { arena3m } from '../src/core/sim/world';

const src = (x: number, y: number, h: number, lift = 0, claw = 0): SceneSource => ({
  v: 0,
  world: arena3m(),
  pose: { x, y, h },
  lift: { angle: lift },
  claw: { angle: claw },
});

describe('scene pose', () => {
  it('maps sim x/y to scene X/Z and a clockwise heading to a negative yaw', () => {
    const p = scenePose(src(100, -50, 90));
    expect(p.x).toBe(100);
    expect(p.z).toBe(-50);
    expect(p.yaw).toBeCloseTo(-Math.PI / 2);
  });

  it('ahead() follows the sim heading: 0° → +X, 90° (clockwise) → +Z (the sim y, right)', () => {
    const a = ahead(scenePose(src(0, 0, 0)), 100);
    expect(a[0]).toBeCloseTo(100);
    expect(a[1]).toBeCloseTo(0);
    const b = ahead(scenePose(src(0, 0, 90)), 100);
    expect(b[0]).toBeCloseTo(0);
    expect(b[1]).toBeCloseTo(100);
    const c = ahead(scenePose(src(0, 0, 180)), 100);
    expect(c[0]).toBeCloseTo(-100);
  });

  it('lift motor stops map to the arm ends, clamped', () => {
    expect(armDeg(0)).toBe(ARM_LOW_DEG);
    expect(armDeg(LIFT_TOP_DEG)).toBe(ARM_HIGH_DEG);
    expect(armDeg(-20)).toBe(ARM_LOW_DEG);
    expect(armDeg(500)).toBe(ARM_HIGH_DEG);
    expect(armDeg(LIFT_TOP_DEG / 2)).toBeCloseTo((ARM_LOW_DEG + ARM_HIGH_DEG) / 2);
  });

  it('claw motor 0 is open, the top stop is closed', () => {
    expect(jawDeg(0)).toBe(JAW_OPEN_DEG);
    expect(jawDeg(CLAW_TOP_DEG)).toBeCloseTo(JAW_CLOSED_DEG);
    expect(jawDeg(CLAW_TOP_DEG / 2)).toBeLessThan(JAW_OPEN_DEG);
  });

  it('VirtualMule is a SceneSource as it is', () => {
    const m = new VirtualMule();
    const p = scenePose(m);
    expect(p.x).toBe(0);
    expect(p.jaw).toBeGreaterThan(JAW_OPEN_DEG - 3); // parked at the open stop's margin
    m.stop();
  });
});

describe('arena plan', () => {
  const guard = { on: true, stop: 120, slow: 350 };

  it('bands each wall of the 3 m arena, clipped inside the walls', () => {
    const plan = arenaPlan(arena3m(), guard);
    expect(plan.bounds).toEqual([-1500, -1500, 1500, 1500]);
    expect(plan.walls).toHaveLength(4);
    expect(plan.stop).toHaveLength(4);
    expect(plan.slow).toHaveLength(4);
    for (const poly of [...plan.stop, ...plan.slow])
      for (const [x, z] of poly) {
        expect(Math.abs(x)).toBeLessThanOrEqual(1500 + 1e-9);
        expect(Math.abs(z)).toBeLessThanOrEqual(1500 + 1e-9);
      }
    // The +x wall's stop band reaches 120 mm in from the wall.
    const east = plan.stop.find((p) => p.every(([x]) => x >= 1500 - 120 - 1e-9));
    expect(east).toBeDefined();
    expect(Math.min(...(east ?? []).map(([x]) => x))).toBeCloseTo(1380);
  });

  it('the red stop edge is only the inner square, 120 mm in, its corners meeting', () => {
    const plan = arenaPlan(arena3m(), guard);
    let total = 0;
    for (const [a, b] of plan.stopEdge) {
      total += Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (const [x, z] of [a, b]) expect(Math.max(Math.abs(x), Math.abs(z))).toBeCloseTo(1380, 1);
    }
    expect(total).toBeCloseTo(4 * 2760, -1);
  });

  it('no bands with the guard off', () => {
    const plan = arenaPlan(arena3m(), { ...guard, on: false });
    expect(plan.stopEdge).toEqual([]);
    expect(plan.stop).toEqual([]);
    expect(plan.slow).toEqual([]);
  });

  it('wallBand is a rectangle w either side, ends extended by w', () => {
    const b = wallBand([0, 0], [100, 0], 10);
    const xs = b.map(([x]) => x);
    const zs = b.map(([, z]) => z);
    expect(Math.min(...xs)).toBe(-10);
    expect(Math.max(...xs)).toBe(110);
    expect(Math.min(...zs)).toBe(-10);
    expect(Math.max(...zs)).toBe(10);
  });

  it('clipRect cuts a square to the rectangle', () => {
    const c = clipRect(
      [
        [-10, -10],
        [10, -10],
        [10, 10],
        [-10, 10],
      ],
      [0, 0, 100, 100],
    );
    const xs = c.map(([x]) => x);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(10);
  });
});

describe('distance ray', () => {
  it('from the sensor straight to the far wall', () => {
    const p = scenePose(src(0, 0, 0));
    const r = distanceRay(arena3m(), p);
    expect(r.hit).toBe(true);
    expect(r.from[0]).toBeCloseTo(SENSOR_X_MM);
    expect(r.h).toBeCloseTo(16.8);
    expect(r.to[0]).toBeCloseTo(1500);
    expect(r.to[1]).toBeCloseTo(0);
  });

  it('heading 90° (clockwise) hits the +Z wall', () => {
    const r = distanceRay(arena3m(), scenePose(src(0, 0, 90)));
    expect(r.to[1]).toBeCloseTo(1500);
  });

  it('no wall → drawn to the sensor range', () => {
    const p = scenePose({ ...src(0, 0, 0), world: arena3m() });
    const open = { ...arena3m(), raycast: () => null } as unknown as SceneSource['world'];
    const r = distanceRay(open, p);
    expect(r.hit).toBe(false);
    expect(r.to[0]).toBeCloseTo(SENSOR_X_MM + RAY_MAX_MM);
  });
});

describe('chase camera', () => {
  it('sits behind and above, looking ahead of the robot', () => {
    const v = chaseView(scenePose(src(0, 0, 0)));
    expect(v.eye[0]).toBeLessThan(0);
    expect(v.eye[1]).toBeGreaterThan(0);
    expect(v.target[0]).toBeGreaterThan(0);
    const turned = chaseView(scenePose(src(0, 0, 90)));
    expect(turned.eye[2]).toBeLessThan(0); // facing +Z, the camera is on −Z
    expect(turned.eye[0]).toBeCloseTo(-CHASE.side); // and to the robot's right (−X)
  });

  it('the eye sits to the robot right, the target on its centreline', () => {
    const v = chaseView(scenePose(src(0, 0, 0)));
    expect(v.eye[2]).toBeCloseTo(CHASE.side); // facing +X, right is +Z
    expect(v.target[2]).toBeCloseTo(0);
  });

  it('eases the short way round and settles', () => {
    expect(wrap(3 * Math.PI)).toBeCloseTo(Math.PI);
    let cam = 3; // just under π
    const want = -3; // just over −π: 0.28 rad away, the short way
    cam = easeYaw(cam, want, 16);
    expect(cam).toBeGreaterThan(3);
    for (let i = 0; i < 200; i++) cam = easeYaw(cam, want, 16);
    expect(wrap(cam - want)).toBeCloseTo(0, 3);
  });

  it('follows the arm up: at Lift High the look point and eye rise, the eye backs off', () => {
    const low = chaseView(scenePose(src(0, 0, 0, 0)));
    const high = chaseView(scenePose(src(0, 0, 0, LIFT_TOP_DEG)));
    expect(high.target[1]).toBeCloseTo(CHASE.lookHigh + CHASE.raise.lookHigh);
    expect(high.eye[1]).toBeGreaterThan(low.eye[1]);
    expect(high.eye[0]).toBeLessThan(low.eye[0]); // further behind (facing +X)
    // at the low stop the view does not move
    expect(low.target[1]).toBe(CHASE.lookHigh);
  });

  it('claw focus brings the eye forward, right and lower, and looks further ahead at the claw', () => {
    const p = scenePose(src(0, 0, 0));
    const rest = chaseView(p, p.yaw, 0);
    const near = chaseView(p, p.yaw, 1);
    expect(near.eye[1]).toBeLessThan(rest.eye[1]);
    expect(near.eye[2]).toBeGreaterThan(rest.eye[2]); // facing +X, right is +Z
    expect(near.eye[0]).toBeGreaterThan(rest.eye[0]); // forward
    expect(near.target[0]).toBeGreaterThan(rest.target[0]);
    expect(near.target[2]).toBeCloseTo(0); // still on the centreline
  });

  it('focus eases in while the jaws move and back out after', () => {
    let f = 0;
    for (let i = 0; i < 120; i++) f = easeFocus(f, true, 16);
    expect(f).toBeGreaterThan(0.99);
    f = easeFocus(f, false, 16);
    expect(f).toBeLessThan(1);
    for (let i = 0; i < 120; i++) f = easeFocus(f, false, 16);
    expect(f).toBeLessThan(0.01);
  });
});

describe('rolling parts', () => {
  const at = (x: number, y: number, h: number) => scenePose(src(x, y, h));

  it('drive straight: both wheels turn forward by travel / radius', () => {
    const r = new RollState();
    r.step(at(0, 0, 0), 0, 16);
    r.step(at(100, 0, 0), 0, 16);
    expect(r.left).toBeCloseTo(100 / WHEEL_RADIUS_MM);
    expect(r.right).toBeCloseTo(100 / WHEEL_RADIUS_MM);
    // reversing at any heading turns them back
    const b = new RollState();
    b.step(at(0, 0, 90), 0, 16);
    b.step(at(0, -50, 90), 0, 16);
    expect(b.left).toBeCloseTo(-50 / WHEEL_RADIUS_MM);
    expect(b.right).toBeCloseTo(b.left);
  });

  it('spin in place: the wheels turn opposite ways; clockwise drives the left wheel forward', () => {
    const r = new RollState();
    r.step(at(0, 0, 0), 0, 16);
    r.step(at(0, 0, 30), 0, 16); // 30° clockwise (a right turn)
    const arc = ((30 * Math.PI) / 180) * (TRACK_MM / 2);
    expect(r.left).toBeCloseTo(arc / WHEEL_RADIUS_MM);
    expect(r.right).toBeCloseTo(-arc / WHEEL_RADIUS_MM);
  });

  it('a turn across ±180° takes the short way', () => {
    const w = wheelTravel(at(0, 0, 179), at(0, 0, -179));
    expect(w.dYaw).toBeCloseTo((-2 * Math.PI) / 180); // 2° more clockwise
  });

  it('stalled or reset: no wheel turn', () => {
    const r = new RollState();
    r.step(at(0, 0, 0), 0, 16);
    r.step(at(0, 0, 0), 300, 16); // bumped: the sim holds the pose
    expect(r.left).toBe(0);
    r.step(at(1000, 0, 0), 0, 16); // a new Demo jumps the pose
    expect(r.left).toBe(0);
  });

  it('the castor balls roll with the robot and swing on a turn', () => {
    const r = new RollState();
    r.step(at(0, 0, 0), 0, 16);
    r.step(at(10, 0, 0), 0, 16);
    const right = pointRoll(r.ds, r.dYaw, CASTOR_AHEAD_MM, CASTOR_SIDE_MM);
    expect(right.fwd).toBeCloseTo(10);
    expect(right.right).toBeCloseTo(0);
    r.step(at(10, 0, -10), 0, 16); // a left turn (yaw +10°)
    const turn = (10 * Math.PI) / 180;
    const rb = pointRoll(r.ds, r.dYaw, CASTOR_AHEAD_MM, CASTOR_SIDE_MM);
    const lb = pointRoll(r.ds, r.dYaw, CASTOR_AHEAD_MM, -CASTOR_SIDE_MM);
    expect(rb.right).toBeCloseTo(-turn * CASTOR_AHEAD_MM); // the nose swings left
    expect(rb.fwd).toBeCloseTo(turn * CASTOR_SIDE_MM); // the right ball moves forward
    expect(lb.fwd).toBeCloseTo(-turn * CASTOR_SIDE_MM); // the left one back
    expect(pointRoll(0, turn, -80, 0).right).toBeCloseTo(turn * 80); // a tail point swings right
  });

  it('a hard stop dips the nose onto the castors a little, a start leans back, then it settles', () => {
    const r = new RollState();
    const p = at(0, 0, 0);
    r.step(p, 400, 16);
    let most = 0;
    for (let i = 0; i < 8; i++) most = Math.max(most, r.step(p, 0, 16).pitch);
    expect(most).toBeGreaterThan(0.2); // braking from 400 mm/s in one frame
    expect(most).toBeLessThanOrEqual(1);
    for (let i = 0; i < 200; i++) r.step(p, 0, 16);
    expect(Math.abs(r.pitch)).toBeLessThan(0.05);
    let least = 0;
    for (let v = 0; v <= 400; v += 60) least = Math.min(least, r.step(p, v, 16).pitch);
    expect(least).toBeLessThan(-0.5);
    expect(least).toBeGreaterThan(-3.5);
  });
});

describe('camSettled (draw only on change)', () => {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  it('a still camera is settled', () => {
    expect(camSettled(id, [...id])).toBe(true);
    expect(
      camSettled(
        id,
        id.map((v) => v + 5e-5),
      ),
    ).toBe(true);
  });
  it('a moved or turned camera is not', () => {
    const moved = [...id];
    moved[12] = 0.5; // 0.5 mm along x
    expect(camSettled(id, moved)).toBe(false);
    const turned = [...id]; // 0.01 rad about y
    turned[0] = turned[10] = Math.cos(0.01);
    turned[2] = -Math.sin(0.01);
    turned[8] = Math.sin(0.01);
    expect(camSettled(id, turned)).toBe(false);
  });
});
