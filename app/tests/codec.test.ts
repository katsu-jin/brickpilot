import { describe, expect, it } from 'vitest';
import {
  checkLine,
  CodecError,
  encode,
  parse,
  type Command,
  type Identity,
  type Telemetry,
} from '../src/core/protocol/codec';

describe('codec.encode', () => {
  const cases: [Command, string][] = [
    [{ c: '?' }, '?\n'],
    [{ c: 'H' }, 'H\n'],
    [{ c: 'S' }, 'S\n'],
    [{ c: 'X' }, 'X\n'],
    [{ c: 'Z' }, 'Z\n'],
    [{ c: 'D', s: -100, t: -100 }, 'D -100 -100\n'],
    [{ c: 'D', s: 60, t: 0 }, 'D 60 0\n'],
    [{ c: 'L', p: 35 }, 'L 35\n'],
    [{ c: 'J', v: -40 }, 'J -40\n'],
    [{ c: 'G', mode: 'O' }, 'G O\n'],
    [{ c: 'G', mode: 'C' }, 'G C\n'],
    [{ c: 'G', mode: 'F' }, 'G F\n'],
    [{ c: 'A', name: 'PICK' }, 'A PICK\n'],
    [{ c: 'A', name: 'MOVE', args: [300] }, 'A MOVE 300\n'],
    [{ c: 'A', name: 'LINE', args: ['R'] }, 'A LINE R\n'],
    [{ c: 'C', key: 'hz', value: 10 }, 'C hz 10\n'],
    [{ c: 'C', key: 'lcol', value: 'GREEN' }, 'C lcol GREEN\n'],
    [{ c: 'B', freq: 440, ms: 100 }, 'B 440 100\n'],
    [{ c: 'W', text: 'HI MULE' }, 'W HI MULE\n'],
  ];
  it.each(cases)('%j → %j', (cmd, line) => {
    expect(encode(cmd)).toBe(line);
  });

  const bad: Command[] = [
    { c: 'D', s: 101, t: 0 },
    { c: 'D', s: 0, t: -101 },
    { c: 'D', s: 1.5, t: 0 },
    { c: 'D', s: NaN, t: 0 },
    { c: 'L', p: -1 },
    { c: 'L', p: 101 },
    { c: 'J', v: 200 },
    { c: 'G', mode: 'Q' as 'O' },
    { c: 'A', name: 'DANCE' as 'PICK' },
    { c: 'A', name: 'MOVE', args: [1.5] },
    { c: 'A', name: 'LINE', args: ['L R'] },
    { c: 'C', key: 'Hz', value: 1 },
    { c: 'C', key: 'hz', value: '' },
    { c: 'C', key: 'hz', value: 'a b' },
    { c: 'B', freq: 99, ms: 100 },
    { c: 'B', freq: 440, ms: 301 },
    { c: 'W', text: '' },
    { c: 'W', text: 'THIRTEEN CHRS' },
    { c: 'W', text: 'héllo' },
  ];
  it.each(bad)('rejects %j', (cmd) => {
    expect(() => encode(cmd)).toThrow(CodecError);
  });

  it('rejects lines over 48 bytes', () => {
    const key = 'k'.repeat(30);
    expect(() => encode({ c: 'C', key, value: 'v'.repeat(15) })).toThrow(/limit is 48/);
    expect(encode({ c: 'C', key, value: 'v'.repeat(14) })).toHaveLength(48);
  });

  it('checkLine accepts one ASCII line and rejects the rest', () => {
    expect(checkLine('D 1 2\n')).toBe('D 1 2\n');
    expect(() => checkLine('D 1 2')).toThrow(CodecError);
    expect(() => checkLine('D 1\nD 2\n')).toThrow(CodecError);
    expect(() => checkLine('W é\n')).toThrow(CodecError);
    expect(() => checkLine('\n')).toThrow(CodecError);
  });
});

