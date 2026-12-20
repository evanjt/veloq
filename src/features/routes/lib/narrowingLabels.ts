/**
 * The words for the narrowing controls: the chip a set control leaves behind
 * and the options each range control offers.
 */
import type { TFunction } from 'i18next';
import {
  formatClimbRate,
  formatDistance,
  formatDuration,
  formatElevation,
} from '@/shared/format/format';
import type { Narrowing, NarrowingKey, Range } from './routesScreenQuery';

/** The month's short name in the language the app is showing. */
export function monthName(month: number, locale: string): string {
  return new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString(locale, {
    month: 'short',
    timeZone: 'UTC',
  });
}

/** A range as words: both ends, one end, or neither. */
export function rangeLabel(t: TFunction, range: Range, format: (value: number) => string): string {
  if (range.min !== undefined && range.max !== undefined) {
    return t('narrow.rangeBoth', { min: format(range.min), max: format(range.max) });
  }
  if (range.min !== undefined) return t('narrow.rangeFrom', { min: format(range.min) });
  return t('narrow.rangeTo', { max: format(range.max ?? 0) });
}

function rangeSet(range: Range): boolean {
  return range.min !== undefined || range.max !== undefined;
}

/** The chip a set control draws, naming what it keeps. */
export function narrowingLabel(
  t: TFunction,
  key: NarrowingKey,
  n: Narrowing,
  isMetric: boolean,
  locale: string
): string {
  switch (key) {
    case 'within':
      return t('narrow.within', { km: n.withinKm });
    case 'trend':
      return t(n.trend === 1 ? 'narrow.faster' : 'narrow.slower');
    case 'kind':
      return t(n.kind === 'descent' ? 'narrow.kindDescents' : 'narrow.kindClimbs');
    case 'length':
      return rangeLabel(t, n.lengthM, (m) => formatDistance(m, isMetric));
    case 'usualTime':
      return rangeLabel(t, n.usualTimeS, formatDuration);
    case 'climb':
      if (rangeSet(n.climbM)) {
        return rangeLabel(t, n.climbM, (m) => formatElevation(m, isMetric));
      }
      if (rangeSet(n.gradePercent)) {
        return rangeLabel(t, n.gradePercent, (percent) => `${percent}%`);
      }
      return rangeLabel(t, n.climbPerKm, (perKm) => formatClimbRate(perKm, isMetric));
    case 'months':
      return [...n.months]
        .sort((a, b) => a - b)
        .map((month) => monthName(month, locale))
        .join(', ');
    default:
      return t('narrow.lastDoneDays', { count: n.lastDoneDays ?? 0 });
  }
}
