// Macro playback (04-APP §5.4): timed (what the human sent, when) and precise (MOVE/TURN/L/G,
// each waiting for the hub to finish). Framework-free; the Controller supplies the port.
import type { Command } from '../protocol/codec';
import { lineCommand, type Step } from './macro';

export interface MacroPort {
  /** False once a stop happened since the start or the link left `ready`. */
  ok(): boolean;
  send(cmd: Command): boolean;
}

export interface MacroEnd {
  ok: boolean;
  /** Why it ended early: `aborted`, `stopped`, `refused`, or a hub reason (`blocked`, `timeout`, …). */
  reason?: string;
  /** Steps completed. */
  done: number;
}

export interface Player {
  readonly total: number;
  readonly index: number;
  start(): void;
  /** End now. `quiet` sends nothing (a stop or the stick already took over). */
  abort(reason: string, quiet?: boolean): void;
  onEvent(code: string, kv: Record<string, string>): void;
  onTelemetry(t: { lp?: number | null; g?: string }): void;
}

const STOP: Command = { c: 'S' };

abstract class Base implements Player {
  index = 0;
  protected timer: ReturnType<typeof setTimeout> | null = null;
  protected ended = false;
  abstract readonly total: number;

  constructor(
    protected readonly port: MacroPort,
    private readonly onEnd: (e: MacroEnd) => void,
  ) {}

  abstract start(): void;
  abstract onEvent(code: string, kv: Record<string, string>): void;
  abstract onTelemetry(t: { lp?: number | null; g?: string }): void;

  abort(reason: string, quiet = false): void {
    if (this.ended) return;
    if (!quiet && this.port.ok()) this.halt();
    this.end({ ok: false, reason, done: this.index });
  }

  /** Stop what this player set moving (a user Abort). */
  protected abstract halt(): void;

  protected end(e: MacroEnd): void {
    if (this.ended) return;
    this.ended = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.onEnd(e);
  }

  protected send(cmd: Command): boolean {
    if (!this.port.ok()) {
      this.end({ ok: false, reason: 'stopped', done: this.index });
      return false;
    }
    if (!this.port.send(cmd)) {
      this.end({ ok: false, reason: 'refused', done: this.index });
      return false;
    }
    return true;
  }
}

/**
 * Re-sends each recorded step at its offset. Ends with `D 0 0` (and `J 0` after a jog), so a
 * macro never leaves a motor running.
 */
export class TimedPlayer extends Base {
  readonly total: number;
  private t0 = 0;
  private readonly cmds: Command[];
  private drove = false;
  private jogged = false;

  constructor(
    private readonly steps: readonly Step[],
    port: MacroPort,
    onEnd: (e: MacroEnd) => void,
    private readonly now: () => number = () => Date.now(),
  ) {
    super(port, onEnd);
    this.total = steps.length;
    this.cmds = steps.map(([, l]) => lineCommand(l, 'timed') ?? { c: 'S' });
  }

  start(): void {
    this.t0 = this.now();
    this.next();
  }

  /** Timed playback does not wait on the hub. */
  onEvent(): void {}
  onTelemetry(): void {}

  private next(): void {
    if (this.ended) return;
    if (this.index >= this.total) {
      if (this.drove && !this.send({ c: 'D', s: 0, t: 0 })) return;
      if (this.jogged && !this.send({ c: 'J', v: 0 })) return;
      this.end({ ok: true, done: this.index });
      return;
    }
    const wait = this.t0 + (this.steps[this.index]?.[0] ?? 0) - this.now();
    if (wait > 0) {
      this.timer = setTimeout(() => this.fire(), wait);
      return;
    }
    this.fire();
  }

  private fire(): void {
    this.timer = null;
    const cmd = this.cmds[this.index] ?? STOP;
    if (!this.send(cmd)) return;
    if (cmd.c === 'D') this.drove = !(cmd.s === 0 && cmd.t === 0);
    if (cmd.c === 'J') this.jogged = cmd.v !== 0;
    this.index++;
    this.next();
  }

  protected halt(): void {
    this.port.send({ c: 'D', s: 0, t: 0 });
    if (this.jogged) this.port.send({ c: 'J', v: 0 });
  }
}

