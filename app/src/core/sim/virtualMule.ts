// VirtualMule (04-APP §4.7): Demo mode's robot. It speaks SP1 exactly (02-PROTOCOL) and passes the same
// contract scenarios as the real hub program (tests/contract/*.jsonl). It mirrors hub/builds/mule/mule.py:
// 10 ms loop, line reader, guard, watchdog, tilt and app e-stop, disconnect stop, config clamping,
// lift and claw (./actuators), behaviours (./behaviours) and a floor map (./world).
import type { SimDevice } from '../transport/sim';
import { Claw, CLAW_GRIP_DEG, Lift } from './actuators';
import { type Beh, BEHS, type Bot, intArg } from './behaviours';
import {
  armDeg,
  BODY_RADIUS_MM,
  CAGE_RADIUS_MM,
  CAGE_X_MM,
  COLOR_X_MM,
  COLOR_Y_MM,
  distanceMount,
  JAW_FAR_MM,
  JAW_HALF_MM,
  JAW_NEAR_MM,
} from './geometry';
import { demoWorld, type Pt, type World } from './world';

const PROTO = 1;
const BUILD = 'MULE';
const VERSION = '0.1.0';
const TICK_MS = 10;
const MAX_LINE = 48; // stdin buffer, as studio_core.MAX_LINE
const READ_BUDGET = 256; // bytes per tick
const MAX_SPEED_MM_S = 500;
const MAX_TURN_DEG_S = 270;
const GUARD_CREEP_MM_S = 40;
const STRAIGHT_MM_S = 250; // DriveBase straight() speed
const TURN_DEG_S = 180; // DriveBase turn() rate
const STRAIGHT_ACC = 800; // mm/s² for the straight() profile
const TURN_ACC = 720; // deg/s² for the turn() profile
const ACCEL_TAU_MS = 120; // first-order speed response
const BRAKE_TAU_MS = 50; // braking (a zero command) is quicker
const LOW_BAT_MV = 7100;
const TILT_MS = 150;

type CfgVal = number | string;
const CFG: [string, CfgVal, number | null, number | null][] = [
  ['hz', 0, 0, 20],
  ['vmax', 60, 10, 100],
  ['wmax', 60, 10, 100],
  ['guard', 1, 0, 1],
  ['stop', 120, 60, 400],
  ['slow', 350, 0, 1000],
  ['gyro', 1, 0, 1],
  ['grab', 70, 45, 200],
  ['carry', 35, 0, 100],
  ['lspd', 120, 40, 300],
  ['ltgt', 50, 5, 95],
  ['lkp', 200, 10, 500],
  ['lkd', 100, 0, 2000],
  ['ledge', 'L', null, null],
  ['lcol', 'GREEN', null, null],
  ['wd', 600, 300, 2000],
  ['tilt', 30, 15, 60],
  ['keep', 0, 0, 1],
  ['rejoin', 5000, 0, 60000],
];
const COLOR_NAMES = ['RED', 'GREEN', 'BLUE', 'YELLOW', 'WHITE', 'BLACK', 'NONE'];

export interface VirtualMuleOptions {
  /** Default: the demo world (crates, line loop, colour patches). */
  world?: World;
  /** Distance noise as a fraction (default 0.02). 0 = exact. */
  noise?: number;
  seed?: number;
  /** Start pose (default the origin facing +x). */
  pose?: { x: number; y: number; h: number };
}

function wrap(h: number): number {
  return Math.floor((((h + 180) % 360) + 360) % 360) - 180; // Python int((h + 180) % 360) - 180
}

type Motion =
  | { k: 'straight'; goal: number; max: number }
  | { k: 'turn'; goal: number; max: number }
  | { k: 'drive' };

export class VirtualMule implements SimDevice, Bot {
  /** ms since program start. */
  t = 0;
  readonly world: World;
  /** World pose; h unwrapped. */
  readonly pose: { x: number; y: number; h: number };
  readonly cfg: Record<string, CfgVal> = {};
  readonly lift: Lift;
  readonly claw: Claw;

