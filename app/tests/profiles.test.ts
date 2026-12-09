import { describe, expect, it } from 'vitest';
import { encode } from '../src/core/protocol/codec';
import { GENERIC, capButtons, knownCap } from '../src/ui/profiles/generic';
import { profileFor } from '../src/ui/profiles';
import { MULE } from '../src/ui/profiles/mule';

// T8.1 (04-APP §12): the UI profile comes from the `build` in the hub's `I` line.
describe('profileFor', () => {
  it('no identity yet: MULE (the start screen and Demo stay as they are)', () => {
    expect(profileFor(undefined)).toBe(MULE);
  });
  it('MULE picks the MULE profile', () => {
    expect(profileFor('MULE')).toBe(MULE);
  });
  it('an unknown or empty build falls back to Generic', () => {
    expect(profileFor('ECHO')).toBe(GENERIC);
    expect(profileFor('')).toBe(GENERIC);
    expect(profileFor('mule')).toBe(GENERIC); // build names are exact (02 §4.1: `MULE`)
  });
  it('MULE shows every screen; Generic only the ones that need no build knowledge', () => {
    expect(MULE.tabs).toEqual(['drive', 'sensors', 'map', 'auto', 'console']);
    expect(GENERIC.tabs).toEqual(['drive', 'sensors', 'console']);
    expect(GENERIC.labels?.drive).toBe('Control');
  });
});

describe('capButtons', () => {
  const lines = (caps: string[]) => capButtons(caps).map((b) => encode(b.cmd).trim());

  it('no caps: Beep and Identify only', () => {
    expect(lines([])).toEqual(['B 440 100', '?']);
  });
  it('one group of buttons per known cap, in a fixed order', () => {
    expect(lines(['claw', 'lift', 'drive'])).toEqual([
      'S',
      'Z',
      'L 100',
      'L 0',
      'G O',
      'G C',
      'G F',
      'B 440 100',
      '?',
    ]);
  });
  it('sensor caps and unknown caps add no buttons', () => {
    expect(lines(['dist', 'color', 'imu', 'laser'])).toEqual(['B 440 100', '?']);
    expect(knownCap('laser')).toBe(false);
    expect(knownCap('dist')).toBe(true);
  });
  it('every button has a unique id and a label, and encodes within 48 bytes', () => {
    const all = capButtons(['drive', 'lift', 'claw']);
    expect(new Set(all.map((b) => b.id)).size).toBe(all.length);
    for (const b of all) {
      expect(b.label).toMatch(/\S/);
      expect(() => encode(b.cmd)).not.toThrow();
    }
  });
});
