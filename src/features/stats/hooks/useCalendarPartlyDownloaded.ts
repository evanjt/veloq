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
  const cells = windows.heatmap.cells;
  const heatmap = useWindowCoverage(cells[0].date, cells[cells.length - 1].date, shown.calendar);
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
