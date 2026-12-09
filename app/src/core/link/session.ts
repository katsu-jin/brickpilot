// Session (04-APP §4.5, 02-PROTOCOL §6): handshake with auto-start, version check, config replay,
// `E READY` → `?`, and auto-reconnect after a lost link.
import { STATUS } from '../ble/pybricks';
import { LineSplitter } from '../protocol/lineSplitter';
import { encode, parse, type HubLine, type Identity } from '../protocol/codec';
import { Listeners, toError } from '../transport/listeners';
import type { LinkState, Transport } from '../transport/types';
import { SendQueue } from './sendQueue';

/** Highest SP1 `proto` this app understands. */
export const APP_MAX_PROTO = 1;
export const HANDSHAKE_TIMEOUT_MS = 3000;
/** Reconnect delays after a lost link: about 23 s in all, past the hub's `rejoin` exit (5 s). */
export const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 8000];

/**
 * idle → connecting → (starting →) handshaking → ready.
 * not_running: connected, program stopped. no_reply: `?` got no `I` within 3 s.
 * lost: retrying (see `attempt`). gave_up: retries used up; the user taps Reconnect.
 * Motion controls are enabled only in `ready`.
 */
export type SessionState =
  | 'idle'
  | 'connecting'
  | 'not_running'
  | 'starting'
  | 'handshaking'
  | 'no_reply'
  | 'ready'
  | 'incompatible'
  | 'lost'
  | 'gave_up'
  | 'error';

export interface SessionSettings {
  autoStart: boolean;
  slot: number;
  /** Telemetry rate sent as `C hz` after every `I`. */
  hz: number;
  /** Saved config keys, replayed after every `I`. */
  config: Record<string, string | number>;
}

export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  autoStart: true,
  slot: 0,
  hz: 10,
  config: {},
};

export interface SessionOptions {
  /** Read fresh at each handshake, so Settings changes apply on the next connect. */
  settings?: () => SessionSettings;
  handshakeTimeoutMs?: number;
  backoffMs?: number[];
}

export class Session {
  readonly queue: SendQueue;
  identity: Identity | null = null;
  lastError: Error | undefined;
  /** 1-based reconnect attempt while `lost`. */
  attempt = 0;
  private current: SessionState = 'idle';
  private readonly splitter: LineSplitter;
  private readonly settings: () => SessionSettings;
  private readonly handshakeMs: number;
  private readonly backoff: number[];
  private awaitingStatus = false;
  private running = false;
  private reconnecting = false;
  private attemptInFlight = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly states = new Listeners<[SessionState]>();
  private readonly lines = new Listeners<[HubLine]>();
  private readonly statuses = new Listeners<[number]>();

  constructor(
    readonly transport: Transport,
    opts: SessionOptions = {},
  ) {
    this.settings = opts.settings ?? (() => DEFAULT_SESSION_SETTINGS);
    this.handshakeMs = opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
    this.backoff = opts.backoffMs ?? RECONNECT_BACKOFF_MS;
    this.queue = new SendQueue(transport);
    this.splitter = new LineSplitter((l) => this.handleLine(l));
    transport.onBytes((b) => this.splitter.push(b));
    transport.onStatus((f) => this.handleStatus(f));
    transport.onState((s, err) => this.handleLink(s, err));
  }

  get state(): SessionState {
    return this.current;
  }

  get maxAttempts(): number {
    return this.backoff.length;
  }

  /** True only when motion commands may be sent. */
  get ready(): boolean {
    return this.current === 'ready';
  }

  onState(cb: (s: SessionState) => void): void {
    this.states.add(cb);
  }

  /** Every parsed hub line. */
  onLine(cb: (l: HubLine) => void): void {
    this.lines.add(cb);
  }

  /** Every line sent to the hub. */
  onSent(cb: (line: string) => void): void {
    this.queue.onSent(cb);
  }

  onStatus(cb: (flags: number) => void): void {
    this.statuses.add(cb);
  }

  /** User tap: first connect (opens the chooser on BLE), or Reconnect after `gave_up`. */
  async connect(): Promise<void> {
    this.stopRetrying();
    this.lastError = undefined;
    this.attemptInFlight = true; // a failed manual reconnect doesn't start the auto-retry cycle
    try {
      await this.transport.connect();
    } catch (e) {
      this.lastError = toError(e);
      // Transport state events already moved us to idle / error; a failed reconnect stays lost.
      if (this.transport.state === 'lost') this.set('gave_up');
    } finally {
      this.attemptInFlight = false;
    }
  }

  async disconnect(): Promise<void> {
    this.stopRetrying();
    this.queue.stop();
    await this.transport.disconnect();
    this.set('idle');
  }

