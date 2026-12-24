import type { TFunction } from 'i18next';
import { PERIOD_DAYS, type SpanPeriod } from '@/shared/app/period';
import { formatSigned } from '@/shared/format';

/** One sentence per period, so each language words its own span. Literal for the unused-key sweep. */
const CHANGE_PERIOD_KEYS = {
  '7d': 'summaryCardChange.period.7d',
  '1m': 'summaryCardChange.period.1m',
  '3m': 'summaryCardChange.period.3m',
  '6m': 'summaryCardChange.period.6m',
  '1y': 'summaryCardChange.period.1y',
} as const satisfies Record<SpanPeriod, string>;

/**
 * A change over `days` plotted days of `period`: "+5 in 1 month" where the plot
 * draws the whole period, "+5 in 12 days" where the library holds less of it.
 */
export function changeWords(
  t: TFunction,
  change: string,
  days: number,
  period: SpanPeriod
): string {
  return days === PERIOD_DAYS[period]
    ? t(CHANGE_PERIOD_KEYS[period], { change })
    : t('summaryCardChange.window', { change, count: days });
}

/** Signed change over the plotted window, `null` when the engine sent none. */
export function formatSignedChange(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined) return null;
  return formatSigned(delta, 0);
}

interface RisePlot {
  width: number;
  top: number;
  height: number;
  min: number;
  max: number;
}

/**
 * Where each day the engine marked as a rise sits on the fitness line: evenly
 * spaced across the width, the value mapped through the plot's own domain.
 */
export function riseDayPoints(
  series: number[],
  riseDays: number[],
  plot: RisePlot
): { x: number; y: number }[] {
  const last = series.length - 1;
  const span = plot.max - plot.min;
  const points: { x: number; y: number }[] = [];
  for (const i of riseDays) {
    const value = series[i];
    if (value === undefined) continue;
    points.push({
      x: (i / last) * plot.width,
      y: plot.top + plot.height * (1 - (value - plot.min) / span),
    });
  }
  return points;
}

/**
 * Whether a period is long enough that a day is a sliver of the plot. The rise
 * dots and the form bar's dividers are left out there, because a year of either is noise.
 */
export function isLongPeriod(period: SpanPeriod): boolean {
  return PERIOD_DAYS[period] >= PERIOD_DAYS['3m'];
}
