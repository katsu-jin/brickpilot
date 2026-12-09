// bytes → lines (04-APP §4.2). Lines come out without `\n`; every `\r` is stripped; empty lines are skipped.

export const MAX_TAIL = 4096;

export class LineSplitter {
  private tail = '';
  /** True while dropping the rest of an overlong line, up to its `\n`. */
  private discarding = false;
  private readonly dec = new TextDecoder();

  constructor(
    private readonly onLine: (line: string) => void,
    private readonly maxTail = MAX_TAIL,
  ) {}

  push(bytes: Uint8Array): void {
    this.tail += this.dec.decode(bytes, { stream: true });
    let nl: number;
    while ((nl = this.tail.indexOf('\n')) >= 0) {
      const line = this.tail.slice(0, nl).replace(/\r/g, '');
      this.tail = this.tail.slice(nl + 1);
      if (this.discarding) this.discarding = false;
      else if (line.length > 0) this.onLine(line);
    }
    if (this.tail.length > this.maxTail) {
      console.warn(`lineSplitter: no newline in ${this.tail.length} chars; dropping the line`);
      this.tail = '';
      this.discarding = true;
    }
  }

  /** Forget any partial line (call on a new connection). */
  reset(): void {
    this.tail = '';
    this.discarding = false;
  }
}
