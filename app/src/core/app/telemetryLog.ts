/**
 * Telemetry log (04-APP §5.2 "Log", T8.3, roadmap P3): every `T` line while recording, with the
 * hub events and the app's sent lines that arrived in between, written out as one CSV a
 * spreadsheet opens. Framework-free; the Controller feeds it and the UI shares the file.
 */

/** 30 minutes, or 36,000 rows (30 min at the 20 Hz top rate). Whichever comes first ends it. */
export const LOG_MAX_MS = 30 * 60_000;
export const LOG_MAX_ROWS = 36_000;

/** The `T` keys in protocol order (02-PROTOCOL §4.3). Unknown keys follow, in first-seen order. */
export const T_KEYS = [
  't',
  'm',
  'a',
  'st',
  'v',
  'w',
  'x',
  'y',
  'h',
  'd',
  'c',
  'r',
  'p',
  'q',
  'lp',
  'la',
  'g',
  'bat',
  'f',
] as const;

export interface LogRow {
  /** App ms since the log started. */
  ms: number;
  /** The `T` line's raw values, exactly as the hub sent them; null for a closing row. */
  kv: Record<string, string> | null;
  /** Hub events (`OBSTACLE d=180`) and app notes (`link lost`) since the previous row. */
  events: string[];
  /** Lines the app sent since the previous row, heartbeats left out. */
  sent: string[];
}

export class TelemetryLog {
  readonly rows: LogRow[] = [];
  private readonly extra: string[] = [];
  private events: string[] = [];
  private sent: string[] = [];
  private closed = false;

  constructor(readonly startedAt: number) {}

  /** One `T` line. False once the cap is reached: the caller stops the log. */
  sample(kv: Record<string, string>, at: number): boolean {
    if (this.closed) return false;
    for (const k of Object.keys(kv))
      if (!(T_KEYS as readonly string[]).includes(k) && !this.extra.includes(k)) this.extra.push(k);
    this.rows.push({
      ms: at - this.startedAt,
      kv: { ...kv },
      events: this.events,
      sent: this.sent,
    });
    this.events = [];
    this.sent = [];
    return this.rows.length < LOG_MAX_ROWS && at - this.startedAt < LOG_MAX_MS;
  }

  /** A hub event (its raw line, `E ` dropped) or an app note; it lands on the next row. */
  event(text: string): void {
    if (!this.closed) this.events.push(text.replace(/^E /, ''));
  }

  /** A line the app sent; heartbeats (`H`) are not logged. */
  sentLine(line: string): void {
    const l = line.replace(/\n$/, '');
    if (!this.closed && l !== 'H') this.sent.push(l);
  }

  /** End the log: events or sends still waiting get a closing row of their own. */
  finish(at: number): this {
    if (!this.closed && (this.events.length || this.sent.length))
      this.rows.push({ ms: at - this.startedAt, kv: null, events: this.events, sent: this.sent });
    this.events = [];
    this.sent = [];
    this.closed = true;
    return this;
  }

  /** The columns: `ms`, the `T` keys, unknown keys, then `events` and `sent`. */
  columns(): string[] {
    return ['ms', ...T_KEYS, ...this.extra, 'events', 'sent'];
  }

  /** RFC 4180 CSV with CRLF line ends. */
  toCsv(): string {
    const keys = [...T_KEYS, ...this.extra];
    const lines = [this.columns().join(',')];
    for (const r of this.rows) {
      const cells = [String(r.ms), ...keys.map((k) => r.kv?.[k] ?? '')];
      cells.push(r.events.join(' | '), r.sent.join(' | '));
      lines.push(cells.map(csvField).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
}

/** Quote a field holding a comma, quote or line break; double its quotes. */
export function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** `mule-telemetry-2026-12-08-1432.csv` (local time when the log started). */
export function logFileName(build: string, startedAtEpochMs: number): string {
  const d = new Date(startedAtEpochMs);
  const p = (n: number) => String(n).padStart(2, '0');
  const slug =
    build
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'hub';
  return `${slug}-telemetry-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.csv`;
}
