import { describe, expect, it } from 'vitest';
import { guardHint, guardWord } from '../src/ui/widgets/TelemetryStrip';

// Drive's stick note while the guard holds (04-APP §5.1; option a: keep the near
// latch, say how to get out of it).
describe('guardHint', () => {
  it('speaks only while the guard holds forward motion (flag O)', () => {
    expect(guardHint(['O'])).toBe('Too close: back off or turn on the spot');
    expect(guardHint(['G', 'O', 'W'])).toBe('Too close: back off or turn on the spot');
    expect(guardHint(['G'])).toBeNull();
    expect(guardHint([])).toBeNull();
    expect(guardHint(undefined)).toBeNull();
  });
  it('agrees with the lane word', () => {
    expect(guardWord(['O'])).toBe('guard stop');
  });
});
