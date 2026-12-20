import React, { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { useTheme } from '@/shared/app';
import { Text } from 'react-native-paper';
import { Stack } from '@/shared/ui/Stack';
import { Txt } from '@/shared/ui/Txt';
import { RangeCoverage } from 'veloqrs';

import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { useTranslation } from 'react-i18next';
import { chartHeight, typography, spacing, chartStyles, themedStyles, type Palette } from '@/theme';
import { formatMonth, formatPower, formatShortDate } from '@/shared/format/format';
import { spokenVerdict } from '@/shared/format/spoken';
import { glyphMove, verdictRung, type TrendGlyph } from '@/shared/format/trend';
import {
  ChartCanvas,
  ChartCrosshair,
  ChartDot,
  ChartSurface,
  CurveLine,
  ScrubDot,
  chartBoundsFor,
  niceScale,
  seriesSummary,
  seriesTable,
  useChartColors,
  useChartGestures,
  withPeriod,
  yForValue,
  YAxisLabels,
  type SummarySeries,
} from '@/shared/charts';
import { EmptyState } from '@/shared/ui/EmptyState';
import { Badge, verdictTone } from '@/shared/ui/Badge';
import { useLinkedDateSelection } from '@/shared/charts/useLinkedDateSelection';
import type { FtpSeriesPoint } from '@/features/fitness';

interface FTPTrendChartProps {
  /** The engine's daily eFTP series, oldest first */
  data?: FtpSeriesPoint[] | undefined;
  /** The engine's step in watts over the window the caption names, with its sign */
  change?: number | undefined;
  /** The engine's judgement of the step, which the arrow and the badge tone read */
  glyph?: TrendGlyph | undefined;
  /** The window in days the engine measured the step over, which the caption names */
  lookbackDays?: number | undefined;
  /** Chart height */
  height?: number | undefined;
  /**
   * Whether the wellness the series is read from was downloaded for the days
   * the chart draws. `NotFetched` turns the empty state into "not downloaded".
   * Absent, the chart claims nothing either way.
   */
  coverage?: RangeCoverage | undefined;
  /** The day a sibling chart pinned. A day with no point here leaves the chart at rest. */
  selectedDate?: string | null | undefined;
  /** Reports the day a scrub selects, and null when the scrub lets go. */
  onDateSelect?: ((date: string | null) => void) | undefined;
  /** Reports a scrub starting and ending. */
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

interface FtpPoint {
  x: number;
  y: number;
  date: string;
}

// Half a label line above the top tick, and a label line under the plot for the dates.
const CHART_PADDING = {
  left: 0,
  right: 0,
  top: typography.caption.lineHeight / 2,
  bottom: typography.caption.lineHeight,
} as const;
/** The end label's line, which sits above the end dot, or under it when the dot is near the top. */
const END_LABEL_LINE = typography.caption.lineHeight;
/** Steps the watts axis is cut into, so the gutter carries three or four round values. */
const Y_INTERVALS = 2;
const SERIES = { y: (d: FtpPoint) => d.y };
const xOf = (d: FtpPoint) => d.x;

export function FTPTrendChart({
  data,
  change: ftpChange = 0,
  glyph = '→',
  lookbackDays,
  height = chartHeight.detail,
  coverage,
  selectedDate,
  onDateSelect,
  onInteractionChange,
}: FTPTrendChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const chartColors = useChartColors();

  // All hooks must be called before any conditional returns
  const chartData = useMemo<FtpPoint[]>(() => {
    if (!data || data.length === 0) return [];
    return data.map((d, idx) => ({
      x: idx,
      y: d.eftp,
      date: d.date,
    }));
  }, [data]);

  const { minFTP, maxFTP, latestFTP } = useMemo(() => {
    if (chartData.length === 0) {
      return {
        minFTP: 200,
        maxFTP: 300,
        latestFTP: 0,
      };
    }

    const values = chartData.map((d) => d.y);

    return {
      minFTP: Math.min(...values) - 10,
      maxFTP: Math.max(...values) + 10,
      latestFTP: values.at(-1) ?? 0,
    };
  }, [chartData]);

  const { verdict, direction } = glyphMove('ftp', glyph);
  const rung = verdictRung(verdict);
  const arrow = direction === 'up' ? '▲ ' : direction === 'down' ? '▼ ' : '';
  // The triangle is read as "black up-pointing triangle", so the badge is
  // named with the judgement it draws instead.
  const changeText = formatPower(Math.abs(ftpChange));
  const changeLabel = `${spokenVerdict(verdict, direction)}, ${changeText}`;
  const yScale = useMemo(() => niceScale([minFTP, maxFTP], Y_INTERVALS), [minFTP, maxFTP]);
  const yDomain = yScale.domain;
  const yTicks = useMemo(() => {
    const top = yScale.ticks.length - 1;
    // The unit is printed once, on the top label.
    return yScale.ticks.map((value, i) => ({
      value,
      label: i === top ? formatPower(value) : String(value),
    }));
  }, [yScale]);
  const reading = useMemo(() => {
    const watts = t('units.watts');
    const series: SummarySeries = {
      name: t('stats.estimatedFtp'),
      unit: watts,
      points: chartData.map((d) => ({ label: formatShortDate(d.date), key: d.date, value: d.y })),
      format: formatPower,
    };
    return {
      summary: seriesSummary(series, t),
      table: withPeriod(
        seriesTable(series.name, t('charts.column.date'), [series]),
        lookbackDays ? t('stats.fromDaysAgo', { count: lookbackDays }) : undefined
      ),
    };
  }, [chartData, lookbackDays, t]);

  const describePoint = useCallback(
    (d: FtpPoint) => `${formatShortDate(d.date)}, ${formatPower(d.y)}`,
    []
  );
  // The point this chart shows: the one a scrub selects here, or the day pinned elsewhere.
  const [selectedPoint, setSelectedPoint] = useState<FtpPoint | null>(null);
  const { externalSelectedIdx, handleSelect, handleInteractionChange } =
    useLinkedDateSelection<FtpPoint>({
      data: chartData,
      selectedDate,
      onDateSelect,
      onInteractionChange,
      onPointChange: setSelectedPoint,
    });
  const { gesture, crosshairStyle, syncBounds, syncXCoords, accessibilityProps, scrubIndex } =
    useChartGestures<FtpPoint>({
      data: chartData,
      accessibilityLabel: t('stats.estimatedFtp'),
      describePoint,
      onSelect: handleSelect,
      onInteractionChange: handleInteractionChange,
      externalSelectedIdx,
    });
  const shown = selectedPoint ?? chartData[chartData.length - 1];

  // The plot's box, measured, places the end label on the latest value.
  const [plot, setPlot] = useState<{ width: number; height: number } | null>(null);
  const onPlotLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setPlot((prev) =>
      prev && prev.width === width && prev.height === height ? prev : { width, height }
    );
  }, []);
  const endLabelTop = useMemo(() => {
    if (!plot || plot.width <= 0 || plot.height <= 0) return null;
    const bounds = chartBoundsFor(plot.width, plot.height, CHART_PADDING);
    const y = yForValue(latestFTP, yDomain, bounds);
    const above = y - END_LABEL_LINE - spacing.xs;
    return above >= bounds.top ? above : y + spacing.xs;
  }, [plot, latestFTP, yDomain]);

  // Show empty state if no data
  if (!data || data.length === 0) {
    const notDownloaded = coverage === RangeCoverage.NotFetched;
    return (
      <View style={styles.container}>
        {notDownloaded ? (
          <EmptyState
            variant="chart"
            testID="ftp-trend-not-downloaded"
            title={t('stats.rangeNotDownloaded')}
          />
        ) : (
          <EmptyState
            variant="chart"
            title={t('stats.noFtpData')}
            description={t('stats.completePowerActivities')}
          />
        )}
      </View>
    );
  }

  return (
    <View style={[styles.container, { height }]}>
      {/* Header with current FTP */}
      <View style={styles.header}>
        <View>
          <Txt role="caption" tone="secondary">
            {selectedPoint
              ? `${t('stats.estimatedFtp')} · ${formatShortDate(selectedPoint.date)}`
              : t('stats.estimatedFtp')}
          </Txt>
          <Stack row gap="sm">
            <Txt role="headlineNumber" testID="ftp-trend-value">
              {shown ? formatPower(shown.y) : null}
            </Txt>
            <Badge
              tone={verdictTone(rung)}
              text={`${arrow}${changeText}`}
              label={changeLabel}
              isDark={isDark}
            />
          </Stack>
          {lookbackDays ? (
            <Text style={styles.changeSubtext}>
              {t('stats.fromDaysAgo', { count: lookbackDays })}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Chart */}
      <ChartSurface summary={reading.summary} table={reading.table}>
        <View style={styles.plotRow}>
          <YAxisLabels
            ticks={yTicks}
            domain={yDomain}
            padding={CHART_PADDING}
            testID="ftp-trend-y-axis"
          />
          <GestureDetector gesture={gesture}>
            <View
              testID="ftp-trend-surface"
              style={chartStyles.chartWrapper}
              onLayout={onPlotLayout}
              {...accessibilityProps}
            >
              <ChartCanvas
                data={chartData}
                x={xOf}
                series={SERIES}
                yDomain={yDomain}
                padding={CHART_PADDING}
                gridValues={yScale.ticks}
              >
                {({ points, bounds }) => {
                  syncBounds(bounds);
                  syncXCoords(points.y, (p) => p.x);
                  const last = points.y[points.y.length - 1];
                  return (
                    <>
                      <CurveLine points={points.y} color={chartColors.ftp} />
                      {last ? <ChartDot x={last.x} y={last.y} color={chartColors.ftp} /> : null}
                      <ScrubDot at={points.y[scrubIndex]} color={chartColors.ftp} />
                    </>
                  );
                }}
              </ChartCanvas>

              <ChartCrosshair style={crosshairStyle} />

              {/* The latest value, labelled at the end of the line */}
              {endLabelTop != null ? (
                <Text
                  testID="ftp-trend-end-label"
                  maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                  style={[
                    chartStyles.chartLabelStrong,
                    isDark && chartStyles.chartLabelStrongDark,
                    styles.endLabel,
                    { top: endLabelTop },
                  ]}
                  pointerEvents="none"
                >
                  {formatPower(latestFTP)}
                </Text>
              ) : null}

              {/* X-axis labels */}
              <View style={styles.xAxisOverlay} pointerEvents="none">
                {chartData.length > 0 && (
                  <>
                    <Text
                      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                      style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark]}
                    >
                      {formatMonth(chartData[0].date)}
                    </Text>
                    <Text
                      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                      style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark]}
                    >
                      {formatMonth(chartData[chartData.length - 1].date)}
                    </Text>
                  </>
                )}
              </View>
            </View>
          </GestureDetector>
        </View>
      </ChartSurface>
    </View>
  );
}

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    container: {},
    header: {
      marginBottom: spacing.sm,
    },
    changeSubtext: {
      ...typography.caption,
      color: palette.textSecondary,
      marginTop: spacing.xxs,
    },
    plotRow: {
      flex: 1,
      flexDirection: 'row',
    },
    endLabel: {
      position: 'absolute',
      right: 0,
    },
    xAxisOverlay: {
      position: 'absolute',
      bottom: 0,
      left: spacing.xs,
      right: spacing.xs,
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
  });
