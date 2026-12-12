// The exercise page's reading of the engine's sessions: the figure each chart metric draws, the
// sessions the engine flags as records, a session's sets in order and the keys that open and close
// a table row. Pure, so a test drives it without a browser. Every figure is the engine's.

import { compareMetricValue, type CompareMetric } from './exerciseCompare';
import type { Methods } from './schema';

export type ExerciseSession = Methods['strength.exercise']['result']['sessions'][number];
export type SessionSet = ExerciseSession['sets'][number];

/**
 * The chart's dates and figures for a metric, oldest first, from sessions listed newest first. A
 * session with no figure for the metric, such as a volume of none, is absent rather than zero.
 */
export function exerciseChartSeries(
  sessions: readonly ExerciseSession[],
  metric: CompareMetric
): { dates: number[]; values: number[] } {
  const dates: number[] = [];
  const values: number[] = [];
  for (const entry of [...sessions].reverse()) {
    const value = compareMetricValue(entry, metric);
    if (value === null || !Number.isFinite(value)) continue;
    dates.push(entry.date);
    values.push(value);
  }
  return { dates, values };
}

/**
 * The points of the sessions the engine flags as a record for the metric, as milliseconds and the
 * session's figure, oldest first.
 */
export function exerciseRecordMarks(
  sessions: readonly ExerciseSession[],
  metric: CompareMetric
): [number, number][] {
  const flagged = (entry: ExerciseSession) =>
    metric === 'oneRepMax'
      ? entry.setOneRepRecord
      : metric === 'bestSet'
        ? entry.setBestSetRecord
        : entry.setVolumeRecord;
  const marks: [number, number][] = [];
  for (const entry of [...sessions].reverse()) {
    const value = compareMetricValue(entry, metric);
    if (flagged(entry) && value !== null) marks.push([entry.date * 1000, value]);
  }
  return marks;
}

/** A session's sets in the order they were done. */
export function sessionSets(entry: ExerciseSession): SessionSet[] {
  return [...entry.sets].sort((a, b) => a.setOrder - b.setOrder);
}
