// VirtualMule's behaviours (04-APP §4.7): simplified versions of 03-HUB-MULE §7 that emit the same
// events and step names. The framework mirrors hub/builds/mule/mule.py `Beh` / `beh_tick`: start()
// returns a fail reason (or 'bad_args'), tick() returns 0 running, 1 done, -1 fail (reason set).
import type { Claw, Lift } from './actuators';

/** What a behaviour may use of the robot. Headings are odometry degrees, unwrapped, clockwise +. */
export interface Bot {
  readonly cfg: Record<string, number | string>;
  readonly lift: Lift;
  readonly claw: Claw;
  /** Distance reading (mm), -1 = no valid reading. */
  readonly d: number;
  /** Floor colour name and reflection % under the colour sensor. */
  readonly c: string;
  readonly r: number;
  /** Odometry pose; h unwrapped. */
  odom(): { x: number; y: number; h: number };
  /** Distance driven (mm), signed, since boot. */
  readonly odo: number;
  straight(mm: number, speed?: number): void;
  turn(deg: number, speed?: number): void;
  drive(v: number, w: number): void;
  brake(): void;
  motionDone(): boolean;
  /** Guard check for behaviours driving forward. */
  blockedAhead(): boolean;
  emit(line: string): void;
}

const CREEP_MM_S = 90;
const SWEEP_DEG_S = 90;
const SCAN_DEG_S = 60;
const LOOK_MM = 600;
const MAX_TURN_DEG_S = 270;

/** Python-style int() of one token, clamped; null when it is not an integer. */
export function intArg(tok: string | undefined, lo: number, hi: number): number | null {
  if (tok === undefined || !/^[+-]?\d+$/.test(tok)) return null;
  return Math.min(hi, Math.max(lo, parseInt(tok, 10)));
}

/** Wrap to -180…180 (float). */
export function wrapf(h: number): number {
  return ((((h + 180) % 360) + 360) % 360) - 180;
}

export abstract class Beh {
  abstract readonly name: string;
  limit = 10000;
  step = '';
  reason = '';
  data = '';
  readonly t0: number;
  protected st0: number;

  constructor(
    protected readonly b: Bot,
    now: number,
  ) {
    this.t0 = now;
    this.st0 = now;
  }

  /** args = the A line's tokens after `A` (args[0] is the name). */
  abstract start(now: number, args: string[]): string | null;
  abstract tick(now: number): number;

  protected goto(now: number, step: string): void {
    this.step = step;
    this.st0 = now;
  }

  protected elapsed(now: number): number {
    return now - this.st0;
  }

  fail(reason: string): number {
    this.reason = reason;
    return -1;
  }

  abort(): void {
    this.b.brake();
  }
}

class Move extends Beh {
  readonly name = 'MOVE';
  private mm = 0;
  private d0 = 0;

  start(_now: number, args: string[]): string | null {
    const mm = args.length === 2 ? intArg(args[1], -3000, 3000) : null;
    if (mm === null) return 'bad_args';
    this.mm = mm;
    this.limit = Math.abs(mm) * 20 + 3000; // |mm|/50 s + 3 s
    this.d0 = this.b.odo;
    this.b.straight(mm);
    return null;
  }

  tick(): number {
    if (this.mm > 0 && this.b.blockedAhead()) {
      this.b.brake();
      return this.fail('blocked');
    }
    if (this.b.motionDone()) {
      this.data = ` dist=${Math.trunc(this.b.odo - this.d0)}`;
      return 1;
    }
    return 0;
  }
}

class Turn extends Beh {
  readonly name = 'TURN';
  private a0 = 0;

  start(_now: number, args: string[]): string | null {
    const deg = args.length === 2 ? intArg(args[1], -720, 720) : null;
    if (deg === null) return 'bad_args';
    this.limit = Math.floor((Math.abs(deg) * 1000) / 30) + 3000;
    this.a0 = this.b.odom().h;
    this.b.turn(deg);
    return null;
  }

