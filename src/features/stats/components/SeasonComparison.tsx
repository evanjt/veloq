import React, { useEffect, useMemo, useState, useCallback } from 'react';
import { View, LayoutChangeEvent, StyleSheet } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useTheme } from '@/shared/app';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { Picture, Skia } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { RangeCoverage } from 'veloqrs';
import {
  colors,
  colorWithOpacity,
  ink,
  layout,
  opacity,
  spacing,
  themedStyles,
  typography,
} from '@/theme';
import type {
  MonthTotals,
  PeriodTotals,
  SummaryComparison,
  SummaryStat,
  TrainingCardsRead,
} from '@/features/stats/hooks/useEngineStats';
import {
  Card,
  ChangeChip,
  ErrorState,
  ToggleButton,
  CardHeader,
  EmptyState,
  Stack,
} from '@/shared/ui';
import { StatTile } from '@/shared/ui/StatTile';
import { seasonChange } from '@/features/stats/lib/periodWindows';
import { seasonColours } from '@/features/stats/lib/seasonColours';
import { useWindowCoverage } from '@/shared/native/useRangeCoverage';
import { formatFullDate, getIntlLocale, metersToLongDistance } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import {
  ChartSurface,
  drawChartBar,
  lanesSummary,
  niceScale,
  seriesTable,
  useChartColors,
  useChartGestures,
  YAxisLabels,
  withPeriod,
  type SummarySeries,
} from '@/shared/charts';
import { ChartLabel } from '@/shared/charts/ChartLabel';
import { formatDecimalTrimmed } from '@/shared/format';
import {
  seasonNumberText,
  seasonUnit,
  seasonValueText,
  type SeasonMetric,
} from '@/features/stats/lib/seasonValue';

interface SeasonComparisonProps {
  /** The card's part of the fitness screen read, which the screen makes once. */
  training: TrainingCardsRead;
  /** Height of the chart */
  height?: number;
  /** The page's one measure, when a page shares it between cards; the card keeps its own otherwise. */
  metric?: SeasonMetric | undefined;
  onMetricChange?: ((metric: SeasonMetric) => void) | undefined;
}

/** The engine total each of the card's metrics reads. */
const SEASON_STAT: Record<SeasonMetric, SummaryStat> = {
  hours: 'duration',
  distance: 'distance',
  tss: 'tss',
};

const NO_TOTALS: PeriodTotals = { count: 0, duration: 0, distance: 0, tss: 0 };

/**
 * The engine's change for one metric as a percentage, or null when it judged
 * none: a zero baseline, or a period the device holds only part of.
 */
function seasonPercent(comparison: SummaryComparison | undefined | null, metric: SeasonMetric) {
  return comparison?.moves[SEASON_STAT[metric]]?.change ?? null;
}

/**
 * One year's twelve bars, from the engine's monthly aggregate.
 *
 * A month with no activity is absent from the aggregate rather than zero, so
 * the twelve slots are filled here: the chart draws every month of the year and
 * a missing one is a gap, not a shorter axis.
 */
function monthBars(
  months: MonthTotals[],
  year: number,
  metric: 'hours' | 'distance' | 'tss',
  isMetric: boolean
): number[] {
  const bars = new Array(12).fill(0);
  for (const row of months) {
    if (row.year !== year) continue;
    const value =
      metric === 'hours'
        ? row.duration / 3600
        : metric === 'distance'
          ? metersToLongDistance(row.distance, isMetric)
          : row.tss;
    bars[row.month - 1] = Math.round(value * 10) / 10;
  }
  return bars;
}

/** One period's total in the unit the card prints, rounded as the bars are. */
function metricValue(
  totals: PeriodTotals,
  metric: 'hours' | 'distance' | 'tss',
  isMetric: boolean
): number {
  const value =
    metric === 'hours'
      ? totals.duration / 3600
      : metric === 'distance'
        ? metersToLongDistance(totals.distance, isMetric)
        : totals.tss;
  return Math.round(value * 10) / 10;
}

const BAR_WIDTH = 8;
const BAR_GAP = spacing.xxs;
/** The strip under the bars the month letters sit in. */
const MONTH_STRIP = 20;
/** Room kept above the tallest bar for its tick label. */
const BAR_HEADROOM = 10;
const PLOT_PADDING = { top: BAR_HEADROOM, bottom: MONTH_STRIP } as const;
/** Steps the value axis is cut into, so the gutter carries three or four round values. */
const Y_INTERVALS = 2;

