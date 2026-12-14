import { PERIOD_DAYS, type SpanPeriod } from '@/shared/app/period';

import { addLocalDays, formatLocalDate } from './localDay';
import { localWallClockToEpochSeconds } from './startDate';

/**
 * The trailing weeks ending today, oldest first. Each is seven local days,
 * midnight to 23:59:59, and the last ends tonight, so the weeks meet with no
 * gap and no overlap. Bounds are in the wall-clock-as-UTC space the engine
 * stamps `activity_metrics.date` in.
 *
 * The strength tab draws these weeks and the strength insights compare them,
 * and a card opens that tab, so both ask here.
 */
export function trailingWeekRanges(weekCount: number): { startTs: number; endTs: number }[] {
  const end = new Date();
  end.setHours(23, 59, 59, 0);

  const ranges: { startTs: number; endTs: number }[] = [];
  for (let index = weekCount - 1; index >= 0; index -= 1) {
    const rangeEnd = addLocalDays(end, -index * 7);

    const rangeStart = addLocalDays(rangeEnd, -6);
    rangeStart.setHours(0, 0, 0, 0);

    ranges.push({
      startTs: localWallClockToEpochSeconds(rangeStart),
      endTs: localWallClockToEpochSeconds(rangeEnd),
    });
  }

  return ranges;
}

interface DayWindow {
  /** First local day, `YYYY-MM-DD`. */
  oldest: string;
  /** Last local day, today, `YYYY-MM-DD`. */
  newest: string;
  /** Wall-clock stamp of the first day's midnight. */
  startTs: number;
  /** Wall-clock stamp of the last day's 23:59:59. */
  endTs: number;
}

/**
 * Exactly `days` local calendar days ending with the day of `now`: `7` is today
 * and the six before it. Every trailing window, dated or stamped, is read from
 * here so two screens asking for the same span cover the same days.
 */
export function trailingDays(days: number, now: Date): DayWindow {
  const end = new Date(now);
  end.setHours(23, 59, 59, 0);
  const start = addLocalDays(now, -(Math.max(days, 1) - 1));
  start.setHours(0, 0, 0, 0);
  return {
    oldest: formatLocalDate(start),
    newest: formatLocalDate(end),
    startTs: localWallClockToEpochSeconds(start),
    endTs: localWallClockToEpochSeconds(end),
  };
}

/** The window of a span period: its `PERIOD_DAYS` calendar days ending today. */
export function periodWindow(period: SpanPeriod, now: Date): DayWindow {
  return trailingDays(PERIOD_DAYS[period], now);
}