  tick(): number {
    if (this.b.motionDone()) {
      this.data = ` ang=${Math.trunc(this.b.odom().h - this.a0)}`;
      return 1;
    }
    return 0;
  }
}

class Cal extends Beh {
  readonly name = 'CAL';
  limit = 2 * (2 * 5000 + 3000);

  start(now: number): string | null {
    this.next(now, 'LIFT');
    return null;
  }

  private next(now: number, step: string): void {
    this.goto(now, step);
    (step === 'LIFT' ? this.b.lift : this.b.claw).calStart();
  }

  tick(now: number): number {
    const { lift, claw } = this.b;
    if (this.step === 'LIFT') {
      if (!lift.calibrating()) this.next(now, 'CLAW');
      return 0;
    }
    if (claw.calibrating()) return 0;
    for (const act of [lift, claw]) if (!act.ok) return this.fail(`${act.name}_${act.cal}`);
    return 1;
  }

  override abort(): void {
    this.b.lift.hold();
    this.b.claw.hold();
  }
}

/** 03 §7.1 PICK, "seek and grab". */
class Pick extends Beh {
  readonly name = 'PICK';
  limit = 25000;
  private phase = 0;
  private best: { h: number; d: number } | null = null;
  private lastD = -1;
  private badSince = -1;

  start(now: number): string | null {
    this.b.lift.goto(now, 0);
    this.b.claw.open(now);
    this.goto(now, 'PREP');
    return null;
  }

  private approach(now: number): void {
    this.lastD = this.b.d;
    this.badSince = -1;
    this.goto(now, 'APPROACH');
  }

  tick(now: number): number {
    const b = this.b;
    const grab = b.cfg.grab as number;
    switch (this.step) {
      case 'PREP':
        if (b.lift.idle() && b.claw.state === 'OPEN') this.goto(now, 'LOOK');
        else if (this.elapsed(now) > 3000) return this.fail('prep');
        return 0;
      case 'LOOK':
        if (b.d >= 0 && b.d < LOOK_MM) this.approach(now);
        else {
          this.best = null;
          this.phase = 0;
          b.turn(60, SWEEP_DEG_S);
          this.goto(now, 'SWEEP');
        }
        return 0;
      case 'SWEEP': {
        const h = b.odom().h;
        if (this.phase < 2 && b.d >= 0 && (this.best === null || b.d < this.best.d))
          this.best = { h, d: b.d };
        if (!b.motionDone()) return 0;
        if (this.phase === 0) {
          this.phase = 1;
          b.turn(-120, SWEEP_DEG_S);
        } else if (this.phase === 1) {
          if (this.best === null || this.best.d >= LOOK_MM) return this.fail('nothing');
          this.phase = 2;
          b.turn(this.best.h - h, SWEEP_DEG_S);
        } else this.approach(now);
        return 0;
      }
      case 'APPROACH': {
        if (this.elapsed(now) > 10000) return this.fail('timeout');
        const d = b.d;
        if ((d >= 0 && d <= grab) || (d < 0 && this.lastD >= 0 && this.lastD < 150)) {
          b.brake();
          b.claw.close(now);
          this.goto(now, 'GRAB');
          return 0;
        }
        if (d < 0) {
          if (this.badSince < 0) this.badSince = now;
          else if (now - this.badSince >= 600) return this.fail('lost');
        } else {
          this.badSince = -1;
          this.lastD = d;
        }
        const far = d < 0 ? 40 : (d - grab) * 1.2;
        b.drive(Math.max(40, Math.min(CREEP_MM_S * 2, far)), 0);
        return 0;
      }
      case 'GRAB':
        if (b.claw.state === 'HOLD') {
          b.lift.goto(now, b.cfg.carry as number);
          this.goto(now, 'LIFT');
        } else if (b.claw.state === 'CLOSED') {
          b.claw.open(now);
          b.straight(-80);
          this.goto(now, 'BACKOFF');
        } else if (this.elapsed(now) > 3000) return this.fail('timeout');
        return 0;
      case 'LIFT':
        return b.lift.idle() ? 1 : 0;
      case 'BACKOFF':
        return b.motionDone() ? this.fail('empty') : 0;
    }
    return 0;
  }
}

