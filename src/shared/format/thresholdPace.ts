import { KM_TO_MI, YARDS_100_IN_METRES } from './format';

const METRES_PER_KM = 1000;
const METRES_PER_MILE = METRES_PER_KM / KM_TO_MI;
const METRES_PER_SWIM_PACE = 100;
const SECONDS_PER_MINUTE = 60;

/**
 * The distance a pace is told over: a kilometre, or a mile when the athlete
 * reads imperial, and for a swim 100 m, or 100 yd when imperial.
 */
function paceDistance(isMetric: boolean, swim: boolean): number {
  if (swim) return isMetric ? METRES_PER_SWIM_PACE : YARDS_100_IN_METRES;
  return isMetric ? METRES_PER_KM : METRES_PER_MILE;
}

/**
 * Threshold pace as the athlete enters it, `m:ss` per the distance of
 * {@link paceDistance}, to the stored speed in metres per second. Anything that
 * is not minutes and seconds, or is a zero pace, is null.
 */
export function parsePaceText(text: string, isMetric: boolean, swim = false): number | null {
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  const seconds = Number(match[1]) * SECONDS_PER_MINUTE + Number(match[2]);
  return seconds > 0 ? paceDistance(isMetric, swim) / seconds : null;
}

/** The inverse of {@link parsePaceText}: a stored speed as `m:ss`, to the nearest second. */
export function formatPaceText(metresPerSecond: number, isMetric: boolean, swim = false): string {
  const total = Math.round(paceDistance(isMetric, swim) / metresPerSecond);
  const minutes = Math.floor(total / SECONDS_PER_MINUTE);
  const seconds = total % SECONDS_PER_MINUTE;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * The day a figure holds from, as the athlete typed it. An empty field is
 * `today`; otherwise the text has to be a real calendar day written
 * `YYYY-MM-DD`, and anything else is null.
 */
export function readEffectiveDay(text: string, today: string): string | null {
  const trimmed = text.trim();
  if (trimmed === '') return today;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return day.toISOString().slice(0, 10) === trimmed ? trimmed : null;
}
