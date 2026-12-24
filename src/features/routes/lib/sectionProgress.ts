/**
 * The words the section screen writes from the engine's progress and rank: the
 * caption under the plot, and the rank beside the selected effort. Every figure
 * is the engine's; this only words it, and names the month of the oldest effort
 * the improvement compared when the engine gives it. A half whose figure the engine did not
 * give is left out, and a change that rounds to no percent is not written.
 */

import type { TFunction } from 'i18next';
import type { FfiEffortProgress } from 'veloqrs';
import { formatMonthYear, formatPercent, formatShortDate } from '@/shared/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

// The value of FfiImprovementBasis for the latest three against the three before. Matched here,
// as the insights ranking does, so this file needs no runtime import of the native module.
const MEDIAN_OF_THREE = 0;

function improvementHalf(progress: FfiEffortProgress, t: TFunction): string | null {
  const change = progress.improvementChange;
  const basis = progress.improvementBasis;
  if (change == null || !Number.isFinite(change) || basis == null) return null;
  const percent = Math.abs(change) * 100;
  if (Math.round(percent) === 0) return null;

  const amount = formatPercent(percent);
  const faster = change > 0;
  const key =
    basis === MEDIAN_OF_THREE
      ? faster
        ? 'sections.progressMedianFaster'
        : 'sections.progressMedianSlower'
      : faster
        ? 'sections.progressFirstFaster'
        : 'sections.progressFirstSlower';
  const comparison = t(key, { change: amount }) as string;
  const since = progress.improvementSince;
  if (since == null || !Number.isFinite(since)) return comparison;
  const month = formatMonthYear(wallClockSecondsToLocalDate(since));
  return t('sections.progressSince', { comparison, month }) as string;
}

function recordFallHalf(progress: FfiEffortProgress, t: TFunction): string | null {
  const latest = progress.latestRecordFall;
  if (progress.recordFalls <= 0 || latest == null) return null;
  const date = formatShortDate(wallClockSecondsToLocalDate(latest));
  return t('sections.progressRecordFell', { count: progress.recordFalls, date }) as string;
}

/**
 * The caption for one direction's efforts over the range: the improvement, then
 * the record falls. Null when neither figure is there to state.
 */
export function formatEffortProgress(
  progress: FfiEffortProgress | undefined,
  t: TFunction
): string | null {
  if (!progress) return null;
  const halves = [improvementHalf(progress, t), recordFallHalf(progress, t)].filter(
    (half): half is string => half !== null
  );
  const [first, second] = halves;
  if (first === undefined) return null;
  if (second === undefined) return first;
  return t('sections.progressBoth', { improvement: first, falls: second }) as string;
}

/** The effort's place among the counted efforts of its direction, such as "2nd of 6". */
export function formatEffortRank(rank: number, total: number, t: TFunction): string {
  const ordinal = t('sections.rankOrdinal', { count: rank, ordinal: true }) as string;
  return t('sections.rankOf', { rank: ordinal, total }) as string;
}