  /** Ask the hub who it is again (Refresh). */
  refresh(): void {
    this.queue.send({ c: '?' });
  }

  /** Start the hub program (auto-start, or the "Start program" button). Slot first, then none. */
  async startProgram(): Promise<void> {
    this.set('starting');
    this.clearTimer();
    try {
      await this.transport.startProgram(this.settings().slot);
    } catch {
      try {
        await this.transport.startProgram();
      } catch (e) {
        this.lastError = toError(e);
        if (this.current === 'starting') this.set('not_running');
        return;
      }
    }
    // The running flag arrives in a later status report; give up waiting after the timeout.
    if (this.current === 'starting')
      this.timer = setTimeout(() => {
        if (this.current === 'starting') this.set('not_running');
      }, this.handshakeMs);
  }

  private set(s: SessionState): void {
    if (s === this.current && s !== 'lost') return;
    this.current = s;
    this.states.emit(s);
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private stopRetrying(): void {
    this.clearTimer();
    this.reconnecting = false;
    this.attemptInFlight = false;
    this.attempt = 0;
  }

  private handleLink(s: LinkState, err?: Error): void {
    if (err) this.lastError = err;
    switch (s) {
      case 'connecting':
        if (!this.reconnecting) this.set('connecting');
        break;
      case 'connected':
        this.stopRetrying();
        this.splitter.reset();
        this.identity = null;
        this.running = false;
        this.awaitingStatus = true;
        this.set('connecting');
        break;
      case 'lost':
        this.queue.stop();
        this.running = false;
        this.awaitingStatus = false;
        if (this.attemptInFlight) break; // that attempt's own catch schedules the next one
        if (!this.reconnecting) {
          this.reconnecting = true;
          this.attempt = 0;
          this.clearTimer();
        }
        this.scheduleReconnect();
        break;
      case 'idle':
        this.stopRetrying();
        this.queue.stop();
        this.running = false;
        this.set('idle');
        break;
      case 'error':
        this.stopRetrying();
        this.queue.stop();
        this.running = false;
        this.set('error');
        break;
    }
  }

  private scheduleReconnect(): void {
    if (this.attempt >= this.backoff.length) {
      this.reconnecting = false;
      this.set('gave_up');
      return;
    }
    const delay = this.backoff[this.attempt] ?? 0;
    this.attempt++;
    this.set('lost');
    this.timer = setTimeout(() => void this.tryReconnect(), delay);
  }

  private async tryReconnect(): Promise<void> {
    if (!this.reconnecting) return;
    this.attemptInFlight = true;
    try {
      await this.transport.connect();
      this.attemptInFlight = false;
    } catch (e) {
      this.attemptInFlight = false;
      this.lastError = toError(e);
      if (this.reconnecting) this.scheduleReconnect();
    }
  }

  private handleStatus(flags: number): void {
    this.statuses.emit(flags);
    if (this.transport.state !== 'connected') return;
    const run = (flags & STATUS.PROGRAM_RUNNING) !== 0;
    if (this.awaitingStatus) {
      this.awaitingStatus = false;
      this.running = run;
      if (run) this.handshake();
      else if (this.settings().autoStart) void this.startProgram();
      else this.set('not_running');
      return;
    }
    if (run && !this.running) {
      this.running = true;
      this.handshake();
    } else if (!run && this.running) {
      // Program ended (centre button, rejoin exit, crash). Don't restart it behind the user's back.
      this.running = false;
      this.clearTimer();
      this.queue.stop();
      this.set('not_running');
    }
  }

  private handshake(): void {
    this.clearTimer();
    this.queue.start();
    this.queue.send({ c: '?' });
    this.set('handshaking');
    this.timer = setTimeout(() => {
      if (this.current === 'handshaking') this.set('no_reply');
    }, this.handshakeMs);
  }

  private handleLine(raw: string): void {
    const line = parse(raw);
    this.lines.emit(line); // listeners see the line before anything it triggers
    if (line.kind === 'identity') this.handleIdentity(line);
    else if (line.kind === 'event' && line.code === 'READY' && this.running) this.handshake();
  }

  private handleIdentity(id: Identity): void {
    this.identity = id;
    if (!this.running) return;
    this.clearTimer();
    if (id.proto === null || id.proto > APP_MAX_PROTO) {
      this.queue.clearDrive();
      this.set('incompatible');
      return;
    }
    const s = this.settings();
    this.queue.send({ c: 'C', key: 'hz', value: s.hz });
    for (const [key, value] of Object.entries(s.config)) {
      if (key === 'hz') continue;
      try {
        encode({ c: 'C', key, value });
        this.queue.send({ c: 'C', key, value });
      } catch (e) {
        console.warn(`session: skipping saved config ${key}=${value}`, e);
      }
    }
    this.set('ready');
  }
}