describe('codec.parse', () => {
  it('I: identity with ports, roles, caps and cal', () => {
    const l = parse(
      'I proto=1 build=MULE ver=0.1.0 fw=v4.1.1 name=MULE ports=A:49,B:49,C:48,D:48,E:62,F:0 roles=left:A,right:B,lift:C caps=drive,lift,claw cal=lift:ok,claw:fail extra=1',
    ) as Identity;
    expect(l.kind).toBe('identity');
    expect(l.proto).toBe(1);
    expect(l.build).toBe('MULE');
    expect(l.ver).toBe('0.1.0');
    expect(l.fw).toBe('v4.1.1');
    expect(l.name).toBe('MULE');
    expect(l.ports).toEqual({ A: 49, B: 49, C: 48, D: 48, E: 62, F: 0 });
    expect(l.roles).toEqual({ left: 'A', right: 'B', lift: 'C' });
    expect(l.caps).toEqual(['drive', 'lift', 'claw']);
    expect(l.cal).toEqual({ lift: 'ok', claw: 'fail' });
    expect(l.kv.extra).toBe('1');
  });

  it('I: missing or junk proto is null', () => {
    expect((parse('I build=MULE') as Identity).proto).toBeNull();
    expect((parse('I proto=x') as Identity).proto).toBeNull();
    expect((parse('I proto=1 caps=-') as Identity).caps).toEqual([]);
  });

  it('K: numbers parsed, strings kept', () => {
    const l = parse('K hz=10 ledge=L lcol=GREEN stop=120');
    expect(l).toMatchObject({
      kind: 'config',
      values: { hz: 10, ledge: 'L', lcol: 'GREEN', stop: 120 },
    });
  });

  it('T: typed view, -1 → null for d and lp, unknown keys kept', () => {
    const l = parse(
      'T t=73410 m=AUTO a=PICK st=APPROACH v=152 w=-20 x=1204 y=-340 h=87 d=-1 c=RED r=34 p=-2 q=1 lp=-1 la=211 g=HOLD bat=7890 f=GO zz=9',
    ) as Telemetry;
    expect(l).toMatchObject({
      kind: 'telemetry',
      t: 73410,
      m: 'AUTO',
      a: 'PICK',
      st: 'APPROACH',
      v: 152,
      w: -20,
      x: 1204,
      y: -340,
      h: 87,
      d: null,
      c: 'RED',
      r: 34,
      p: -2,
      q: 1,
      lp: null,
      la: 211,
      g: 'HOLD',
      bat: 7890,
      f: ['G', 'O'],
    });
    expect(l.kv.zz).toBe('9');
  });

  it('T: dashes mean none', () => {
    const l = parse('T t=1 m=MAN a=- d=412 c=- lp=35 f=-') as Telemetry;
    expect(l.a).toBeNull();
    expect(l.c).toBeNull();
    expect(l.d).toBe(412);
    expect(l.lp).toBe(35);
    expect(l.f).toEqual([]);
    expect(l.v).toBeUndefined();
  });

  it('R: radar sample', () => {
    expect(parse('R h=-30 d=640')).toMatchObject({ kind: 'radar', h: -30, d: 640 });
    expect(parse('R h=2 d=-1')).toMatchObject({ kind: 'radar', h: 2, d: null });
  });

  it('E: code and keys; a bare E is unknown', () => {
    expect(parse('E AUTO_FAIL name=PICK reason=empty')).toMatchObject({
      kind: 'event',
      code: 'AUTO_FAIL',
      kv: { name: 'PICK', reason: 'empty' },
    });
    expect(parse('E READY build=MULE ver=0.1.0')).toMatchObject({ code: 'READY' });
    expect(parse('E').kind).toBe('unknown');
  });

  it('#: log text', () => {
    expect(parse('# cal lift ok')).toEqual({
      kind: 'log',
      raw: '# cal lift ok',
      text: 'cal lift ok',
    });
    expect(parse('#x')).toMatchObject({ kind: 'log', text: 'x' });
  });

  it('anything else is unknown, raw kept', () => {
    expect(parse('Traceback (most recent call last):')).toEqual({
      kind: 'unknown',
      raw: 'Traceback (most recent call last):',
    });
    expect(parse('Tx=1').kind).toBe('unknown');
  });
});