/** Extra time on top of the hub's own MOVE/TURN timeout before the app gives up. */
export const PRECISE_MARGIN_MS = 2000;
export const LIFT_WAIT_MS = 8000;
export const GRAB_WAIT_MS = 6000;
export const OPEN_WAIT_MS = 3000;
/** A lift step is done once `lp` is this close to its target. */
export const LIFT_TOL = 3;

type Wait = { k: 'auto'; name: string } | { k: 'lift'; p: number } | { k: 'grab' } | { k: 'open' };

/** Runs precise lines one at a time; the first failure ends the run. */
export class PrecisePlayer extends Base {
  readonly total: number;
  private wait: Wait | null = null;
  private readonly cmds: Command[];

  constructor(lines: readonly string[], port: MacroPort, onEnd: (e: MacroEnd) => void) {
    super(port, onEnd);
    this.total = lines.length;
    this.cmds = lines.map((l) => lineCommand(l, 'precise') ?? { c: 'S' });
  }

  start(): void {
    this.next();
  }

  private next(): void {
    if (this.ended) return;
    if (this.index >= this.total) {
      this.end({ ok: true, done: this.index });
      return;
    }
    const cmd = this.cmds[this.index] ?? STOP;
    let ms = 0;
    switch (cmd.c) {
      case 'A': {
        const v = Math.abs(Number(cmd.args?.[0] ?? 0));
        // The hub's own limits (03-HUB-MULE: MOVE |mm|/50 + 3 s, TURN |deg|/30 + 3 s) plus a margin.
        ms = (cmd.name === 'MOVE' ? v * 20 : (v * 1000) / 30) + 3000 + PRECISE_MARGIN_MS;
        this.wait = { k: 'auto', name: cmd.name };
        break;
      }
      case 'L':
        ms = LIFT_WAIT_MS;
        this.wait = { k: 'lift', p: cmd.p };
        break;
      case 'G':
        if (cmd.mode === 'C') {
          ms = GRAB_WAIT_MS;
          this.wait = { k: 'grab' };
        } else if (cmd.mode === 'O') {
          ms = OPEN_WAIT_MS;
          this.wait = { k: 'open' };
        } else this.wait = null;
        break;
      default:
        this.wait = null;
    }
    if (!this.send(cmd)) return;
    if (!this.wait) {
      this.stepDone();
      return;
    }
    this.timer = setTimeout(() => this.fail('timeout'), ms);
  }

  private stepDone(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.wait = null;
    this.index++;
    this.next();
  }

  private fail(reason: string): void {
    this.wait = null;
    this.end({ ok: false, reason, done: this.index });
  }

  onEvent(code: string, kv: Record<string, string>): void {
    const w = this.wait;
    if (!w || this.ended) return;
    if (code === 'ERR') return this.fail(kv.code ?? 'error');
    switch (w.k) {
      case 'auto':
        if ((code === 'AUTO_DONE' || code === 'AUTO_FAIL') && kv.name === w.name)
          return code === 'AUTO_DONE' ? this.stepDone() : this.fail(kv.reason ?? 'failed');
        break;
      case 'lift':
        if (code === 'LIFT_STALL') return this.fail('lift_stall');
        break;
      case 'grab':
        if (code === 'GRAB_OK') return this.stepDone();
        if (code === 'GRAB_EMPTY') return this.fail('grab_empty');
        if (code === 'GRAB_TIMEOUT') return this.fail('grab_timeout');
        break;
      default:
        break;
    }
  }

  onTelemetry(t: { lp?: number | null; g?: string }): void {
    const w = this.wait;
    if (!w || this.ended) return;
    if (w.k === 'lift') {
      if (t.lp === null) return this.fail('missing_lift');
      if (typeof t.lp === 'number' && Math.abs(t.lp - w.p) <= LIFT_TOL) this.stepDone();
    } else if (w.k === 'open' && (t.g === 'OPEN' || t.g === 'NA')) {
      if (t.g === 'NA') return this.fail('missing_claw');
      this.stepDone();
    }
  }

  protected halt(): void {
    if (this.wait?.k === 'auto') this.port.send({ c: 'A', name: 'STOP' });
    else this.port.send({ c: 'S' });
  }
}