/** 03 §7.2 DROP [p]. */
class Drop extends Beh {
  readonly name = 'DROP';
  limit = 8000;

  start(now: number, args: string[]): string | null {
    let p = 0;
    if (args.length > 2) return 'bad_args';
    if (args.length === 2) {
      const v = intArg(args[1], 0, 100);
      if (v === null) return 'bad_args';
      p = v;
    }
    this.b.lift.goto(now, p);
    this.goto(now, 'LOWER');
    return null;
  }

  tick(now: number): number {
    const b = this.b;
    if (this.step === 'LOWER' && b.lift.idle()) {
      b.claw.open(now);
      this.goto(now, 'OPEN');
    } else if (this.step === 'OPEN' && b.claw.state === 'OPEN') {
      b.straight(-120);
      this.goto(now, 'BACK');
    } else if (this.step === 'BACK' && b.motionDone()) {
      b.lift.goto(now, 10);
      this.goto(now, 'RAISE');
    } else if (this.step === 'RAISE' && b.lift.idle()) return 1;
    return 0;
  }
}

/** 03 §7.3 LINE [L|R], edge following. No overall timeout. */
class Line extends Beh {
  readonly name = 'LINE';
  limit = Infinity;
  private side = 1;
  private prevErr: number | null = null;
  private colourTicks = 0;
  private pauseSince = -1;
  private lostSince = -1;

  start(now: number, args: string[]): string | null {
    if (args.length > 2) return 'bad_args';
    const edge = args[1] ?? (this.b.cfg.ledge as string);
    if (edge !== 'L' && edge !== 'R') return 'bad_args';
    this.side = edge === 'L' ? 1 : -1;
    this.goto(now, 'FOLLOW');
    return null;
  }

  tick(now: number): number {
    const b = this.b;
    const cfg = b.cfg;
    if (b.blockedAhead()) {
      b.drive(0, 0);
      if (this.pauseSince < 0) {
        this.pauseSince = now;
        this.goto(now, 'PAUSE');
      } else if (now - this.pauseSince > 5000) return this.fail('blocked');
      return 0;
    }
    if (this.pauseSince >= 0) {
      this.pauseSince = -1;
      this.goto(now, 'FOLLOW');
    }
    if (cfg.lcol !== 'NONE' && b.c === cfg.lcol) {
      if (++this.colourTicks >= 3) {
        b.brake();
        this.data = ' reason=color';
        return 1;
      }
    } else this.colourTicks = 0;
    const tgt = cfg.ltgt as number;
    if (b.r > tgt + 35) {
      if (this.lostSince < 0) this.lostSince = now;
      else if (now - this.lostSince >= 1500) return this.fail('lost');
    } else this.lostSince = -1;
    const err = b.r - tgt;
    const derr = this.prevErr === null ? 0 : (err - this.prevErr) / 0.01;
    this.prevErr = err;
    const turn =
      this.side * (((cfg.lkp as number) / 100) * err + ((cfg.lkd as number) / 100) * derr);
    b.drive(cfg.lspd as number, Math.max(-MAX_TURN_DEG_S, Math.min(MAX_TURN_DEG_S, turn)));
    return 0;
  }
}

/** 03 §7.4 SCAN: one slow turn, an R sample about every 2°. */
class Scan extends Beh {
  readonly name = 'SCAN';
  limit = 12000;
  private lastH = 0;
  private min: { h: number; d: number } | null = null;

  start(now: number): string | null {
    this.lastH = this.b.odom().h;
    this.b.turn(360, SCAN_DEG_S);
    this.goto(now, 'SPIN');
    return null;
  }

