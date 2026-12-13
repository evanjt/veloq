import React, { useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useMetricSystem } from '@/shared/app';
import { formatPercent } from '@/shared/format';
import type { ParseKeys, TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { layout, typography, spacing } from '@/theme';
import { glyphMove, verdictRung, type TrendMetric } from '@/shared/format/trend';
import { spokenVerdict } from '@/shared/format/spoken';
import { RangeCoverage } from 'veloqrs';
import {
  formatDistance,
  formatFullDate,
  formatShortDate,
  getMonday,
  getSunday,
  formatDurationHuman,
  formatLoad,
} from '@/shared/format/format';
import type {
  PeriodTotals,
  StatMove,
  SummaryComparison,
  SummaryRange,
  SummaryStat,
  TrainingCardsRead,
} from '@/features/stats/hooks/useEngineStats';
import {
  CardHeader,
  EmptyState,
  ErrorState,
  PeriodPicker,
  type PeriodPickerOption,
  Shimmer,
  SkeletonGroup,
  StatTile,
  type StatTileDelta,
} from '@/shared/ui';

type TimeRange = SummaryRange;

const RANGE_LABEL_KEYS: Record<TimeRange, { current: ParseKeys; previous: ParseKeys }> = {
  week: { current: 'stats.thisWeek', previous: 'stats.vsLastWeek' },
  month: { current: 'stats.thisMonth', previous: 'stats.vsLastMonth' },
  '3m': { current: 'stats.monthAndTwoBefore', previous: 'stats.vsPrevious3Months' },
  '6m': { current: 'stats.monthAndFiveBefore', previous: 'stats.vsPrevious6Months' },
};

// The 3M and 6M of the other pickers are trailing spans of 90 and 180 days. These
// two start on the first of a calendar month, so they carry labels of their own.
const RANGE_BUTTON_KEYS: Record<TimeRange, ParseKeys> = {
  week: 'stats.week',
  month: 'stats.month',
  '3m': 'stats.threeCalendarMonths',
  '6m': 'stats.sixCalendarMonths',
};

const RANGE_OPTIONS: PeriodPickerOption<TimeRange>[] = (['week', 'month', '3m', '6m'] as const).map(
  (id) => ({ id, labelKey: RANGE_BUTTON_KEYS[id] })
);

/** The trend metric the engine judged each total as, whose polarity reads its glyph back. */
const STAT_METRIC: Record<SummaryStat, TrendMetric> = {
  count: 'weekCount',
  duration: 'weekHours',
  distance: 'weekDistance',
  tss: 'weekTss',
};

const NO_TOTALS: PeriodTotals = { count: 0, duration: 0, distance: 0, tss: 0 };

/**
 * The title names the period with its dates, and the subtitle sets the comparison beside the
 * numbers it qualifies. A week reads without its year, the longer ranges with it.
 */
function getTimeRangeLabel(
  range: TimeRange,
  t: TFunction,
  comparison: SummaryComparison | null
): { title: string; subtitle: string | undefined } {
  const keys = RANGE_LABEL_KEYS[range];
  if (!comparison) return { title: t(keys.current), subtitle: undefined };
  const format = range === 'week' ? formatShortDate : formatFullDate;
  const span = (start: Date, end: Date) =>
    t('stats.calendarRange', { start: format(start), end: format(end) });
  // A week is named whole, though its totals run to now.
  const titleSpan =
    range === 'week'
      ? span(getMonday(comparison.currentStart), getSunday(comparison.currentStart))
      : span(comparison.currentStart, comparison.currentEnd);
  return {
    title: `${t(keys.current)} · ${titleSpan}`,
    subtitle: `${t(keys.previous)} (${span(comparison.previousStart, comparison.previousEnd)})`,
  };
}

/** The engine's move for one total, stated as it was judged. */
function statDelta(stat: SummaryStat, move: StatMove | null): StatTileDelta | undefined {
  if (!move) return undefined;
  const { verdict, direction } = glyphMove(STAT_METRIC[stat], move.glyph);
  return {
    glyph: move.glyph,
    text: move.percent == null ? undefined : formatPercent(move.percent),
    tone: verdictRung(verdict),
    spoken: spokenVerdict(verdict, direction),
  };
}

/** The four-cell stats grid while its totals load, each cell the size of the stat it becomes. */
function StatsGridSkeleton() {
  return (
    <SkeletonGroup testID="weekly-summary-skeleton">
      <View style={styles.statsGrid}>
        {[0, 1, 2, 3].map((cell) => (
          <View key={cell} testID="weekly-summary-skeleton-cell" style={styles.statItem}>
            <Shimmer
              width="60%"
              height={typography.statsValue.lineHeight}
              borderRadius={layout.borderRadiusXs}
            />
            <Shimmer
              width="40%"
              height={typography.caption.lineHeight}
              borderRadius={layout.borderRadiusXs}
              style={styles.statLabelPlaceholder}
            />
          </View>
        ))}
      </View>
    </SkeletonGroup>
  );
}

interface WeeklySummaryProps {
  /** The card's part of the fitness screen read, which the screen makes once. */
  training: TrainingCardsRead;
}

export function WeeklySummary({ training }: WeeklySummaryProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const [timeRange, setTimeRange] = useState<TimeRange>('week');

  // Every range's two windows, totals and moves come from the fitness screen
  // read, judged once by the engine, so a tap between ranges reads nothing
  // and the week says what the home card says.
  const { data, isPending, error: readError, retry } = training;
  const comparison = data.comparisons?.[timeRange] ?? null;
  const currentStats = comparison?.current ?? NO_TOTALS;

  // Whether the period is on the device, judged by the engine beside the
  // moves it withholds for a period it holds only part of.
  const currentNotDownloaded = comparison?.currentCoverage === RangeCoverage.NotFetched;

  const labels = useMemo(
    () => getTimeRangeLabel(timeRange, t, comparison),
    [timeRange, t, comparison]
  );

  // The engine read settles in a tick; once it has, the empty-state branch
  // handles a period with nothing in it rather than spinning indefinitely.
  const isLoading = isPending;

  const header = (
    <View style={styles.header}>
      <CardHeader title={labels.title} subtitle={labels.subtitle} testID="weekly-summary-header" />
      <PeriodPicker
        testID="weekly-summary-range"
        value={timeRange}
        options={RANGE_OPTIONS}
        onChange={setTimeRange}
      />
    </View>
  );

  // Show empty state if no activities in current period
  if (readError != null || (!isLoading && currentStats.count === 0)) {
    return (
      <View style={styles.container} testID="weekly-summary">
        {header}
        {readError != null ? (
          <ErrorState
            variant="inline"
            error={readError}
            onRetry={retry}
            testID="weekly-summary-failed"
          />
        ) : (
          <EmptyState
            variant="inline"
            testID="weekly-summary-empty"
            title={
              currentNotDownloaded ? t('stats.rangeNotDownloaded') : t('stats.noActivitiesInPeriod')
            }
          />
        )}
      </View>
    );
  }

  return (
    <View style={styles.container} testID="weekly-summary">
      {header}

      {isLoading ? (
        <StatsGridSkeleton />
      ) : (
        <>
          {/* Stats grid */}
          <View style={styles.statsGrid}>
            {(
              [
                ['count', String(currentStats.count), t('stats.activities')],
                ['duration', formatDurationHuman(currentStats.duration), t('activity.duration')],
                [
                  'distance',
                  formatDistance(currentStats.distance, isMetric),
                  t('activity.distance'),
                ],
                ['tss', formatLoad(currentStats.tss), t('metrics.load')],
              ] as const
            ).map(([stat, value, label]) => (
              <View key={stat} style={styles.statItem}>
                <StatTile
                  testID={`weekly-summary-${stat}`}
                  size="md"
                  label={label}
                  value={value}
                  delta={statDelta(stat, comparison?.moves[stat] ?? null)}
                />
              </View>
            ))}
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {},
  header: {
    marginBottom: spacing.md,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -spacing.xs,
  },
  statItem: {
    width: '50%',
    paddingHorizontal: spacing.xs,
    marginBottom: spacing.sm,
  },
  statLabelPlaceholder: {
    marginTop: spacing.xxs,
  },
});
