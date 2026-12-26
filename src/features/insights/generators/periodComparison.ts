import type { RoutePath } from '@/shared/app/navigation';
import type {
  DataPoint,
  InsightMethodology,
  InsightSupportingData,
  Insight,
  PeriodComparison,
  TFunc,
  SeriesPoint,
  SupportingTrend,
  WeeklyTotal,
} from '../types';
import { makeInsight } from '../lib/insightBuilder';
import { ACTIVE_WINDOW_DAYS } from '../lib/config';
import type {
  InsightCandidate,
  LocaleKey,
  PeriodsContext,
  WordingContext,
} from '../lib/insightCandidate';
import { formatDurationHuman, formatLoad } from '@/shared/format/format';
import { fitnessTarget, rangeCovering } from '@/shared/app/fitnessEntry';
import { sparkline } from '../lib/sparkline';
import { printedValue } from '../lib/printedValue';
import {
  trendIcon,
  verdictRung,
  type TrendDirection,
  type TrendMetric,
  type TrendVerdict,
} from '@/shared/format/trend';
import { formatSignedPercent } from '@/shared/format';

/** A week against the week before it. */
const WEEK_OVER_WEEK_DAYS = 14;

/** A week against the four weeks before it, so the whole span is five. */
const WEEK_AGAINST_CHRONIC_DAYS = ACTIVE_WINDOW_DAYS + 7;

/** Weekly totals at the starts supplied by the engine. */
function weeklySeries(weeks: readonly WeeklyTotal[] | undefined, useTss: boolean): SeriesPoint[] {
  if (!weeks) return [];
  return weeks.map((week) => ({
    value: displayValue(useTss ? week.stats.totalTss : week.stats.totalDuration, useTss),
    date: week.start,
    partial: week.partial,
  }));
}

function weeksTarget(weeks: readonly WeeklyTotal[] | undefined, fallbackDays: number): RoutePath {
  const first = weeks?.[0];
  const last = weeks?.[weeks.length - 1];
  const days = first && last ? Math.ceil((last.start - first.start) / 86_400) + 7 : 0;
  return fitnessTarget({ range: rangeCovering(Math.max(days, fallbackDays)) });
}

/**
 * The comparison as the engine judged it. Load is `weekTss` and time is
 * `weekHours`, which names the metric for the icon table; the direction and
 * verdict are the engine's and are not re-judged here.
 */
function comparisonTrend(comparison: PeriodComparison): {
  metric: TrendMetric;
  trend: SupportingTrend;
} {
  const metric: TrendMetric = comparison.metric === 'tss' ? 'weekTss' : 'weekHours';
  return {
    metric,
    trend: {
      direction: comparison.direction as TrendDirection,
      verdict: comparison.verdict as TrendVerdict,
    },
  };
}

/** A comparison's total as the caption states it, in the unit it was compared in. */
function captionValue(value: number, useTss: boolean): string {
  return useTss ? formatLoad(value) : formatDurationHuman(value);
}

/** A weekly bar's value, which `displayValue` holds in minutes for time, as the caption states it. */
function weeklyCaption(value: number, useTss: boolean): string {
  return captionValue(useTss ? value : value * 60, useTss);
}

/** A comparison's own value as the card shows it: load as it stands, seconds as minutes. */
function displayValue(value: number, useTss: boolean): number {
  return Math.round(useTss ? value : value / 60);
}

/**
 * The names a comparison's measure is given: the change title, the average
 * title and the weekly series label. All three follow the flag that picks the
 * line and the figures, so a comparison made in hours is never named as load.
 */
function measureNames(useTss: boolean) {
  return useTss
    ? ({
        change: 'insights.weeklyLoadChange',
        average: 'insights.weeklyLoad.title',
        series: 'insights.data.weeklyLoad',
      } as const)
    : ({
        change: 'insights.weeklyVolumeChange',
        average: 'insights.weeklyTime.title',
        series: 'insights.data.weeklyTime',
      } as const);
}

