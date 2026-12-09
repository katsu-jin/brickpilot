import { describe, expect, it } from 'vitest';
import { checkRaw, formatLog, kindOf, linkPanel, MAX_RAW, visible } from '../src/core/app/console';
import { parse, type Identity } from '../src/core/protocol/codec';
import type { ConsoleLine } from '../src/core/state/store';

const L = (dir: 'in' | 'out', text: string, extra: Partial<ConsoleLine> = {}): ConsoleLine => ({
  at: new Date(2026, 11, 5, 20, 41, 2, 7).getTime(),
  dir,
  text,
  ...extra,
});

describe('console (04-APP §5.5)', () => {
  const lines = [
    L('out', '?'),
    L('in', 'I proto=1 build=MULE'),
    L('in', 'E READY'),
    L('in', '# cal ok'),
    L('out', 'D 30 0', { n: 4 }),
    L('out', 'd 1', { void: 'commands are uppercase: D, not d' }),
  ];
  const withH = [...lines, L('out', 'H', { n: 3 })];
  const tel = [L('in', 'T d=1'), L('in', 'T d=2')];

  it('kinds', () => {
    expect(lines.map(kindOf)).toEqual(['sent', 'reply', 'event', 'log', 'sent', 'sent']);
    expect(tel.map(kindOf)).toEqual(['telemetry', 'telemetry']);
  });

  it('filters: All hides telemetry, Telemetry shows only its ring', () => {
    expect(visible(withH, tel, 'all')).toEqual(lines); // heartbeats never listed
    expect(visible(withH, tel, 'sent')).toHaveLength(3);
    expect(visible(lines, tel, 'telemetry')).toBe(tel);
    expect(visible(lines, tel, 'events').map((l) => l.text)).toEqual(['E READY']);
    expect(visible(lines, tel, 'log').map((l) => l.text)).toEqual(['# cal ok']);
    expect(visible(lines, tel, 'sent')).toHaveLength(3);
  });

  it('checkRaw: trims, limits length, wants an uppercase command', () => {
    expect(checkRaw('  C hz 2 ')).toEqual({ ok: true, line: 'C hz 2' });
    expect(checkRaw('?')).toEqual({ ok: true, line: '?' });
    expect(checkRaw('')).toEqual({ ok: false, reason: 'type a command first, like ?' });
    expect(checkRaw('x').ok).toBe(false);
    expect(checkRaw('d 30 0')).toEqual({ ok: false, reason: 'commands are uppercase: D, not d' });
    expect(checkRaw('1 2')).toEqual({ ok: false, reason: 'start with a command, like ? or D' });
    expect(checkRaw('D é')).toEqual({ ok: false, reason: 'use plain ASCII letters and digits' });
    expect(checkRaw('C ' + 'a'.repeat(MAX_RAW - 2)).ok).toBe(true);
    expect(checkRaw('C ' + 'a'.repeat(MAX_RAW - 1))).toEqual({
      ok: false,
      reason: `too long: ${MAX_RAW + 1} of ${MAX_RAW} characters`,
    });
  });

  it('formatLog: time, direction, repeats and refusals in plain text', () => {
    expect(formatLog(lines).split('\n')).toEqual([
      '20:41:02.007 > ?',
      '20:41:02.007 < I proto=1 build=MULE',
      '20:41:02.007 < E READY',
      '20:41:02.007 < # cal ok',
      '20:41:02.007 > D 30 0  (x4)',
      '20:41:02.007 x d 1  (not sent: commands are uppercase: D, not d)',
    ]);
  });

  it('linkPanel: dashes before a session, formatted values after', () => {
    expect(linkPanel({})).toEqual({
      writesPerSec: '–',
      latency: '–',
      dropped: '–',
      payload: '–',
      firmware: '–',
      program: '–',
      proto: '–',
    });
    const id = parse('I proto=1 build=MULE ver=0.1.0 fw=v3.6.1') as Identity;
    const stats = {
      writes: 9,
      bytes: 90,
      writesPerSec: 4,
      avgLatencyMs: 9.24,
      droppedDrive: 3,
      errors: 0,
    };
    expect(linkPanel({ stats, maxPayload: 100, identity: id })).toEqual({
      writesPerSec: '4',
      latency: '9.2 ms',
      dropped: '3',
      payload: '100 B',
      firmware: 'v3.6.1',
      program: 'MULE 0.1.0',
      proto: 'SP1',
    });
    expect(linkPanel({ stats: { ...stats, avgLatencyMs: 23.6 }, firmware: 'v3.5.0' }).latency).toBe(
      '24 ms',
    );
    expect(linkPanel({ firmware: 'v3.5.0' }).firmware).toBe('v3.5.0');
  });
});
