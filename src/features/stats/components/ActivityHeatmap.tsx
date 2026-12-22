import { useMemo } from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import { useTheme } from '@/shared/app';
import { Text } from 'react-native-paper';
import { Txt } from '@/shared/ui/Txt';
import { useTranslation } from 'react-i18next';
import { RangeCoverage } from 'veloqrs';
import {
  ChartKey,
  ChartShowDataButton,
  daysTable,
  withPeriod,
  type SummaryDay,
} from '@/shared/charts';
import { colors, darkColors, typography, spacing, contributionRamp } from '@/theme';
import type { TrainingCardsRead } from '../hooks/useEngineStats';
import { useWindowCoverage } from '@/shared/native/useRangeCoverage';
import { formatDurationHuman, formatFullDate } from '@/shared/format/format';
import { HEATMAP_CELL_SIZE } from '../lib/heatmapGrid';
import { CardHeader } from '@/shared/ui/CardHeader';
import { StatTile } from '@/shared/ui/StatTile';
import { useCalendarDayPanel, type CalendarPanelCell } from '@/features/fitness';
import { formatLocalDate } from '@/shared/time/localDay';
import { CHART_EMPTY_INLINE, EmptyState } from '@/shared/ui/EmptyState';
import { ErrorState } from '@/shared/ui/ErrorState';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { ABSENT } from '@/shared/format/absent';

interface ActivityHeatmapProps {
  /** The card's part of the fitness screen read, which the screen makes once. */
  training: TrainingCardsRead;
  /**
   * The day the pinned period bar's grid selects, which the panel states, or
   * null for none: the panel then states the window's latest day.
   */
  selectedDate?: string | null | undefined;
}

/**
 * The legend's bins, intensity 1 to 4, which the engine brackets on the day's
 * total moving time: up to 45 minutes, then 1.5 h, then 2.5 h, then beyond.
 */
const LEGEND_BINS = [
  'stats.dailyTimeUpTo45Minutes',
  'stats.dailyTime45MinutesToOneAndAHalfHours',
  'stats.dailyTimeOneAndAHalfToTwoAndAHalfHours',
  'stats.dailyTimeOverTwoAndAHalfHours',
] as const;

const CELL_SIZE = HEATMAP_CELL_SIZE;
/** Cells of the day panel per row at default text size, and at a larger one. */
const PANEL_COLUMNS = 4;
const PANEL_COLUMNS_LARGE_TEXT = 2;
const LARGE_TEXT_SCALE = 1.3;

/**
 * The panel's cells: the same set for every day, four to a row, two at large text, so a
 * value is always in the same place.
 */
function DayCells({ cells }: { cells: CalendarPanelCell[] }) {
  const { fontScale } = useWindowDimensions();
  const columns = fontScale >= LARGE_TEXT_SCALE ? PANEL_COLUMNS_LARGE_TEXT : PANEL_COLUMNS;
  return (
    <View style={styles.panelCells}>
      {cells.map((cell) => (
        <View key={cell.metric} style={{ width: `${100 / columns}%` }}>
          <StatTile
            size="sm"
            figures="tabular"
            label={cell.label}
            value={cell.value}
            testID={`activity-heatmap-day-cell-${cell.metric}`}
          />
        </View>
      ))}
    </View>
  );
}

