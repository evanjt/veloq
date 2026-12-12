/** Sensor values older than this are stale and recorded as 0 (FIT no-data). */
export const SENSOR_STALE_MS = 5000;

export interface SensorSampleLite {
  value: number;
  at: number;
}

/**
 * A power sample for the recorded stream: null when absent or stale, and a
 * fresh 0 W (coasting) stays 0, because the stream keeps a missing reading
 * and a zero reading apart.
 */
export function freshPower(sample: SensorSampleLite | null, now: number): number | null {
  return freshReading(sample, now);
}

/** A sample's value, or null when it is absent or stale. */
export function freshReading(sample: SensorSampleLite | null, now: number): number | null {
  if (!sample) return null;
  return now - sample.at <= SENSOR_STALE_MS ? sample.value : null;
}

export function freshValue(sample: SensorSampleLite | null, now: number): number {
  if (!sample) return 0;
  return now - sample.at <= SENSOR_STALE_MS ? sample.value : 0;
}
