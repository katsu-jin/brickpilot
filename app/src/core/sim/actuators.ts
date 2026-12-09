// VirtualMule's lift and claw (04-APP §4.7): animated angles between hard stops that follow the hub's
// Lift and Claw state machines (03-HUB-MULE §6.1-6.2, hub/builds/mule/mule.py). The motor model is
// simple: it moves toward its target at a fixed speed and stops at a hard stop (or at a crate in the jaws).
import { pyRound } from './world';

const RANGE_MARGIN_PCT = 4;
const LIFT_SPEED_DEG_S = 400;
const CLAW_SPEED_DEG_S = 400;
const CLAW_CLOSE_DEG_S = 300; // dc(CLAW_CLOSE_DUTY)
const CAL_DEG_S = 200; // dc(CAL_DUTY) into the hard stops
const STALL_MS = 250;
const CLAW_TIMEOUT_MS = 2500;
const HOLD_MIN_PCT = 15;
export const LIFT_TOP_DEG = 110; // physical range, as the hub mock
export const CLAW_TOP_DEG = 90;
export const CLAW_GRIP_DEG = 55; // where the jaws meet a crate

type Emit = (line: string) => void;

abstract class Act {
  state = 'NA';
  ok = true;
  /** Motor angle (deg); 0 = the low hard stop. */
  angle: number;
  top: number;
  lo: number;
  hi: number;
  protected target = 0;
  protected speed = 0;
  protected t0 = 0;
  protected stuckMs = 0;
  cal: 'ok' | 'fail' | 'skip' = 'ok';
  abstract readonly name: string;
  protected abstract readonly rest: string;

  constructor(
    readonly physTop: number,
    protected readonly emit: Emit,
  ) {
    this.top = physTop;
    this.lo = (physTop * RANGE_MARGIN_PCT) / 100;
    this.hi = physTop - this.lo;
    this.angle = this.lo; // calibrated at boot, parked at lo
  }

  /** Upper hard stop right now (the claw stops early on a crate). */
  protected stopHi(): number {
    return this.physTop;
  }

  calibrating(): boolean {
    return this.state.startsWith('CAL');
  }

  protected runTo(target: number, speed: number): void {
    this.target = target;
    this.speed = speed;
    this.stuckMs = 0;
  }

  /** Move toward the target; returns true when there. Counts stuck time at a hard stop. */
  protected step(dt: number): boolean {
    const lim = this.stopHi();
    const goal = Math.max(0, Math.min(lim, this.target));
    const max = (this.speed * dt) / 1000;
    const before = this.angle;
    const delta = goal - this.angle;
    this.angle += Math.max(-max, Math.min(max, delta));
    if (Math.abs(this.angle - before) < 1e-9 && Math.abs(this.target - this.angle) > 0.5)
      this.stuckMs += dt;
    else this.stuckMs = 0;
    return Math.abs(this.target - this.angle) < 0.5;
  }

  calStart(): boolean {
    this.emit('E CAL_START dev=' + this.name);
    this.ok = false;
    this.state = 'CAL_LO';
    this.runTo(-1, CAL_DEG_S);
    return true;
  }

  protected calTick(dt: number): void {
    const there = this.step(dt);
    if (this.state === 'CAL_PARK') {
      if (there) {
        this.ok = true;
        this.cal = 'ok';
        this.state = this.rest;
        this.emit(`E CAL_OK dev=${this.name} range=${Math.trunc(this.top)}`);
      }
    } else if (this.stuckMs >= STALL_MS) {
      if (this.state === 'CAL_LO') {
        this.angle = 0; // reset_angle(0)
        this.state = 'CAL_HI';
        this.runTo(this.physTop + 1, CAL_DEG_S);
        return;
      }
      const top = this.angle;
      if (top < 20) return this.calFail('no_range');
      this.top = top;
      this.lo = (top * RANGE_MARGIN_PCT) / 100;
      this.hi = top - this.lo;
      this.state = 'CAL_PARK';
      this.runTo(this.lo, CAL_DEG_S);
    }
  }

  calFail(reason: string): void {
    this.ok = false;
    this.state = 'NA';
    this.cal = 'fail';
    this.emit(`E CAL_FAIL dev=${this.name} reason=${reason}`);
  }
}

export class Lift extends Act {
  readonly name = 'lift';
  protected readonly rest = 'IDLE';
  private jogV = 0;
  /** Flag L until the next lift command (no lift obstacle in the world yet). */
  stalled = false;

  constructor(emit: Emit) {
    super(LIFT_TOP_DEG, emit);
    this.state = 'IDLE';
  }

