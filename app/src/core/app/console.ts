// Console logic (04-APP §5.5): line kinds, filters, raw-line checks, the copied log and the link
// panel's values. Framework-free; the Console screen only renders what these return.
import type { LinkStats } from '../link/sendQueue';
import { MAX_CMD_LINE, type Identity } from '../protocol/codec';
import type { ConsoleLine } from '../state/store';

/** Characters a typed line may have; the `\n` the app adds makes it MAX_CMD_LINE bytes. */
export const MAX_RAW = MAX_CMD_LINE - 1;

export type LineKind = 'sent' | 'event' | 'log' | 'telemetry' | 'reply';
export type Filter = 'all' | 'events' | 'telemetry' | 'log' | 'sent';

export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'events', label: 'Events' },
  { id: 'telemetry', label: 'Telemetry' },
  { id: 'log', label: 'Log' },
  { id: 'sent', label: 'Sent' },
];

export function kindOf(l: ConsoleLine): LineKind {
  if (l.dir === 'out') return 'sent';
  if (l.text.startsWith('E ')) return 'event';
  if (l.text.startsWith('#')) return 'log';
  if (l.text.startsWith('T ')) return 'telemetry';
  return 'reply';
}

const KIND_OF_FILTER: Record<Exclude<Filter, 'all' | 'telemetry'>, LineKind> = {
  events: 'event',
  log: 'log',
  sent: 'sent',
};

/** The 250 ms keep-alive. It shows in the link panel's writes, not as log rows. */
const isHeartbeat = (l: ConsoleLine) => l.dir === 'out' && !l.void && l.text === 'H';

/**
 * The rows a filter shows, oldest first. Telemetry lives in its own ring: only the Telemetry
 * filter lists it; everywhere else it is the one live row. Heartbeats are never listed.
 */
export function visible(lines: ConsoleLine[], telemetry: ConsoleLine[], f: Filter): ConsoleLine[] {
  if (f === 'telemetry') return telemetry;
  if (f === 'all') return lines.filter((l) => !isHeartbeat(l));
  const k = KIND_OF_FILTER[f];
  return lines.filter((l) => kindOf(l) === k && !isHeartbeat(l));
}

export type RawCheck = { ok: true; line: string } | { ok: false; reason: string };

/** Validate a typed SP1 line: one line, printable ASCII, ≤ MAX_RAW characters, uppercase command. */
export function checkRaw(input: string): RawCheck {
  const text = input.trim();
  if (!text) return { ok: false, reason: 'type a command first, like ?' };
  if (!/^[\x20-\x7e]+$/.test(text))
    return { ok: false, reason: 'use plain ASCII letters and digits' };
  if (text.length > MAX_RAW)
    return { ok: false, reason: `too long: ${text.length} of ${MAX_RAW} characters` };
  const cmd = text.split(' ', 1)[0] ?? '';
  if (!/^([A-Z]+|\?)$/.test(cmd)) {
    const up = cmd.toUpperCase();
    return /^[A-Z]+$/.test(up)
      ? { ok: false, reason: `commands are uppercase: ${up}, not ${cmd}` }
      : { ok: false, reason: 'start with a command, like ? or D' };
  }
  return { ok: true, line: text };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Local wall-clock time, `HH:MM:SS`. */
export function clock(at: number): string {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Plain-text log for the clipboard: `HH:MM:SS.mmm > line`, `<` for received, `x` for refused. */
export function formatLog(lines: ConsoleLine[]): string {
  return lines
    .map((l) => {
      const ms = pad(new Date(l.at).getMilliseconds(), 3);
      const mark = l.void ? 'x' : l.dir === 'out' ? '>' : '<';
      const extra = l.void ? `  (not sent: ${l.void})` : l.n && l.n > 1 ? `  (x${l.n})` : '';
      return `${clock(l.at)}.${ms} ${mark} ${l.text}${extra}`;
    })
    .join('\n');
}

export interface LinkPanel {
  writesPerSec: string;
  latency: string;
  dropped: string;
  payload: string;
  firmware: string;
  program: string;
  proto: string;
}

const DASH = '–';

/** The link panel's values, formatted. Every input may be missing (no session yet). */
export function linkPanel(p: {
  stats?: LinkStats | null;
  maxPayload?: number | null;
  identity?: Identity | null;
  firmware?: string | null;
}): LinkPanel {
  const s = p.stats;
  const id = p.identity;
  const ms = s && s.avgLatencyMs > 0 ? s.avgLatencyMs : null;
  return {
    writesPerSec: s ? String(s.writesPerSec) : DASH,
    latency: ms === null ? DASH : `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`,
    dropped: s ? String(s.droppedDrive) : DASH,
    payload: p.maxPayload ? `${p.maxPayload} B` : DASH,
    firmware: id?.fw || p.firmware || DASH,
    program: id?.build ? `${id.build} ${id.ver || ''}`.trim() : DASH,
    proto: id?.proto != null ? `SP${id.proto}` : DASH,
  };
}
