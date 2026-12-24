// Comparing two to four strength exercises: the address that names them, the sessions of each
// listed together by date with the exercise named on each row, and each exercise's figure over time
// laid on one set of dates. The engine answers every session; this selects and lays them out. Pure,
// so a test drives it without a browser.

import { readIds, writeIds } from './compare';
import { exerciseId, exerciseOf } from './strengthView';

export const MAX_EXERCISES = 4;

/** The exercises an `ids` query value names: no repeats, no non-exercise, at most four. */
export function readExerciseIds(value: string | null): string[] {
  const categories = readIds(value).flatMap((id) => {
    const exercise = exerciseOf(id);
    return exercise === null ? [] : [exerciseId(exercise)];
  });
  return [...new Set(categories)].slice(0, MAX_EXERCISES);
}

/** The address of the exercises compare view, or null with fewer than two exercises. */
export function exerciseCompareHref(ids: readonly string[]): string | null {
  const written = writeIds(ids.slice(0, MAX_EXERCISES));
  return written === null ? null : `#/compare?kind=exercises&ids=${written}`;
}

/** One session of an exercise as the strength read answers it. */
export type HistorySession = {
  activityId: string;
  activityName: string;
  /** Unix seconds. */
  date: number;
  bestSet: { weight: number | null; repetitions: number | null };
  estimatedOneRepMax: number | null;
  /** Weight times repetitions over the session's sets, in the athlete's unit. */
  volume: number;
};

/** The figure the compare chart draws: the one-rep estimate, the best set's weight or the volume. */
export type CompareMetric = 'oneRepMax' | 'bestSet' | 'volume';

export const COMPARE_METRICS: readonly CompareMetric[] = ['oneRepMax', 'bestSet', 'volume'];

/** The metric the chart opens on, which the address leaves out. */
const DEFAULT_METRIC: CompareMetric = 'oneRepMax';

/** The metric a `metric` query value names; an absent or unknown value is the one-rep estimate. */
export function readCompareMetric(value: string | null): CompareMetric {
  return COMPARE_METRICS.find((metric) => metric === value) ?? DEFAULT_METRIC;
}

/** The `metric` query value for a metric: none for the default. */
export function writeCompareMetric(metric: CompareMetric): string | null {
  return metric === DEFAULT_METRIC ? null : metric;
}

/**
 * A session's figure for a metric, or null where it has none. A session with no weight moved no
 * volume, so it is a gap in the volume line rather than a zero.
 */
export function compareMetricValue(session: HistorySession, metric: CompareMetric): number | null {
  if (metric === 'oneRepMax') return session.estimatedOneRepMax;
  if (metric === 'bestSet') return session.bestSet.weight;
  return session.volume > 0 ? session.volume : null;
}

/** One compared exercise and the sessions the engine listed for it, newest first. */
export type ExerciseHistory = {
  id: string;
  name: string | null;
  sessions: readonly HistorySession[];
};

export type ComparedSession = HistorySession & { exerciseId: string; exerciseName: string | null };

/**
 * Every session of the compared exercises in one list, newest first. Sessions on the same date keep
 * the order the exercises were chosen in, since the sort is stable.
 */
export function interleaveSessions(history: readonly ExerciseHistory[]): ComparedSession[] {
  return history
    .flatMap((exercise) =>
      exercise.sessions.map((session) => ({
        ...session,
        exerciseId: exercise.id,
        exerciseName: exercise.name,
      }))
    )
    .sort((a, b) => b.date - a.date);
}

export type ExerciseLine = { id: string; name: string | null; values: (number | null)[] };

/**
 * Each exercise's figure on one set of dates: every date any compared exercise has a session on,
 * oldest first, and each exercise's value on those dates. A date where an exercise has no session,
 * or no figure for it, is a gap, not a zero. Two sessions of one exercise on one date keep the larger
 * figure.
 */
export function exerciseSeries(
  history: readonly ExerciseHistory[],
  value: (session: HistorySession) => number | null
): { dates: number[]; series: ExerciseLine[] } {
  const dates = [
    ...new Set(history.flatMap((exercise) => exercise.sessions.map((session) => session.date))),
  ].sort((a, b) => a - b);
  const series = history.map((exercise) => {
    const byDate = new Map<number, number>();
    for (const session of exercise.sessions) {
      const figure = value(session);
      if (figure === null || !Number.isFinite(figure)) continue;
      byDate.set(session.date, Math.max(figure, byDate.get(session.date) ?? -Infinity));
    }
    return {
      id: exercise.id,
      name: exercise.name,
      values: dates.map((date) => byDate.get(date) ?? null),
    };
  });
  return { dates, series };
}
