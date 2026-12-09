// Battery estimate (04-APP §5). Thresholds from Pybricks lib/pbio/sys/battery.c (see 09-REFERENCE):
// LEGO Li-ion pack: full 8190 mV, warning 6800 mV, shutdown 6000 mV.
import { STATUS } from '../ble/pybricks';
export const LIION_FULL_MV = 8190;
export const LIION_LOW_MV = 6800;
export const LIION_CRITICAL_MV = 6000;

/** Rough state of charge, 0–100, linear between the shutdown and full voltages. */
export function batteryPercent(mV: number | null | undefined): number | null {
  if (typeof mV !== 'number' || !Number.isFinite(mV) || mV <= 0) return null;
  const p = ((mV - LIION_CRITICAL_MV) / (LIION_FULL_MV - LIION_CRITICAL_MV)) * 100;
  return Math.round(Math.max(0, Math.min(100, p)));
}

export type BatteryLevel = 'ok' | 'low' | 'critical';

/** Status bits 0 (warning) and 1 (shutdown) win; the `B` telemetry flag also means low. */
export function batteryLevel(statusFlags: number, flags: readonly string[] = []): BatteryLevel {
  if (statusFlags & STATUS.BATTERY_CRITICAL) return 'critical';
  if (statusFlags & STATUS.BATTERY_LOW || flags.includes('B')) return 'low';
  return 'ok';
}
