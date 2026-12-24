import { smoothDataPoints } from '@/shared/math/smoothing';

/**
 * What one wellness trend row states, and where its marker sits.
 *
 * The sparkline draws the smoothed value, the window mean, while the readout is
 * the day's own reading. The scrub dot marks the line, so it sits on the
 * smoothed value at the scrubbed day, and the row names the smoothed value
 * beside the reading wherever the two can differ.
 */

/** A row's least height in dp, which the chart and the card's skeleton both draw to. */
export const WELLNESS_ROW_MIN_HEIGHT = 48;

interface WellnessPoint {
  x: number;
  /** The measurement method, where one row can hold two (HRV). */
  method?: string | undefined;
  date: string;
  /** The smoothed value the line is drawn through. */
  value: number;
  /** The day's own reading. */
  rawValue: number;
}

interface WellnessRowReading {
  x: number;
  date: string;
  /** The day's own reading, the printed figure. */
  value: number;
}

/**
 * The scrubbed day's reading, or at rest the newest one. A scrubbed day the
 * metric was not logged on states none rather than another day's reading.
 */
export function wellnessRowReading(
  points: readonly WellnessPoint[],
  selectedIdx: number | null
): WellnessRowReading | null {
  const point =
    selectedIdx === null ? points[points.length - 1] : points.find((d) => d.x === selectedIdx);
  if (!point) return null;
  return { x: point.x, date: point.date, value: point.rawValue };
}

/** Where the scrub dot sits: on the drawn line at the scrubbed day. */
interface WellnessRowMarker {
  x: number;
  /** The smoothed value, the line's height at that day. */
  value: number;
}

/**
 * The scrub dot for the scrubbed day, on the smoothed line. At rest, or on a
 * day the metric was not logged on, there is no dot.
 */
export function wellnessRowMarker(
  points: readonly WellnessPoint[],
  selectedIdx: number | null
): WellnessRowMarker | null {
  if (selectedIdx === null) return null;
  const point = points.find((d) => d.x === selectedIdx);
  return point ? { x: point.x, value: point.value } : null;
}

/** The low, high and average of a row's day readings over the period drawn. */
interface WellnessRowStats {
  low: number;
  high: number;
  average: number;
}

export function wellnessRowStats(
  all: readonly WellnessPoint[],
  method?: string
): WellnessRowStats | null {
  const points = method === undefined ? all : all.filter((d) => d.method === method);
  if (points.length === 0) return null;
  let low = Infinity;
  let high = -Infinity;
  let sum = 0;
  for (const d of points) {
    low = Math.min(low, d.rawValue);
    high = Math.max(high, d.rawValue);
    sum += d.rawValue;
  }
  return { low, high, average: sum / points.length };
}

/**
 * The row's vertical scale, padded by 15% each side. It spans the raw readings
 * as well as the smoothed line, so the printed low and high lie inside it.
 * `minSpan` is a display floor: a row whose data spans less is widened to it,
 * centred on the data, so a wobble of a beat does not fill the row.
 */
export function wellnessRowDomain(
  points: readonly WellnessPoint[],
  minSpan = 0
): { min: number; max: number } {
  const values = points.flatMap((d) => [d.value, d.rawValue]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const range = high - low || 1;
  const min = low - range * 0.15;
  const max = high + range * 0.15;
  const shortfall = minSpan - (max - min);
  if (shortfall <= 0) return { min, max };
  return { min: min - shortfall / 2, max: max + shortfall / 2 };
}

/** Consecutive points that share a method, in order. A point with no method joins its run. */
export function methodRuns<T extends WellnessPoint>(points: readonly T[]): T[][] {
  const runs: T[][] = [];
  for (const point of points) {
    const run = runs[runs.length - 1];
    if (run && (run[0]?.method ?? null) === (point.method ?? null)) run.push(point);
    else runs.push([point]);
  }
  return runs;
}

/** What a row draws for one run of a method: a line through two or more points, a dot for one. */
type RunMark<T extends WellnessPoint> =
  { kind: 'line'; points: T[] } | { kind: 'dot'; point: T };

/** One mark per run, so a lone reading between two runs of another method is still drawn. */
export function runMarks<T extends WellnessPoint>(points: readonly T[]): RunMark<T>[] {
  return methodRuns(points).map((run): RunMark<T> => {
    const [only] = run;
    return run.length === 1 && only !== undefined
      ? { kind: 'dot', point: only }
      : { kind: 'line', points: run };
  });
}

/** Smooths each run of one method alone, so no window averages two methods. */
export function smoothWithinMethod<T extends WellnessPoint>(points: T[], windowSize: number): T[] {
  return methodRuns(points).flatMap((run) => smoothDataPoints(run, windowSize));
}