  tick(): number {
    const b = this.b;
    const h = b.odom().h;
    if (Math.abs(h - this.lastH) >= 2) {
      this.lastH += 2 * Math.trunc((h - this.lastH) / 2); // on a 2° grid
      const hw = Math.floor(wrapf(h));
      b.emit(`R h=${hw} d=${b.d}`);
      if (b.d >= 0 && (this.min === null || b.d < this.min.d)) this.min = { h: hw, d: b.d };
    }
    if (!b.motionDone()) return 0;
    this.data = this.min ? ` min_h=${this.min.h} min_d=${this.min.d}` : ' min_h=0 min_d=-1';
    return 1;
  }
}

/** 03 §7.5 HOME: turn toward the origin, drive there, face heading 0. */
class Home extends Beh {
  readonly name = 'HOME';
  limit = 30000;

  start(now: number): string | null {
    this.goto(now, 'AIM');
    return null;
  }

  private err(): number {
    const { x, y } = this.b.odom();
    return Math.hypot(x, y);
  }

  tick(now: number): number {
    const b = this.b;
    const { x, y, h } = b.odom();
    switch (this.step) {
      case 'AIM':
        if (this.err() < 30) {
          this.data = ` err=${Math.round(this.err())}`;
          return 1;
        }
        b.turn(wrapf((Math.atan2(-y, -x) * 180) / Math.PI - h));
        this.goto(now, 'TURN');
        return 0;
      case 'TURN':
        if (b.motionDone()) {
          b.straight(this.err());
          this.goto(now, 'GO');
        }
        return 0;
      case 'GO':
        if (b.blockedAhead()) {
          b.brake();
          return this.fail('blocked');
        }
        if (b.motionDone()) {
          b.turn(wrapf(-h));
          this.goto(now, 'FACE');
        }
        return 0;
      case 'FACE':
        if (!b.motionDone()) return 0;
        this.data = ` err=${Math.round(this.err())}`;
        return 1;
    }
    return 0;
  }
}

/** 03 §7.6 FETCH = PICK → HOME → DROP. Reports the inner behaviour's steps. */
class Fetch extends Beh {
  readonly name = 'FETCH';
  limit = 25000 + 30000 + 8000;
  private inner: Beh | null = null;
  private phase = 0;

  start(now: number): string | null {
    return this.begin(now);
  }

  private begin(now: number): string | null {
    const Kind = [Pick, Home, Drop][this.phase] as new (b: Bot, now: number) => Beh;
    this.inner = new Kind(this.b, now);
    const why = this.inner.start(now, [this.inner.name]);
    this.step = this.inner.step;
    return why;
  }

  tick(now: number): number {
    const inner = this.inner as Beh;
    let r = inner.tick(now);
    if (r === 0 && now - inner.t0 > inner.limit) r = inner.fail('timeout');
    this.step = inner.step;
    if (r < 0) return this.fail(inner.reason);
    if (r === 0) return 0;
    if (++this.phase > 2) return 1;
    const why = this.begin(now);
    return why ? this.fail(why) : 0;
  }

  override abort(): void {
    this.inner?.abort();
  }
}

/** name → (class, the caps it needs), as the hub's BEHS (02-PROTOCOL §3). */
export const BEHS: Record<string, [new (b: Bot, now: number) => Beh, string[]]> = {
  MOVE: [Move, ['drive']],
  TURN: [Turn, ['drive']],
  CAL: [Cal, []],
  PICK: [Pick, ['drive', 'lift', 'claw', 'dist']],
  DROP: [Drop, ['lift', 'claw']],
  LINE: [Line, ['drive', 'color']],
  SCAN: [Scan, ['drive', 'dist']],
  HOME: [Home, ['drive']],
  FETCH: [Fetch, ['drive', 'lift', 'claw', 'dist']],
};
