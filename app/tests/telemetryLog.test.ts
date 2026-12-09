import { describe, expect, it } from 'vitest';
import {
  csvField,
  LOG_MAX_MS,
  LOG_MAX_ROWS,
  logFileName,
  TelemetryLog,
} from '../src/core/app/telemetryLog';

const kv = (s: string) =>
  Object.fromEntries(s.split(' ').map((t) => t.split('=') as [string, string]));

describe('TelemetryLog (04-APP §5.2 Log)', () => {
  it('writes one row per T line, raw values in protocol order, ms from the start', () => {
    const log = new TelemetryLog(1000);
    log.sample(kv('t=500 m=MAN a=- v=0 d=-1 c=NONE f=-'), 1000);
    log.sample(kv('t=600 m=MAN a=- v=152 d=412 f=G'), 1100);
    const lines = log.toCsv().split('\r\n');
    expect(lines[0]).toBe('ms,t,m,a,st,v,w,x,y,h,d,c,r,p,q,lp,la,g,bat,f,events,sent');
    expect(lines[1]).toBe('0,500,MAN,-,,0,,,,,-1,NONE,,,,,,,,-,,');
    expect(lines[2]).toBe('100,600,MAN,-,,152,,,,,412,,,,,,,,,G,,');
    expect(lines.at(-1)).toBe(''); // CRLF after the last row
  });

  it('puts unknown keys after the known ones, in first-seen order', () => {
    const log = new TelemetryLog(0);
    log.sample(kv('t=1 zz=9'), 0);
    log.sample(kv('t=2 aa=3 zz=8'), 100);
    expect(log.columns().slice(-4)).toEqual(['zz', 'aa', 'events', 'sent']);
    expect(log.toCsv().split('\r\n')[1]).toMatch(/,9,,,$/);
  });

  it('events and sent lines land on the next row; heartbeats are left out', () => {
    const log = new TelemetryLog(0);
    log.sentLine('D 60 0\n');
    log.sentLine('H\n');
    log.event('E OBSTACLE d=180');
    log.event('link lost');
    log.sample(kv('t=1'), 50);
    log.sample(kv('t=2'), 150);
    expect(log.rows[0]).toMatchObject({
      events: ['OBSTACLE d=180', 'link lost'],
      sent: ['D 60 0'],
    });
    expect(log.rows[1]).toMatchObject({ events: [], sent: [] });
    expect(log.toCsv()).toContain(',OBSTACLE d=180 | link lost,D 60 0\r\n');
  });

  it('finish gives waiting events a closing row with empty T cells, then takes nothing more', () => {
    const log = new TelemetryLog(0);
    log.sample(kv('t=1'), 0);
    log.sentLine('X');
    log.event('E ESTOP src=app');
    log.finish(400);
    expect(log.rows).toHaveLength(2);
    expect(log.rows[1]).toEqual({ ms: 400, kv: null, events: ['ESTOP src=app'], sent: ['X'] });
    expect(log.sample(kv('t=2'), 500)).toBe(false);
    log.event('late');
    expect(log.rows).toHaveLength(2);
    expect(new TelemetryLog(0).finish(9).rows).toHaveLength(0);
  });

  it('says stop at 36,000 rows or 30 minutes', () => {
    const log = new TelemetryLog(0);
    for (let i = 0; i < LOG_MAX_ROWS - 1; i++) expect(log.sample({ t: '1' }, i)).toBe(true);
    expect(log.sample({ t: '1' }, LOG_MAX_ROWS)).toBe(false);
    const slow = new TelemetryLog(0);
    expect(slow.sample({ t: '1' }, LOG_MAX_MS - 1)).toBe(true);
    expect(slow.sample({ t: '1' }, LOG_MAX_MS)).toBe(false);
  });

  it('quotes fields with commas, quotes or line breaks', () => {
    expect(csvField('D 60 0')).toBe('D 60 0');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('x\ny')).toBe('"x\ny"');
  });

  it('names the file after the build and the local start time', () => {
    const at = new Date(2026, 11, 8, 14, 32).getTime();
    expect(logFileName('mule', at)).toBe('mule-telemetry-2026-12-08-1432.csv');
    expect(logFileName('', at)).toBe('hub-telemetry-2026-12-08-1432.csv');
    expect(logFileName('My Bot!', at)).toBe('my-bot-telemetry-2026-12-08-1432.csv');
  });
});