/** The locale keys a volume card reads. */
export const PERIOD_COMPARISON_WORDS: readonly LocaleKey[] = [
  { key: 'insights.loadBody' },
  { key: 'insights.volumeBody' },
  { key: 'insights.weeklyLoadChange' },
  { key: 'insights.weeklyVolumeChange' },
  { key: 'insights.weeklyLoad.title' },
  { key: 'insights.weeklyTime.title' },
  { key: 'insights.data.weeklyLoad' },
  { key: 'insights.data.weeklyTime' },
  { key: 'insights.methodology.periodComparison' },
  { key: 'insights.methodology.periodComparisonRestDay' },
  { key: 'insights.caption.thisWeekAgainstLast' },
  { key: 'insights.caption.lastWeekAgainstAverage' },
  { key: 'insights.data.thisWeek' },
  { key: 'insights.data.lastWeek' },
  { key: 'insights.data.change' },
  { key: 'insights.data.samePointLastWeek' },
  { key: 'insights.data.fourWeekAvgTss' },
  { key: 'insights.line.weekLoad' },
  { key: 'insights.line.weekTime' },
  { key: 'insights.line.lastWeekLoad' },
  { key: 'insights.line.lastWeekTime' },
  { key: 'insights.data.activitiesThisWeek' },
  { key: 'insights.data.activitiesLastWeek' },
];

/**
 * The volume card the engine decided: this week against last, or last week
 * against the four before it. The engine decides whether the change is worth
 * saying, and this words it over the weeks the bundle carries.
 */
export function periodComparisonInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const periods = context.periods;
  if (!periods) return null;
  if (candidate.key === 'period_comparison.average') {
    return lastWeekAgainstAverage(candidate, periods, context.now, context.t);
  }
  if (candidate.key !== 'period_comparison.week') return null;
  const { current: cur, previous: prev, weekOverWeek } = periods;
  const chronicWeeks = periods.weeks;
  const now = context.now;
  const t = context.t;
  if (!weekOverWeek) return null;

  const useTss = weekOverWeek.metric === 'tss';
  const ratio = weekOverWeek.ratio;
  // The change is printed once, and the title and the change row both carry it.
  const change = formatSignedPercent(ratio);
  const { metric, trend } = comparisonTrend(weekOverWeek);
  const icon = trendIcon(metric, trend.direction);
  const iconTone = verdictRung(trend.verdict);

  const body = useTss
    ? t('insights.loadBody', {
        currentTss: formatLoad(cur.totalTss),
        previousTss: formatLoad(prev.totalTss),
        currentDuration: formatDurationHuman(cur.totalDuration),
        previousDuration: formatDurationHuman(prev.totalDuration),
      })
    : t('insights.volumeBody', {
        current: formatDurationHuman(cur.totalDuration),
        previous: formatDurationHuman(prev.totalDuration),
      });

  const names = measureNames(useTss);

  const comparisonMethodology: InsightMethodology = {
    description: t('insights.methodology.periodComparison'),
  };
  const caption = t('insights.caption.thisWeekAgainstLast', {
    current: captionValue(weekOverWeek.current, useTss),
    previous: captionValue(weekOverWeek.previous, useTss),
  });

  const thisWeek: DataPoint = {
    label: t('insights.data.thisWeek'),
    value: displayValue(weekOverWeek.current, useTss),
    unit: useTss ? undefined : 'min',
  };
  const weekOverWeekChange: DataPoint = {
    label: t('insights.data.change'),
    value: change,
    context: 'neutral',
  };
  const samePointLastWeek: DataPoint = {
    label: t('insights.data.samePointLastWeek'),
    value: displayValue(weekOverWeek.previous, useTss),
    unit: useTss ? undefined : 'min',
  };
  const line = t(useTss ? 'insights.line.weekLoad' : 'insights.line.weekTime', {
    change: printedValue(weekOverWeekChange),
    current: printedValue(thisWeek),
    previous: printedValue(samePointLastWeek),
  });
  const comparisonSupportingData: InsightSupportingData = {
    // The weekly totals in the comparison's unit, including the compared week.
    ...sparkline(
      weeklySeries(chronicWeeks, useTss),
      t(names.series),
      weeksTarget(chronicWeeks, WEEK_OVER_WEEK_DAYS),
      {
        kind: 'bars',
        mark: { date: weekOverWeek.comparedStart },
        format: (value) => weeklyCaption(value, useTss),
      }
    ),
    trend,
    hero: thisWeek,
    comparisonData: {
      current: thisWeek,
      previous: samePointLastWeek,
      change: weekOverWeekChange,
    },
    change: weekOverWeekChange,
    dataPoints: [
      {
        label: t('insights.data.activitiesThisWeek'),
        value: cur.count,
      },
      {
        label: t('insights.data.activitiesLastWeek'),
        value: prev.count,
      },
    ],
  };

  const periodMeta = {
    sourceTimestamp: now,
    comparisonKind: 'self' as const,
  };

  return makeInsight({
    id: 'period_comparison-volume',
    category: 'period_comparison',
    priority: candidate.priority as Insight['priority'],
    icon,
    iconTone,
    title: t(names.change, { percent: change }),
    subtitle: caption,
    line,
    body,
    // A comparison is a picture of a fitness window, so it opens that
    // window. It used to open the Insights tab, which is where the sheet
    // was opened from, so the tap read as doing nothing.
    navigationTarget: weeksTarget(chronicWeeks, WEEK_OVER_WEEK_DAYS),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    methodology: comparisonMethodology,
    supportingData: comparisonSupportingData,
    meta: periodMeta,
  });
}