/** Where the bar pair for a month is centred, in a chart `width` wide. */
function monthCentreX(width: number, monthIndex: number): number {
  const groupWidth = width / 12;
  return groupWidth * monthIndex + groupWidth / 2;
}

export function SeasonComparison({
  training,
  height = 200,
  metric: sharedMetric,
  onMetricChange,
}: SeasonComparisonProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const isMetric = useMetricSystem();
  const [ownMetric, setOwnMetric] = useState<SeasonMetric>('hours');
  const metric = sharedMetric ?? ownMetric;
  const setMetric = onMetricChange ?? setOwnMetric;

  // The two calendar years the chart draws, and no more: the totals come from
  // the engine's own GROUP BY rather than from a parsed year of bodies. The
  // year and month to date are set against the same span of last year, never
  // against a whole one, and all of it is the fitness screen's one read.
  const {
    windows,
    data: { months, seasonYear, seasonMonths },
    error: readError,
    retry,
  } = training;
  const { currentYear, currentMonth, firstDay, lastDay } = useMemo(
    () => ({
      currentYear: windows.today.getFullYear(),
      currentMonth: windows.today.getMonth(),
      firstDay: formatLocalDate(windows.seasonFrom),
      lastDay: formatLocalDate(windows.today),
    }),
    [windows]
  );
  const coverage = useWindowCoverage(firstDay, lastDay);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);

  const onChartLayout = useCallback((event: LayoutChangeEvent) => {
    setMeasuredWidth(event.nativeEvent.layout.width);
  }, []);

  // Show empty state when neither year has an activity in it.
  const hasData = months.length > 0;

  const locale = getIntlLocale();
  const data = useMemo(() => {
    const currentTotals = monthBars(months, currentYear, metric, isMetric);
    const previousTotals = monthBars(months, currentYear - 1, metric, isMetric);
    // The bars keep whole months, but the percentage is judged on the to-date span.
    const toDateEntry: SummaryComparison | undefined = seasonMonths[currentMonth];

    // Month names follow the app language, the short one for the tooltip and
    // the narrow one under each pair of bars.
    return currentTotals.map((current, idx) => {
      const first = new Date(currentYear, idx, 1);
      return {
        month: first.toLocaleDateString(locale, { month: 'short' }),
        letter: first.toLocaleDateString(locale, { month: 'narrow' }),
        current,
        previous: previousTotals[idx],
        toDate:
          idx === currentMonth && toDateEntry
            ? {
                current: metricValue(toDateEntry.current, metric, isMetric),
                previous: metricValue(toDateEntry.previous, metric, isMetric),
              }
            : null,
      };
    });
  }, [months, seasonMonths, currentYear, currentMonth, metric, isMetric, locale]);

  // Each month's bar pair is one scrub stop, centred in its twelfth of the width,
  // so the shared scrub snaps to the month under the finger.
  const handleSelect = useCallback((_month: unknown, idx: number) => setSelectedMonth(idx), []);
  const handleInteractionChange = useCallback((active: boolean) => {
    if (!active) setSelectedMonth(null);
  }, []);
  const metricLabels = {
    hours: { label: t('stats.hours') },
    distance: { label: t('activity.distance') },
    tss: { label: t('metrics.load') },
  };

  const unit = seasonUnit(metric, isMetric);
  const valueText = useCallback(
    (value: number | undefined) => seasonValueText(value, metric, isMetric),
    [metric, isMetric]
  );
  const describeMonth = useCallback(
    (month: (typeof data)[number]) => {
      const shown = month.toDate ?? month;
      return [
        month.toDate ? t('stats.monthToDate', { month: month.month }) : month.month,
        `${currentYear - 1} ${valueText(shown.previous)}`,
        `${currentYear} ${valueText(shown.current)}`,
      ].join(', ');
    },
    [valueText, currentYear, t]
  );
  // What a screen reader hears and the Show data sheet lists: each year's month totals. A month
  // of this year still to come is a gap, not a month with nothing in it.
  const metricLabel = metricLabels[metric].label;
  // Both years are read from the first day of last year to today.
  const period = useMemo(
    () =>
      t('stats.calendarRange', {
        start: formatFullDate(windows.seasonFrom),
        end: formatFullDate(windows.today),
      }),
    [windows, t]
  );
  const reading = useMemo(() => {
    const title = `${t('stats.seasonComparison')}, ${metricLabel}`;
    const year = (
      name: number,
      pick: (month: (typeof data)[number], idx: number) => number | null
    ) =>
      ({
        name: String(name),
        unit: unit || undefined,
        points: data.map((month, idx) => ({ label: month.month, value: pick(month, idx) })),
        format: valueText,
      }) satisfies SummarySeries;
    const lanes = [
      year(currentYear - 1, (month) => month.previous ?? null),
      year(currentYear, (month, idx) => (idx > currentMonth ? null : month.current)),
    ];
    return {
      summary: lanesSummary(title, lanes, t),
      table: withPeriod(seriesTable(title, t('charts.column.month'), lanes), period),
    };
  }, [data, unit, valueText, metricLabel, currentYear, currentMonth, period, t]);

  const {
    gesture: panGesture,
    syncXCoords,
    accessibilityProps,
  } = useChartGestures({
    data,
    accessibilityLabel: t('stats.seasonComparison'),
    onSelect: handleSelect,
    onInteractionChange: handleInteractionChange,
    describePoint: describeMonth,
  });
  const monthCentres = useMemo(
    () =>
      measuredWidth > 0 ? Array.from({ length: 12 }, (_, i) => monthCentreX(measuredWidth, i)) : [],
    [measuredWidth]
  );
  useEffect(() => {
    syncXCoords(monthCentres, (x) => x);
  }, [monthCentres, syncXCoords]);

  const maxValue = useMemo(() => {
    return Math.max(...data.flatMap((d) => [d.current, d.previous]));
  }, [data]);
  const chartColors = useChartColors();
  // The bars are scaled to the round top of the axis, so each gridline is the value its label names.
  const yScale = useMemo(() => niceScale([0, maxValue], Y_INTERVALS), [maxValue]);
  const axisMax = yScale.domain[1];

  const paint = seasonColours(isDark);
  const colorCurrent = paint.current;
  const colorPrevious = paint.previous;

  // Calculate totals
  const totals = useMemo(
    () => ({
      currentTotal: metricValue(seasonYear?.current ?? NO_TOTALS, metric, isMetric),
      previousTotal: metricValue(seasonYear?.previous ?? NO_TOTALS, metric, isMetric),
      pctChange: seasonPercent(seasonYear, metric),
    }),
    [seasonYear, metric, isMetric]
  );

  // Get selected month data for tooltip. A month after this one has no
  // comparison, and the engine set this one to date against last year's same days.
  const selectedMonthData = selectedMonth !== null ? data[selectedMonth] : null;
  const selectedMonthDiff =
    selectedMonth !== null ? seasonPercent(seasonMonths[selectedMonth], metric) : null;
  const monthChange = selectedMonthDiff !== null ? seasonChange(metric, selectedMonthDiff) : null;
  const totalChange = totals.pctChange !== null ? seasonChange(metric, totals.pctChange) : null;

  // Build the bar chart as a single Skia Picture
  const chartPicture = useMemo(() => {
    const w = measuredWidth;
    if (w === 0 || maxValue === 0) return null;

    const chartHeight = height;
    const barAreaHeight = chartHeight - MONTH_STRIP;
    const barSpan = barAreaHeight - BAR_HEADROOM;

    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, w, chartHeight));

    const barPaint = Skia.Paint();
    barPaint.setAntiAlias(true);

    const highlightPaint = Skia.Paint();
    highlightPaint.setAntiAlias(true);

    const labelPaint = Skia.Paint();
    labelPaint.setAntiAlias(true);

    const dotPaint = Skia.Paint();
    dotPaint.setAntiAlias(true);
    dotPaint.setColor(Skia.Color(colorCurrent));

    const gridPaint = Skia.Paint();
    gridPaint.setAntiAlias(true);
    gridPaint.setColor(Skia.Color(chartColors.grid));
    gridPaint.setStrokeWidth(StyleSheet.hairlineWidth);
    for (const tick of yScale.ticks) {
      const y = barAreaHeight - (tick / axisMax) * barSpan;
      canvas.drawLine(0, y, w, y, gridPaint);
    }

    for (let idx = 0; idx < 12; idx++) {
      const d = data[idx];
      const groupCenterX = monthCentreX(w, idx);
      const isCurrentMonth = idx === currentMonth;
      const isSelected = idx === selectedMonth;

      // Draw highlight background for current month or selected month
      if (isCurrentMonth || isSelected) {
        const hlColor = isSelected
          ? isDark
            ? colorWithOpacity(ink.white, opacity.tint2)
            : colorWithOpacity(ink.black, opacity.tint1)
          : paint.currentMonthBand;
        highlightPaint.setColor(Skia.Color(hlColor));
        canvas.drawRRect(
          Skia.RRectXY(
            Skia.XYWHRect(
              groupCenterX - (BAR_WIDTH + BAR_GAP / 2) - 4,
              0,
              BAR_WIDTH * 2 + BAR_GAP + 8,
              chartHeight
            ),
            layout.borderRadiusSm,
            layout.borderRadiusSm
          ),
          highlightPaint
        );
      }

      // Opacity for non-selected months when a month is selected
      const barOpacity = selectedMonth !== null && !isSelected ? 0.4 : 1.0;

      // Last year's bar on the left, this year's on the right.
      barPaint.setColor(Skia.Color(colorPrevious));
      barPaint.setAlphaf(barOpacity);
      drawChartBar(canvas, barPaint, {
        x: groupCenterX - BAR_GAP / 2 - BAR_WIDTH / 2,
        from: barAreaHeight,
        to: barAreaHeight - (d.previous / axisMax) * barSpan,
        width: BAR_WIDTH,
      });
      barPaint.setColor(Skia.Color(colorCurrent));
      barPaint.setAlphaf(barOpacity);
      drawChartBar(canvas, barPaint, {
        x: groupCenterX + BAR_GAP / 2 + BAR_WIDTH / 2,
        from: barAreaHeight,
        to: barAreaHeight - (d.current / axisMax) * barSpan,
        width: BAR_WIDTH,
      });

      // Draw current month indicator dot (below label area)
      if (isCurrentMonth && !isSelected) {
        dotPaint.setColor(Skia.Color(colorCurrent));
        canvas.drawCircle(groupCenterX, chartHeight - 2, 2, dotPaint);
      }
    }

    return recorder.finishRecordingAsPicture();
  }, [
    data,
    maxValue,
    yScale,
    axisMax,
    chartColors.grid,
    height,
    isDark,
    selectedMonth,
    currentMonth,
    colorCurrent,
    colorPrevious,
    paint.currentMonthBand,
    measuredWidth,
  ]);

  // Month labels - kept as native Text for proper font rendering
  const monthLabels = useMemo(() => {
    return data.map((d, idx) => ({
      letter: d.letter,
      isCurrentMonth: idx === currentMonth,
      isSelected: idx === selectedMonth,
    }));
  }, [data, currentMonth, selectedMonth]);

  const notDownloaded = coverage === RangeCoverage.NotFetched;
  // The unit is printed once, on the top label.
  const yTicks = yScale.ticks.map((value, i) => ({
    value,
    label:
      i === yScale.ticks.length - 1
        ? `${formatDecimalTrimmed(value, 1)} ${unit}`.trim()
        : formatDecimalTrimmed(value, 1),
  }));

  if (readError != null) {
    return (
      <View style={styles.container}>
        <CardHeader title={t('stats.seasonComparison')} />
        <ErrorState
          variant="inline"
          error={readError}
          onRetry={retry}
          testID="season-comparison-failed"
        />
      </View>
    );
  }

  if (!hasData) {
    return (
      <View style={styles.container}>
        <CardHeader title={t('stats.seasonComparison')} />
        <EmptyState
          variant="chart"
          title={notDownloaded ? t('stats.rangeNotDownloaded') : t('stats.noActivityData')}
          description={notDownloaded ? undefined : t('stats.completeActivitiesYearComparison')}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header */}
      <CardHeader
        title={t('stats.seasonComparison')}
        accessory={
          <View style={styles.metricSelector}>
            {(['hours', 'distance', 'tss'] as const).map((m) => (
              <ToggleButton
                key={m}
                label={metricLabels[m].label}
                selected={metric === m}
                onPress={() => setMetric(m)}
              />
            ))}
          </View>
        }
      />

      {/* Summary / Tooltip */}
      <View style={styles.summarySlot}>
        <Card variant="tinted" padding="sm" highlighted={selectedMonth !== null}>
          <Stack row justify="around" align="center" style={styles.summary}>
            {selectedMonth !== null && selectedMonthData ? (
              <>
                <Text
                  testID="season-tooltip"
                  style={[styles.tooltipMonth, isDark && styles.textLight]}
                >
                  {selectedMonthData.toDate ? (
                    <>
                      {selectedMonthData.month}{' '}
                      <Text testID="season-tooltip-to-date" style={styles.tooltipToDate}>
                        {t('stats.toDate')}
                      </Text>
                    </>
                  ) : (
                    selectedMonthData.month
                  )}
                </Text>
                <Stack row gap="md">
                  <StatTile
                    testID="season-tooltip-previous"
                    size="sm"
                    figures="tabular"
                    keyColor={colorPrevious}
                    keyTestID="season-tooltip-dot-previous"
                    label={String(currentYear - 1)}
                    value={`${seasonNumberText((selectedMonthData.toDate ?? selectedMonthData).previous, metric)}${unit}`}
                  />
                  <StatTile
                    testID="season-tooltip-current"
                    size="sm"
                    figures="tabular"
                    keyColor={colorCurrent}
                    keyTestID="season-tooltip-dot-current"
                    label={String(currentYear)}
                    value={`${seasonNumberText((selectedMonthData.toDate ?? selectedMonthData).current, metric)}${unit}`}
                  />
                  {monthChange ? (
                    <ChangeChip text={monthChange.text} trend={monthChange.trend} isDark={isDark} />
                  ) : null}
                </Stack>
              </>
            ) : (
              <>
                <StatTile
                  testID="season-summary-previous"
                  size="sm"
                  figures="tabular"
                  keyColor={colorPrevious}
                  keyTestID="season-summary-dot-previous"
                  label={String(currentYear - 1)}
                  value={`${seasonNumberText(totals.previousTotal, metric)}${unit}`}
                />
                <StatTile
                  testID="season-summary-current"
                  size="sm"
                  figures="tabular"
                  keyColor={colorCurrent}
                  keyTestID="season-summary-dot-current"
                  label={String(currentYear)}
                  value={`${seasonNumberText(totals.currentTotal, metric)}${unit}`}
                />
                {totalChange ? (
                  <Stack row gap="xsPlus">
                    <ChangeChip text={totalChange.text} trend={totalChange.trend} isDark={isDark} />
                  </Stack>
                ) : null}
              </>
            )}
          </Stack>
        </Card>
      </View>

      {/* Chart - Skia Picture + gesture overlay */}
      <ChartSurface summary={reading.summary} table={reading.table} testID="season-chart-plot">
        <View style={[styles.plotRow, { height }]}>
          <YAxisLabels
            ticks={yTicks}
            domain={yScale.domain}
            padding={PLOT_PADDING}
            testID="season-chart-y-axis"
          />
          <GestureDetector gesture={panGesture}>
            <View
              style={styles.plot}
              onLayout={onChartLayout}
              testID="season-chart-surface"
              {...accessibilityProps}
            >
              {chartPicture ? (
                <Canvas style={{ width: '100%', height }}>
                  <Picture picture={chartPicture} />
                </Canvas>
              ) : null}
              {/* Month labels overlay */}
              <View style={styles.monthLabelsRow} pointerEvents="none">
                {monthLabels.map((m, idx) => (
                  <ChartLabel
                    key={idx}
                    testID={`season-month-label-${idx}`}
                    strong={m.isCurrentMonth || m.isSelected}
                    style={styles.monthLabel}
                  >
                    {m.letter}
                  </ChartLabel>
                ))}
              </View>
            </View>
          </GestureDetector>
        </View>
      </ChartSurface>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    container: {},
    textLight: {
      color: colors.textOnFill,
    },
    metricSelector: {
      flexDirection: 'row',
      gap: spacing.xs,
    },
    summarySlot: {
      marginBottom: spacing.md,
    },
    summary: {
      minHeight: 44,
    },
    tooltipMonth: {
      ...typography.bodyBold,
      color: colors.textPrimary,
      minWidth: 40,
    },
    tooltipToDate: {
      ...typography.body,
    },
    plotRow: {
      flexDirection: 'row',
    },
    plot: {
      flex: 1,
    },
    monthLabelsRow: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      justifyContent: 'space-around',
    },
    monthLabel: {
      textAlign: 'center',
      flex: 1,
    },
  });
