import { describe, expect, it } from 'vitest';
import { parse, type Identity } from '../src/core/protocol/codec';
import { deviceName, eventTicks, flagName, portRows, sparkPath } from '../src/core/state/sensors';

const I =
  'I proto=1 build=MULE ver=0.1.0 fw=v4.1.1 name=MULE ports=A:49,B:49,C:48,D:0,E:62,F:99 ' +
  'roles=left:A,right:B,lift:C,dist:E caps=drive,lift,dist cal=lift:fail,claw:skip';

describe('sensors helpers', () => {
  it('names devices from their ids', () => {
    expect(deviceName(49)).toBe('Large motor');
    expect(deviceName(61)).toBe('Colour sensor');
    expect(deviceName(0)).toBe('Empty');
    expect(deviceName(99)).toBe('Device 99');
  });

  it('builds one row per port with role and calibration', () => {
    const id = parse(I) as Identity;
    const rows = portRows(id);
    expect(rows.map((r) => r.port)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
    expect(rows[0]).toMatchObject({ device: 'Large motor', role: 'left', cal: null });
    expect(rows[2]).toMatchObject({ device: 'Medium motor', role: 'lift', cal: 'fail' });
    expect(rows[3]).toMatchObject({ device: 'Empty', role: null });
    expect(rows[5]).toMatchObject({ device: 'Device 99', role: null });
  });

  it('shows six empty ports before the handshake', () => {
    expect(portRows(null).every((r) => r.device === 'Empty' && r.role === null)).toBe(true);
  });

  it('names flags, unknown ones too', () => {
    expect(flagName('O')).toBe('Obstacle stop');
    expect(flagName('Z')).toBe('Flag Z');
  });

  it('draws a right-aligned sparkline that breaks on NaN and clamps', () => {
    expect(sparkPath([0, 100], 3, 100, 10, 0, 100)).toBe('M50 10L100 0');
    expect(sparkPath([50, NaN, 200], 3, 100, 10, 0, 100)).toBe('M0 5M100 0');
    expect(sparkPath([], 10, 100, 10, 0, 1)).toBe('');
  });
});

describe('eventTicks', () => {
  it('places stop events on the trace time axis, newest sample at the right edge', () => {
    const ev = (at: number, code: string) => ({ at, code });
    const events = [
      ev(-100, 'ESTOP'), // older than the trace: dropped
      ev(9000, 'OBSTACLE'),
      ev(9500, 'READY'), // not a stop event
      ev(10000, 'TILT'),
      ev(10050, 'LINK_LOST'), // after the newest sample: pinned to the edge
    ];
    expect(eventTicks(events, 10000, 101, 100, 100)).toEqual([90, 100, 100]);
  });
});
