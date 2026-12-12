/**
 * The heart rate of a demo activity at `progress` through it, before noise: a
 * rate near rest at the start, the working rate within the first tenth, and a
 * slow upward drift. `baseHr` is the activity's stated average, which the
 * stream is shifted to meet.
 */
export function heartRateLevel(progress: number, baseHr: number): number {
  const warmup = Math.min(1, progress * 10);
  const drift = (progress - 0.5) * 8;
  return baseHr * (0.8 + 0.2 * warmup) + drift;
}

/** The lowest rate a demo stream reports, and the highest. */
export const HEART_RATE_FLOOR = 80;
export const HEART_RATE_CEILING = 200;

/**
 * Seconds in each zone for an activity of `movingTime` seconds, from the same
 * profile the stream is drawn from (without its noise), so the zone bar and the
 * stream agree. `bounds` are the zones' upper limits, and the top zone takes
 * everything above its limit.
 */
export function hrZoneTimes(
  bounds: readonly number[],
  baseHr: number,
  movingTime: number
): number[] {
  const samples = 200;
  const levels = Array.from({ length: samples }, (_, i) =>
    heartRateLevel(i / (samples - 1), baseHr)
  );
  const shift = baseHr - levels.reduce((sum, v) => sum + v, 0) / samples;
  const seconds = bounds.map(() => 0);
  for (const level of levels) {
    const bpm = Math.max(HEART_RATE_FLOOR, Math.min(HEART_RATE_CEILING, level + shift));
    const zone = Math.min(bounds.filter((upper) => bpm >= upper).length, bounds.length - 1);
    seconds[zone] = (seconds[zone] ?? 0) + movingTime / samples;
  }
  return seconds.map((s) => Math.round(s));
}
