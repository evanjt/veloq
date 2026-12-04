import { formatLoad, hoursUnitLabel, longDistanceUnitLabel } from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';
import { formatDecimalTrimmed } from '@/shared/format/number';

/** What the season comparison totals: decimal hours, long distance or load. */
export type SeasonMetric = 'hours' | 'distance' | 'tss';

/** The unit a season value prints after it, empty for load, which carries none. */
export function seasonUnit(metric: SeasonMetric, isMetric: boolean): string {
  if (metric === 'hours') return hoursUnitLabel();
  if (metric === 'distance') return longDistanceUnitLabel(isMetric);
  return '';
}

/**
 * A season comparison number without its unit: hours and distance to one
 * decimal, load as every load in the app prints.
 */
export function seasonNumberText(value: number | undefined, metric: SeasonMetric): string {
  if (value === undefined) return ABSENT;
  return metric === 'tss' ? formatLoad(value) : formatDecimalTrimmed(value, 1);
}

/** A season comparison value with its unit after a space, as it is read out and tabled. */
export function seasonValueText(
  value: number | undefined,
  metric: SeasonMetric,
  isMetric: boolean
): string {
  return `${seasonNumberText(value, metric)} ${seasonUnit(metric, isMetric)}`.trim();
}