  private readonly outs: ((b: Uint8Array) => void)[] = [];
  private readonly rx: number[] = [];
  private buf: number[] = [];
  private tooLong = false;
  private lastRx = 0;
  private host = false;
  private started = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private wallLast = 0;
  private rng: () => number;
  private readonly noise: number;
  private readonly enc = new TextEncoder();
  private readonly dec = new TextDecoder('utf-8', { fatal: true });

  // state (mule.py `st`)
  mode: 'MAN' | 'ESTOP' | 'AUTO' = 'MAN';
  beh: Beh | null = null;
  private manS = 0;
  private manT = 0;
  private wdF = false;
  private tiltF = false;
  private glim = false;
  private gstop = false;
  private near = false;
  private obsArmed = true;
  d = -1;
  c = 'WHITE';
  r = 90;
  private tilt: [number, number] = [0, 0];
  private tiltT0 = -1;
  /** Battery (mV); tests may lower it. */
  bat = 8000;
  private nextT = 0;
  // physics and odometry
  private cmdV = 0;
  private cmdW = 0;
  private motion: Motion | null = null;
  v = 0;
  w = 0;
  /** Distance driven (mm), signed. */
  odo = 0;
  /** World pose at the last `Z` (odometry origin). */
  private zero = { x: 0, y: 0, h: 0 };

  /** World pose at the last `Z`, for the Map's truth layer (core/map/truth). */
  get odomOrigin(): { x: number; y: number; h: number } {
    return { ...this.zero };
  }

  constructor(opts: VirtualMuleOptions = {}) {
    this.world = opts.world ?? demoWorld();
    this.noise = opts.noise ?? 0.02;
    this.rng = mulberry32(opts.seed ?? 1);
    this.pose = { ...(opts.pose ?? { x: 0, y: 0, h: 0 }) };
    this.zero = { ...this.pose };
    for (const [k, d] of CFG) this.cfg[k] = d;
    const emit = (s: string) => this.line(s);
    this.lift = new Lift(emit);
    this.claw = new Claw(emit);
  }

  // ---- SimDevice
  input(bytes: Uint8Array): void {
    for (const b of bytes) this.rx.push(b);
  }

  onOutput(cb: (bytes: Uint8Array) => void): void {
    this.outs.push(cb);
  }

  hostConnected(connected: boolean): void {
    if (connected === this.host) return;
    this.host = connected;
    if (!connected) {
      // 03 §5 disconnect edge: telemetry off; stop, hold and abort the behaviour unless keep=1.
      this.cfg.hz = 0;
      if (!this.keepGoing()) {
        this.abortBeh('aborted');
        this.holdAll();
      }
      // Rejoin (park and exit) has no meaning here: the sim program never ends. Bytes sent while away are lost.
      this.rx.length = 0;
    }
  }

  // ---- test and demo hooks
  setTilt(p: number, q: number): void {
    this.tilt = [p, q];
  }

  /** Run the 10 ms loop for `ms` of simulated time. */
  advance(ms: number): void {
    const end = this.t + ms;
    while (this.t + TICK_MS <= end) this.tick();
  }