  pct(): number {
    if (!this.ok) return -1;
    const p = pyRound(((this.angle - this.lo) * 100) / (this.hi - this.lo));
    return Math.max(0, Math.min(100, p));
  }

  goto(now: number, p: number): void {
    this.stalled = false;
    this.t0 = now;
    this.state = 'MOVING';
    this.runTo(this.lo + ((this.hi - this.lo) * p) / 100, LIFT_SPEED_DEG_S);
  }

  jog(v: number): void {
    this.stalled = false;
    this.jogV = v;
    if (v === 0) return this.hold();
    this.state = 'JOG';
    this.runTo(v > 0 ? this.physTop + 1 : -1, (Math.abs(v) * LIFT_SPEED_DEG_S) / 100);
  }

  hold(): void {
    if (this.calibrating()) this.calFail('aborted');
    else if (this.state !== 'NA') {
      this.state = 'IDLE';
      this.runTo(this.angle, 0);
    }
  }

  idle(): boolean {
    return this.state === 'IDLE' || this.state === 'NA';
  }

  tick(dt: number): void {
    const s = this.state;
    if (s === 'NA' || s === 'IDLE') return;
    if (this.calibrating()) return this.calTick(dt);
    if (s === 'MOVING') {
      if (this.step(dt)) this.state = 'IDLE';
      else if (this.stuckMs >= 300) this.stall();
    } else if (s === 'JOG') {
      this.step(dt);
      if ((this.jogV > 0 && this.angle >= this.hi) || (this.jogV < 0 && this.angle <= this.lo))
        this.hold(); // soft limit
    }
  }

  private stall(): void {
    this.state = 'IDLE';
    this.runTo(this.angle, 0);
    this.stalled = true;
    this.emit(`E LIFT_STALL lp=${this.pct()}`);
  }
}

export class Claw extends Act {
  readonly name = 'claw';
  protected readonly rest = 'OPEN';
  /** Set by VirtualMule each tick: a crate sits between the jaws. */
  crateInJaws = false;

  constructor(emit: Emit) {
    super(CLAW_TOP_DEG, emit);
    this.state = 'OPEN';
  }

  protected override stopHi(): number {
    return this.crateInJaws && this.angle <= CLAW_GRIP_DEG + 0.5 ? CLAW_GRIP_DEG : this.physTop;
  }

  gstate(): string {
    const s = this.state;
    if (s === 'OPEN' || s === 'CLOSED' || s === 'HOLD' || s === 'FREE') return s;
    return this.ok ? 'MOVE' : 'NA';
  }

  close(now: number): void {
    this.t0 = now;
    this.state = 'CLOSING';
    this.runTo(this.physTop + 1, CLAW_CLOSE_DEG_S);
  }

  open(now: number): void {
    this.t0 = now;
    this.state = 'OPENING';
    this.runTo(this.lo, CLAW_SPEED_DEG_S);
  }

  free(): void {
    this.state = 'FREE';
    this.runTo(this.angle, 0);
  }

  /** Hold where it is; name the state from the angle. */
  private settle(): void {
    this.runTo(this.angle, 0);
    this.state = this.angle <= this.lo + this.lo ? 'OPEN' : 'CLOSED';
  }

  hold(): void {
    if (this.calibrating()) this.calFail('aborted');
    else if (this.state === 'CLOSING' || this.state === 'OPENING') this.settle();
    // HOLD keeps its gentle squeeze; OPEN/CLOSED already hold; FREE stays free
  }

  tick(dt: number, now: number): void {
    const s = this.state;
    if (s === 'CLOSING') {
      this.step(dt);
      const a = Math.trunc(this.angle);
      if (this.angle >= this.hi) {
        this.settle();
        this.emit(`E GRAB_EMPTY ga=${a}`);
      } else if (this.stuckMs >= STALL_MS) {
        if (this.angle < (this.top * (100 - HOLD_MIN_PCT)) / 100) {
          this.state = 'HOLD';
          this.emit(`E GRAB_OK ga=${a}`);
        } else {
          this.settle();
          this.emit(`E GRAB_EMPTY ga=${a}`);
        }
      } else if (now - this.t0 > CLAW_TIMEOUT_MS) {
        this.settle();
        this.emit(`E GRAB_TIMEOUT ga=${a}`);
      }
    } else if (s === 'OPENING') {
      if (this.step(dt)) this.state = 'OPEN';
      else if (this.stuckMs >= STALL_MS || now - this.t0 > CLAW_TIMEOUT_MS) this.settle();
    } else if (this.calibrating()) this.calTick(dt);
  }
}
