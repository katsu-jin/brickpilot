import { describe, expect, it } from 'vitest';
import { STATUS } from '../src/core/ble/pybricks';
import { detectPlatform } from '../src/core/platform/capability';
import { batteryLevel, batteryPercent } from '../src/core/state/battery';

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131 Mobile',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Safari/605',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('detectPlatform (04-APP §2, §6)', () => {
  const p = (userAgent: string, hasBluetooth = false, inIframe = false, maxTouchPoints = 0) =>
    detectPlatform({ userAgent, hasBluetooth, inIframe, maxTouchPoints });

  it('Web Bluetooth present → ok', () => expect(p(UA.android, true)).toBe('ok'));
  it('iframe wins even with the API', () => expect(p(UA.android, true, true)).toBe('iframe'));
  it('iPhone without the API → ios guide', () => expect(p(UA.iphone)).toBe('ios'));
  it('iPad posing as a Mac → ios guide', () => expect(p(UA.mac, false, false, 5)).toBe('ios'));
  it('Android without the API (e.g. Firefox) → android guide', () =>
    expect(p(UA.android)).toBe('android'));
  it('desktop Firefox/Safari → desktop guide', () => {
    expect(p(UA.firefox)).toBe('desktop');
    expect(p(UA.mac)).toBe('desktop');
  });
});

describe('battery', () => {
  it('maps the Li-ion range to 0–100 and clamps', () => {
    expect(batteryPercent(8190)).toBe(100);
    expect(batteryPercent(8400)).toBe(100);
    expect(batteryPercent(6000)).toBe(0);
    expect(batteryPercent(5000)).toBe(0);
    expect(batteryPercent(7095)).toBe(50);
  });

  it('no reading → null', () => {
    expect(batteryPercent(undefined)).toBeNull();
    expect(batteryPercent(-1)).toBeNull();
  });

  it('level from status bits and the B flag', () => {
    expect(batteryLevel(0)).toBe('ok');
    expect(batteryLevel(STATUS.BATTERY_LOW)).toBe('low');
    expect(batteryLevel(0, ['B'])).toBe('low');
    expect(batteryLevel(STATUS.BATTERY_LOW | STATUS.BATTERY_CRITICAL)).toBe('critical');
  });
});