  /** Real-time loop for Demo mode. */
  start(): this {
    if (this.timer) return this;
    this.wallLast = Date.now();
    this.timer = setInterval(() => {
      const now = Date.now();
      if (now - this.wallLast > 200) this.wallLast = now - 200; // a sleeping tab never fast-forwards
      const n = Math.floor((now - this.wallLast) / TICK_MS);
      for (let i = 0; i < n; i++) this.tick();
      this.wallLast += n * TICK_MS;
    }, TICK_MS);
    return this;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One hub loop iteration (mule.py main loop order). */
  tick(): void {
    if (!this.started) {
      this.started = true;
      this.line(`E READY build=${BUILD} ver=${VERSION}`);
    }
    const now = this.t;
    this.poll(now);
    this.sense();
    this.safety(now);
    if (this.mode === 'AUTO' && this.beh) this.behTick(now);
    else if (this.mode === 'MAN') this.applyManualDrive();
    this.lift.tick(TICK_MS);
    this.claw.crateInJaws = this.jawCrate() !== null;
    this.claw.tick(TICK_MS, now);
    if (this.mode === 'AUTO') this.motionTick();
    this.physics(TICK_MS);
    this.updateHeld();
    const hz = this.cfg.hz as number;
    if (hz && this.host && now >= this.nextT) {
      this.nextT = (now - this.nextT < 100 ? this.nextT : now) + Math.floor(1000 / hz);
      this.line(this.telemetry(now));
    }
    this.t += TICK_MS;
  }

  // ---- output
  private line(s: string): void {
    if (!this.host) return; // Tx only talks when a host is listening
    const b = this.enc.encode(s + '\n');
    for (const cb of this.outs) cb(b);
  }

  emit(s: string): void {
    this.line(s);
  }

  private err(code: string, cmd: string): void {
    this.line(`E ERR code=${code} cmd=${cmd}`);
  }

  // ---- input (studio_core.LineReader)
  private poll(now: number): void {
    let budget = READ_BUDGET;
    let got = false;
    while (budget > 0 && this.rx.length > 0) {
      const b = this.rx.shift() as number;
      budget--;
      got = true;
      if (b === 10) {
        if (this.tooLong) this.err('line_too_long', '-');
        else if (this.buf.length > 0) {
          let s: string | null = null;
          try {
            s = this.dec.decode(new Uint8Array(this.buf));
          } catch {
            this.err('bad_bytes', '-');
          }
          if (s !== null) this.handleLine(s, now);
        }
        this.buf = [];
        this.tooLong = false;
      } else if (b === 13) {
        // ignore
      } else if (this.buf.length >= MAX_LINE) this.tooLong = true;
      else this.buf.push(b);
    }
    if (got) this.lastRx = now;
  }

  // ---- geometry
  private toWorld(fx: number, fy: number): Pt {
    const r = (this.pose.h * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    return [this.pose.x + fx * c - fy * s, this.pose.y + fx * s + fy * c];
  }

  private toRobot(wx: number, wy: number): Pt {
    const r = (this.pose.h * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = wx - this.pose.x;
    const dy = wy - this.pose.y;
    return [dx * c + dy * s, -dx * s + dy * c];
  }

  /** Odometry pose (relative to the last `Z`); h unwrapped. */
  odom(): { x: number; y: number; h: number } {
    const r = (this.zero.h * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const dx = this.pose.x - this.zero.x;
    const dy = this.pose.y - this.zero.y;
    return { x: dx * c + dy * s, y: -dx * s + dy * c, h: this.pose.h - this.zero.h };
  }

  // ---- sensing
  /** The distance sensor rides the arm: its face's distance ahead of the axle (mm). */
  sensorX(): number {
    return distanceMount(armDeg(this.lift.angle)).x;
  }

  private sense(): void {
    const [sx, sy] = this.toWorld(this.sensorX(), 0);
    let raw = this.world.raycast(sx, sy, this.pose.h);
    if (raw !== null && this.noise > 0) raw *= 1 + this.noise * (this.rng() * 2 - 1);
    const dist = raw === null || raw > 2000 || raw < 40 ? 2000 : Math.round(raw);
    this.d = dist >= 2000 ? -1 : dist;
    const stop = this.cfg.stop as number;
    if (this.d > Math.max(this.cfg.slow as number, stop)) this.obsArmed = true;
    if (this.d > stop) this.near = false;
    else if (this.d >= 0) this.near = true;
    const floor = this.world.floorAt(...this.toWorld(COLOR_X_MM, COLOR_Y_MM));
    this.c = floor.color;
    this.r = floor.reflection;
  }

  /** The crate between the jaws: a held one, else a free one inside the jaw box. */
  private jawCrate(): (typeof this.world.crates)[number] | null {
    for (const cr of this.world.crates) if (cr.held) return cr;
    for (const cr of this.world.crates) {
      const [fx, fy] = this.toRobot(cr.x, cr.y);
      if (fx >= JAW_NEAR_MM && fx <= JAW_FAR_MM && Math.abs(fy) <= JAW_HALF_MM) return cr;
    }
    return null;
  }

  /** As the hub mock: jaws at the grip angle hold the crate; opening them leaves it where it is. */
  private updateHeld(): void {
    const crate = this.jawCrate();
    const a = this.claw.angle;
    const on = crate && a >= CLAW_GRIP_DEG - 0.5 && a <= CLAW_GRIP_DEG + 0.5 ? crate : null;
    for (const cr of this.world.crates) {
      if (cr === on && !cr.held) {
        cr.held = true;
        cr.rel = this.toRobot(cr.x, cr.y);
      } else if (cr.held && cr !== on) {
        cr.held = false;
        cr.rel = null;
      }
      if (cr.held && cr.rel) [cr.x, cr.y] = this.toWorld(...cr.rel);
    }
  }

  // ---- safety (mule.py safety(); never weaken)
  private safety(now: number): void {
    const lim = this.cfg.tilt as number;
    const [p, q] = this.tilt;
    if (Math.abs(p) > lim || Math.abs(q) > lim) {
      if (this.tiltT0 < 0) this.tiltT0 = now;
      else if (now - this.tiltT0 >= TILT_MS && this.mode !== 'ESTOP') {
        this.line(`E TILT p=${Math.trunc(p)} q=${Math.trunc(q)}`);
        this.estop('tilt');
        this.tiltF = true;
      }
    } else this.tiltT0 = -1;
    if (this.mode === 'MAN' && (this.manS || this.manT)) {
      const age = now - this.lastRx;
      if (age > (this.cfg.wd as number)) {
        this.stopDrive();
        this.wdF = true;
        this.line(`E LINK_LOST age=${age}`);
      }
    }
  }

  private holdAll(): void {
    this.stopDrive();
    this.lift.hold();
    this.claw.hold();
  }

  private estop(src: string): void {
    this.holdAll();
    this.abortBeh('aborted');
    this.mode = 'ESTOP';
    this.line(`E ESTOP src=${src}`);
  }

  /** A motion command (D, L, J, G, A) ends an e-stop. */
  private toMan(): void {
    if (this.mode === 'ESTOP') this.mode = 'MAN';
    this.tiltF = false;
  }

  private stopDrive(): void {
    this.manS = this.manT = 0;
    this.brake();
  }

  // ---- behaviours (mule.py beh_tick / abort_beh)
  private keepGoing(): boolean {
    return this.beh !== null && this.cfg.keep === 1;
  }

  private abortBeh(reason: string): void {
    const b = this.beh;
    if (!b) return;
    this.beh = null;
    b.abort();
    this.motion = null;
    this.line(`E AUTO_FAIL name=${b.name} reason=${reason}`);
    if (this.mode === 'AUTO') this.mode = 'MAN';
  }

  private behTick(now: number): void {
    const b = this.beh as Beh;
    let r = b.tick(now);
    if (r === 0 && now - b.t0 > b.limit) r = b.fail('timeout');
    if (r === 0) return;
    this.beh = null;
    this.mode = 'MAN';
    this.motion = null;
    if (r > 0) this.line(`E AUTO_DONE name=${b.name}${b.data}`);
    else {
      b.abort();
      this.line(`E AUTO_FAIL name=${b.name} reason=${b.reason}`);
    }
  }

  // ---- drive primitives for behaviours (Pybricks DriveBase straight/turn/drive/brake, wait=False)
  straight(mm: number, speed = STRAIGHT_MM_S): void {
    this.motion = { k: 'straight', goal: this.odo + mm, max: speed };
  }

  turn(deg: number, speed = TURN_DEG_S): void {
    this.motion = { k: 'turn', goal: this.pose.h + deg, max: speed };
  }

  drive(v: number, w: number): void {
    this.motion = { k: 'drive' };
    this.cmdV = v;
    this.cmdW = w;
  }

  brake(): void {
    this.motion = null;
    this.cmdV = this.cmdW = 0;
  }

  motionDone(): boolean {
    return this.motion === null;
  }

  /** straight()/turn(): a stopping profile that allows for the speed lag; done within 0.5 mm or 0.5°. */
  private motionTick(): void {
    const m = this.motion;
    if (!m || m.k === 'drive') return;
    const straight = m.k === 'straight';
    const pos = straight ? this.odo : this.pose.h;
    const vel = straight ? this.v : this.w;
    const rem = m.goal - pos;
    if (Math.abs(rem) < 0.5 && Math.abs(vel) < 15) {
      this.brake();
      return;
    }
    const eff = rem - (vel * ACCEL_TAU_MS) / 1000;
    const cmd =
      Math.sign(eff) *
      Math.min(m.max, Math.sqrt(2 * (straight ? STRAIGHT_ACC : TURN_ACC) * Math.abs(eff)));
    if (straight) {
      this.cmdV = cmd;
      this.cmdW = 0;
    } else {
      this.cmdV = 0;
      this.cmdW = cmd;
    }
  }

  // ---- manual drive and guard
  private holding(): boolean {
    return this.claw.state === 'HOLD';
  }

  blockedAhead(): boolean {
    if (this.cfg.guard !== 1) return false;
    if (this.d >= 0 && this.holding() && this.d < (this.cfg.grab as number) + 30) return false;
    if (this.d < 0) return this.near;
    return this.d <= (this.cfg.stop as number);
  }

  private guard(speed: number): number {
    this.glim = this.gstop = false;
    if (speed <= 0) {
      this.near = false;
      return speed;
    }
    if (this.cfg.guard !== 1) return speed;
    let d = this.d;
    if (d >= 0 && this.holding() && d < (this.cfg.grab as number) + 30) return speed; // the held object
    const stop = this.cfg.stop as number;
    if (d < 0) {
      if (!this.near) return speed;
      d = stop; // an invalid reading right after a close one = too close to measure
    }
    const slow = Math.max(this.cfg.slow as number, stop + 1);
    if (d <= stop) {
      this.gstop = true;
      if (this.obsArmed) {
        this.obsArmed = false;
        this.line(`E OBSTACLE d=${d}`);
      }
      return 0;
    }
    if (d < slow) {
      this.glim = true;
      return Math.max((speed * (d - stop)) / (slow - stop), Math.min(speed, GUARD_CREEP_MM_S));
    }
    return speed;
  }

  private lowBat(): boolean {
    return this.bat > 0 && this.bat < LOW_BAT_MV;
  }

  private applyManualDrive(): void {
    if (this.manS === 0 && this.manT === 0) {
      this.glim = this.gstop = false;
      this.cmdV = this.cmdW = 0;
      return;
    }
    const vmax = this.lowBat() ? Math.min(this.cfg.vmax as number, 50) : (this.cfg.vmax as number);
    this.cmdV = this.guard((this.manS * vmax * MAX_SPEED_MM_S) / 10000);
    this.cmdW = (this.manT * (this.cfg.wmax as number) * MAX_TURN_DEG_S) / 10000;
  }

  private physics(dt: number): void {
    const kv = Math.min(1, dt / (this.cmdV === 0 ? BRAKE_TAU_MS : ACCEL_TAU_MS));
    const kw = Math.min(1, dt / (this.cmdW === 0 ? BRAKE_TAU_MS : ACCEL_TAU_MS));
    this.v += (this.cmdV - this.v) * kv;
    this.w += (this.cmdW - this.w) * kw;
    if (this.cmdV === 0 && Math.abs(this.v) < 1) this.v = 0;
    if (this.cmdW === 0 && Math.abs(this.w) < 1) this.w = 0;
    this.pose.h += (this.w * dt) / 1000;
    const r = (this.pose.h * Math.PI) / 180;
    const step = (this.v * dt) / 1000;
    const nx = this.pose.x + step * Math.cos(r);
    const ny = this.pose.y + step * Math.sin(r);
    if (this.bumps(this.pose.x, this.pose.y, nx, ny, r)) {
      this.v = 0; // bumped: the wheels stall against the wall
      return;
    }
    this.pose.x = nx;
    this.pose.y = ny;
    this.odo += step;
  }

  /** The body or the claw's cage would move into (or deeper into) a wall or free crate. */
  private bumps(x0: number, y0: number, x1: number, y1: number, r: number): boolean {
    const c = Math.cos(r) * CAGE_X_MM;
    const s = Math.sin(r) * CAGE_X_MM;
    const hit = (ax: number, ay: number, bx: number, by: number, rad: number) => {
      const after = this.world.clearance(bx, by);
      return after < rad && after < this.world.clearance(ax, ay);
    };
    return (
      hit(x0, y0, x1, y1, BODY_RADIUS_MM) || hit(x0 + c, y0 + s, x1 + c, y1 + s, CAGE_RADIUS_MM)
    );
  }

  // ---- lines out
  private caps(): string[] {
    const c = ['drive'];
    if (this.lift.ok) c.push('lift');
    if (this.claw.ok) c.push('claw');
    return [...c, 'dist', 'color', 'imu'];
  }

  identity(): string {
    return (
      `I proto=${PROTO} build=${BUILD} ver=${VERSION} fw=sim name=${BUILD} ` +
      'ports=A:49,B:49,C:48,D:48,E:62,F:61 roles=left:A,right:B,lift:C,claw:D,dist:E,color:F ' +
      `caps=${this.caps().join(',')} cal=lift:${this.lift.cal},claw:${this.claw.cal}`
    );
  }

  configDump(): string {
    return 'K ' + CFG.map(([k]) => `${k}=${this.cfg[k]}`).join(' ');
  }

  private flags(): string {
    let f = '';
    if (this.tiltF) f += 'T';
    if (this.wdF) f += 'W';
    if (this.lowBat()) f += 'B';
    if (this.glim) f += 'G';
    if (this.gstop) f += 'O';
    if (this.lift.stalled) f += 'L';
    return f || '-';
  }

  private telemetry(now: number): string {
    const [p, q] = this.tilt;
    const o = this.odom();
    const b = this.beh;
    const a = b ? b.name + (b.step ? ` st=${b.step}` : '') : '-';
    return (
      `T t=${now} m=${this.mode} a=${a} v=${Math.trunc(this.v)} w=${Math.trunc(this.w)} ` +
      `x=${Math.trunc(o.x)} y=${Math.trunc(o.y)} h=${wrap(o.h)} d=${this.d} ` +
      `c=${this.c} r=${this.r} p=${Math.trunc(p)} q=${Math.trunc(q)} ` +
      `lp=${this.lift.pct()} la=${Math.round(this.lift.angle)} g=${this.claw.gstate()} ` +
      `bat=${this.bat} f=${this.flags()}`
    );
  }

  // ---- commands (02-PROTOCOL §3, mule.py handle_line)
  private ints(toks: string[], n: number, lo: number, hi: number): number[] | null {
    if (toks.length !== n + 1) return null;
    const out: number[] = [];
    for (const tok of toks.slice(1)) {
      const v = intArg(tok, lo, hi);
      if (v === null) return null;
      out.push(v);
    }
    return out;
  }

  private handleLine(line: string, now: number): void {
    const toks = line.split(/\s+/).filter(Boolean);
    if (toks.length === 0) return;
    const c = toks[0] as string;
    switch (c) {
      case 'H':
        return;
      case 'D':
        return this.cmdD(toks);
      case '?':
        this.line(this.identity());
        this.line(this.configDump());
        return;
      case 'S':
        this.stopDrive();
        return;
      case 'X':
        this.estop('app');
        return;
      case 'C':
        return this.cmdC(toks);
      case 'L': {
        const a = this.ints(toks, 1, 0, 100);
        if (!a) return this.err('bad_args', c);
        if (this.takeOver(this.lift, c)) this.lift.goto(now, a[0] as number);
        return;
      }
      case 'J': {
        const a = this.ints(toks, 1, -100, 100);
        if (!a) return this.err('bad_args', c);
        if (this.takeOver(this.lift, c)) this.lift.jog(a[0] as number);
        return;
      }
      case 'G': {
        const g = toks[1];
        if (toks.length !== 2 || (g !== 'O' && g !== 'C' && g !== 'F'))
          return this.err('bad_args', c);
        if (!this.takeOver(this.claw, c)) return;
        if (g === 'C') this.claw.close(now);
        else if (g === 'O') this.claw.open(now);
        else this.claw.free();
        return;
      }
      case 'A':
        return this.cmdA(toks, now);
      case 'Z':
        this.zero = { ...this.pose };
        this.line('E ZEROED');
        return;
      case 'B':
        if (!this.ints(toks, 2, 10, 5000)) this.err('bad_args', c);
        return;
      case 'W':
        if (!line.slice(2).trim()) this.err('bad_args', c);
        return;
      default:
        this.err('unknown_cmd', c);
    }
  }

  private cmdD(toks: string[]): void {
    const a = this.ints(toks, 2, -100, 100);
    if (!a) return this.err('bad_args', 'D');
    const [s, t] = a as [number, number];
    if (s === 0 && t === 0 && this.mode === 'AUTO') return; // only a non-zero D takes over
    if (this.mode === 'AUTO') this.abortBeh('aborted');
    this.toMan();
    this.wdF = false;
    this.manS = s;
    this.manT = t;
  }

  /** Checks before a manual actuator command. True if it may run. */
  private takeOver(dev: Lift | Claw, cmd: string): boolean {
    if (!dev.ok) {
      this.err('missing_' + dev.name, cmd);
      return false;
    }
    if (this.mode === 'AUTO') this.abortBeh('aborted');
    this.toMan();
    return true;
  }

  private cmdC(toks: string[]): void {
    if (toks.length !== 3) return this.err('bad_args', 'C');
    const key = toks[1] as string;
    const tok = toks[2] as string;
    const row = CFG.find(([k]) => k === key);
    if (!row) return this.err('bad_args', 'C');
    const hi = row[3];
    let lo = row[2];
    let v: CfgVal | null;
    if (lo === null || hi === null) {
      v = (key === 'ledge' ? ['L', 'R'] : COLOR_NAMES).includes(tok) ? tok : null;
    } else {
      if (key === 'slow') lo = this.cfg.stop as number;
      v = intArg(tok, lo, hi);
      if (v !== null && key === 'rejoin' && v > 0 && v < 2000) v = 2000;
    }
    if (v === null) return this.err('bad_args', 'C');
    this.cfg[key] = v;
    if (key === 'hz') this.nextT = 0;
    this.line(`K ${key}=${v}`);
  }

  private cmdA(toks: string[], now: number): void {
    if (toks.length < 2) return this.err('bad_args', 'A');
    const name = toks[1] as string;
    if (name === 'STOP') {
      this.toMan();
      this.abortBeh('aborted');
      return;
    }
    const entry = BEHS[name];
    if (!entry) return this.err('bad_args', 'A');
    const [Kind, needs] = entry;
    const have = this.caps();
    const missing = needs.find((n) => !have.includes(n));
    if (missing) return this.line(`E AUTO_FAIL name=${name} reason=missing_${missing}`);
    this.toMan();
    this.abortBeh('aborted');
    this.stopDrive();
    const b = new Kind(this, now);
    const why = b.start(now, toks.slice(1));
    if (why === 'bad_args') return this.err('bad_args', 'A');
    if (why) return this.line(`E AUTO_FAIL name=${name} reason=${why}`);
    this.beh = b;
    this.mode = 'AUTO';
    this.line('E AUTO_START name=' + name);
  }
}

/** Small seeded PRNG so Demo runs and tests are repeatable. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
