import type { RangeCoverage } from 'veloqrs';

import { calendarPartlyDownloaded } from '@/features/stats/lib/calendarPartlyDownloaded';
import { useWindowCoverage } from '@/shared/native/useRangeCoverage';
import { formatLocalDate } from '@/shared/time/localDay';

import type { TrainingCardsRead } from './useEngineStats';

/**
 * Whether any block the Calendar page shows draws a range not fully on the
 * device, so the page states it once instead of each card.
 */
export function useCalendarPartlyDownloaded(
  training: TrainingCardsRead,
  shown: { week: boolean; calendar: boolean; season: boolean }
): boolean {
  const { windows, data } = training;
  const { cells } = windows.heatmap;
  const first = cells[0];
  const last = cells[cells.length - 1];
  const heatmap = useWindowCoverage(
    first?.date ?? formatLocalDate(windows.today),
    last?.date ?? formatLocalDate(windows.today),
    shown.calendar && first !== undefined && last !== undefined
  );
  const season = useWindowCoverage(
    formatLocalDate(windows.seasonFrom),
    formatLocalDate(windows.today),
    shown.season
  );
  const comparisons: RangeCoverage[] = shown.week
    ? Object.values(data.comparisons ?? {}).flatMap((c) => [c.currentCoverage, c.previousCoverage])
    : [];
  return calendarPartlyDownloaded([
    ...comparisons,
    ...(shown.calendar ? [heatmap] : []),
    ...(shown.season ? [season] : []),
  ]);
}