export function ActivityHeatmap({ training, selectedDate = null }: ActivityHeatmapProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // Level 0 to 4, the engine's bracket of the day's total moving time.
  const intensityColors = contributionRamp[isDark ? 'dark' : 'light'];
  // The one interval every part of the card describes, and the days the
  // fitness screen read takes for it. It moves with the local date, so a
  // calendar left open past midnight moves with it. The grid is as wide as
  // the weeks the read draws, from the first day the device holds, at most
  // a year.
  const {
    windows: { heatmap: grid },
    data: { heatmap, calendarOlderOwed },
    isPending,
    error: readError,
    retry,
  } = training;
  const firstDay = grid.cells[0].date;
  const lastDay = grid.cells[grid.cells.length - 1].date;

  // The engine updates this cache from activity metrics writes and removals.
  // Migration rebuilds it from stored metrics on upgrade. A read that throws
  // leaves the grid empty, and the card says the read failed.
  const days = useMemo(() => {
    const map = new Map<
      string,
      { intensity: number; totalDuration: number; activityCount: number }
    >();
    for (const day of heatmap) map.set(day.date, day);
    return map;
  }, [heatmap]);

  const coverage = useWindowCoverage(firstDay, lastDay);
  // The panel under the grid states the held day, or the latest day while none is held. Its
  // cells are the same for every day, so only the values move while a finger drags.
  const panel = useCalendarDayPanel(
    selectedDate,
    formatLocalDate(grid.first),
    formatLocalDate(grid.last)
  );

  // The count of activities on the days drawn. A day whose activities have
  // no moving time still counts.
  const totalActivities = useMemo(() => {
    let total = 0;
    for (const cell of grid.cells) total += days.get(cell.date)?.activityCount ?? 0;
    return total;
  }, [grid, days]);

  // Names follow the app language. `t` is rebound when the language
  // changes, which is what rebuilds them.
  const range = useMemo(
    () =>
      t('stats.calendarRange', {
        start: formatFullDate(grid.first),
        end: formatFullDate(grid.last),
      }),
    [grid, t]
  );

  // What the Show data sheet lists: every day of the window, and the
  // total moving time the colour stands for on each day that holds one.
  const table = useMemo(() => {
    const title = t('stats.activityCalendar');
    const summaryDays: SummaryDay[] = grid.cells.map((cell) => {
      const day = days.get(cell.date);
      const total = day && day.totalDuration > 0 ? day.totalDuration : null;
      return {
        label: formatFullDate(cell.date),
        key: cell.date,
        count: day?.activityCount ?? 0,
        value: total,
        cells: [String(day?.activityCount ?? 0), total ? formatDurationHuman(total) : ABSENT],
      };
    });
    return withPeriod(
      daysTable(
        title,
        [t('charts.column.date'), t('charts.column.activities'), t('stats.dailyTime')],
        summaryDays
      ),
      range
    );
  }, [grid, days, range, t]);

  // Show empty state when the drawn range holds nothing. The cache is the
  // source, so an empty grid and no activities are the same thing, and the
  // census says whether that is the account or a range never downloaded.
  if (totalActivities === 0) {
    const notDownloaded = coverage === RangeCoverage.NotFetched;
    return (
      <View style={styles.container}>
        <CardHeader title={t('stats.activityCalendar')} />
        {readError != null ? (
          <ErrorState
            variant="inline"
            error={readError}
            onRetry={retry}
            testID="activity-heatmap-failed"
          />
        ) : isPending ? (
          // Until the first answer there is nothing to say about the range, so
          // the empty's room is held blank and nothing moves when it lands.
          <View style={styles.pending} />
        ) : (
          <EmptyState
            variant="chart"
            title={notDownloaded ? t('stats.rangeNotDownloaded') : t('stats.noActivityData')}
            description={notDownloaded ? undefined : t('stats.completeActivitiesHeatmap')}
          />
        )}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header */}
      <CardHeader
        testID="activity-heatmap-header"
        title={t('stats.activityCalendar')}
        subtitle={range}
        accessory={
          <Txt role="caption" tone="secondary" dense testID="activity-heatmap-count">
            {t('stats.activitiesCount', { count: totalActivities })}
          </Txt>
        }
      />

      <View testID="activity-heatmap-day-panel" style={styles.panel}>
        <Txt role="caption" tone="secondary" dense testID="activity-heatmap-day-line">
          {[
            formatFullDate(panel.date),
            t('stats.activitiesCount', { count: days.get(panel.date)?.activityCount ?? 0 }),
            days.get(panel.date)?.totalDuration
              ? formatDurationHuman(days.get(panel.date)?.totalDuration ?? 0)
              : ABSENT,
          ].join(' · ')}
        </Txt>
        <DayCells cells={panel.cells} />
      </View>

      {/* The grid draws what the device holds, so a shorter one says the
            year before it is not all downloaded rather than untrained. */}
      {calendarOlderOwed > 0 && (
        <Text
          testID="activity-heatmap-older-owed"
          style={[
            styles.partial,
            { color: isDark ? darkColors.textSecondary : colors.textSecondary },
          ]}
        >
          {t('stats.calendarOlderOwed', { count: calendarOlderOwed })}
        </Text>
      )}

      {/* Legend: the measure the colour stands for, and its bins */}
      <View style={styles.legendRow}>
        <View testID="activity-heatmap-legend" style={styles.legend}>
          <Txt role="captionBold" tone="secondary" dense>
            {t('stats.dailyTime')}
          </Txt>
          <ChartKey
            isDark={isDark}
            maxFontSizeMultiplier={DENSE_TEXT_SCALE}
            testID="activity-heatmap-bins"
            entries={LEGEND_BINS.map((key, idx) => ({
              kind: 'cell' as const,
              color: intensityColors[idx + 1],
              size: CELL_SIZE,
              label: t(key),
            }))}
          />
        </View>
        <ChartShowDataButton table={table} testID="activity-heatmap-plot" flush />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {},
  panel: {
    marginTop: spacing.xs,
    rowGap: spacing.xs,
  },
  panelCells: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  partial: {
    ...typography.caption,
    marginTop: spacing.sm,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.sm,
    rowGap: spacing.xs,
  },
  pending: {
    minHeight: CHART_EMPTY_INLINE,
  },
});
