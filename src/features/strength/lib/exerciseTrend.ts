import type { SeriesSample } from '@/shared/charts';
import { formatEpochDayUtc } from '@/shared/format/format';
import { formatSigned } from '@/shared/format/number';
import { displayWeightValue, weightSymbol } from '@/shared/format/weight';
import type { FfiExerciseDetailData, FfiExerciseRecords, FfiOneRepMaxChange } from 'veloqrs';

/**
 * The estimated one-rep max of each session that has one, on the session's
 * date, so the chart spaces two sessions by the days between them. A session
 * with no estimate is left out rather than drawn at zero.
 */
export function exerciseTrendSamples(
  sessions: readonly FfiExerciseDetailData['sessions'][number][]
): SeriesSample[] {
  return sessions.flatMap((session) =>
    session.estimatedOneRepMaxKg == null
      ? []
      : [{ value: session.estimatedOneRepMaxKg, date: session.date }]
  );
}

/**
 * The engine's change in the one-rep estimate, as the signed amount in the athlete's unit and
 * the day it is measured from. Only formatting happens here.
 */
export function oneRepMaxChangeNote(
  change: FfiOneRepMaxChange,
  isMetric: boolean
): { change: string; since: string } {
  const amount = formatSigned(displayWeightValue(change.changeKg, isMetric), 1);
  return {
    change: `${amount} ${weightSymbol(isMetric)}`,
    since: formatEpochDayUtc(change.sinceDate),
  };
}

export type RecordKey = 'best-set' | 'one-rep-max' | 'best-volume';

/** A record the strip shows, and the day it was set. */
interface RecordCell {
  key: RecordKey;
  date: number;
}

/**
 * The records an exercise's strip shows, in its order. The one-rep max is left out while it
 * equals the newest estimate on the chart, which already reads that value out; the best set and
 * the best volume are always shown when the engine found them.
 */
export function recordCells(
  records: FfiExerciseRecords | undefined,
  latestEstimateKg: number | null | undefined
): RecordCell[] {
  const cells: RecordCell[] = [];
  if (records?.bestSet) cells.push({ key: 'best-set', date: records.bestSet.date });
  if (records?.oneRepMax && records.oneRepMax.value !== latestEstimateKg) {
    cells.push({ key: 'one-rep-max', date: records.oneRepMax.date });
  }
  if (records?.bestVolume) cells.push({ key: 'best-volume', date: records.bestVolume.date });
  return cells;
}

/**
 * A session's row title: its date, with its activity name only where the row above names a
 * different activity. A run of sessions under one name reads as one block, dated line by line.
 */
export function sessionRowTitle(
  session: Pick<FfiExerciseDetailData['sessions'][number], 'date' | 'activityName'>,
  previous: Pick<FfiExerciseDetailData['sessions'][number], 'activityName'> | undefined
): string {
  const date = formatEpochDayUtc(session.date);
  return previous?.activityName === session.activityName
    ? date
    : `${date} · ${session.activityName}`;
}
