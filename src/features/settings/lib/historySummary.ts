import type { TFunction } from 'i18next';

import { formatDaySpan, type SpanTranslator } from '@/shared/format/daySpan';
import { calendarDaysBetween } from '@/shared/format/format';

/**
 * The Settings row's summary of the activity history: the span from the oldest synced day to
 * today. The activity count is on the history sheet the row opens. An unknown start gives an
 * empty string, which the row leaves without a subtitle.
 */
export function activityHistorySummary(oldest: string, now: Date, t: TFunction): string {
  if (!oldest) return '';
  const start = new Date(`${oldest.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(start.getTime())) return '';
  // Plus one to include both the first and the last day
  const days = Math.max(0, calendarDaysBetween(start, now) + 1);
  return formatDaySpan(days, t as unknown as SpanTranslator);
}