function lastWeekAgainstAverage(
  candidate: InsightCandidate,
  periods: PeriodsContext,
  now: number,
  t: TFunc
): Insight | null {
  const comparison = periods.weekAgainstChronic;
  const chronicWeeks = periods.weeks;
  if (!comparison) return null;

  const useTss = comparison.metric === 'tss';
  const names = measureNames(useTss);
  const ratio = comparison.ratio;

  const { metric, trend } = comparisonTrend(comparison);
  const lastWeek: DataPoint = {
    label: t('insights.data.lastWeek'),
    value: displayValue(comparison.current, useTss),
    unit: useTss ? undefined : 'min',
  };
  const change = formatSignedPercent(ratio);
  const chronicChange: DataPoint = {
    label: t('insights.data.change'),
    value: change,
    context: 'neutral',
  };
  const fourWeekAverage: DataPoint = {
    label: t('insights.data.fourWeekAvgTss'),
    value: displayValue(comparison.previous, useTss),
    unit: useTss ? undefined : 'min',
  };

  return makeInsight({
    id: 'period_comparison-volume',
    category: 'period_comparison',
    priority: candidate.priority as Insight['priority'],
    icon: trendIcon(metric, trend.direction),
    iconTone: verdictRung(trend.verdict),
    title: t(names.average, { percent: change }),
    subtitle: t('insights.caption.lastWeekAgainstAverage', {
      current: captionValue(comparison.current, useTss),
      previous: captionValue(comparison.previous, useTss),
    }),
    line: t(useTss ? 'insights.line.lastWeekLoad' : 'insights.line.lastWeekTime', {
      change: printedValue(chronicChange),
      current: printedValue(lastWeek),
      previous: printedValue(fourWeekAverage),
    }),
    navigationTarget: weeksTarget(chronicWeeks, WEEK_AGAINST_CHRONIC_DAYS),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
    },
    supportingData: {
      ...sparkline(
        weeklySeries(chronicWeeks, useTss),
        t(names.series),
        weeksTarget(chronicWeeks, WEEK_AGAINST_CHRONIC_DAYS),
        {
          kind: 'bars',
          mark: { date: comparison.comparedStart },
          format: (value) => weeklyCaption(value, useTss),
        }
      ),
      trend,
      hero: lastWeek,
      comparisonData: {
        current: lastWeek,
        previous: fourWeekAverage,
        change: chronicChange,
      },
      change: chronicChange,
    },
    methodology: {
      description: t('insights.methodology.periodComparisonRestDay'),
    },
  });
}
