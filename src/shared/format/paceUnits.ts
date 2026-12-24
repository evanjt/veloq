// The distances a pace is counted over and the suffixes a pace is written with.
// Nothing here reaches the platform, so the web's pages and the phone read the
// same figures.

/** Unit conversion constant: miles in a kilometre. */
export const KM_TO_MI = 0.621371;

/** 100 yards in metres, the imperial swim pace distance. */
export const YARDS_100_IN_METRES = 91.44;

const METRES_PER_KM = 1000;
/** A mile is defined as 1 609.344 m; it is not derived from {@link KM_TO_MI}, which is rounded. */
const METRES_PER_MILE = 1609.344;
const METRES_PER_SWIM_PACE = 100;

/** The suffix of a running or cycling pace: `/km`, or `/mi` when imperial. */
export function paceUnitLabel(isMetric: boolean): string {
  return isMetric ? '/km' : '/mi';
}

/** The suffix of a swim pace: `/100m`, or `/100yd` when imperial. */
export function swimPaceUnitLabel(isMetric: boolean): string {
  return isMetric ? '/100m' : '/100yd';
}

/**
 * The distance a pace is told over: a kilometre, or a mile when the athlete
 * reads imperial, and for a swim 100 m, or 100 yd when imperial.
 */
export function paceDistance(isMetric: boolean, swim: boolean): number {
  if (swim) return isMetric ? METRES_PER_SWIM_PACE : YARDS_100_IN_METRES;
  return isMetric ? METRES_PER_KM : METRES_PER_MILE;
}
