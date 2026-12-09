import type { LinkState } from './types';

/** Tiny fan-out list; one listener throwing doesn't stop the others. */
export class Listeners<A extends unknown[]> {
  private cbs: ((...args: A) => void)[] = [];

  add(cb: (...args: A) => void): void {
    this.cbs.push(cb);
  }

  emit(...args: A): void {
    for (const cb of this.cbs) {
      try {
        cb(...args);
      } catch (e) {
        console.error(e);
      }
    }
  }
}

/** Shared callback plumbing for every Transport implementation. */
export abstract class TransportBase {
  protected readonly bytes = new Listeners<[Uint8Array]>();
  protected readonly status = new Listeners<[number, number | undefined]>();
  protected readonly states = new Listeners<[LinkState, Error | undefined]>();
  private current: LinkState = 'idle';

  get state(): LinkState {
    return this.current;
  }

  protected setState(s: LinkState, err?: Error): void {
    this.current = s;
    this.states.emit(s, err);
  }

  onBytes(cb: (b: Uint8Array) => void): void {
    this.bytes.add(cb);
  }

  onStatus(cb: (flags: number, programId?: number) => void): void {
    this.status.add(cb);
  }

  onState(cb: (s: LinkState, err?: Error) => void): void {
    this.states.add(cb);
  }
}

export function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}
