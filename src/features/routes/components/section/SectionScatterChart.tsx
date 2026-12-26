/**
 * The attempt scatter: one direction at a time on the engine's focus range, or
 * both on the grade-adjusted one, with its trend and spread band, the record's progression as a gold
 * staircase, and each attempt drawn with the marks `scatterMarks` gives it.
 * The reticle is this activity, a gold ring the record, a triangle at the edge
 * an attempt past the range, and a focus ring the selection.
 */

import { useMetricSystem } from '@/shared/app';
import React, { useMemo, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { Path, Skia } from '@shopify/react-native-skia';
import {
  ChartCanvas,
  ChartCrosshair,
  ChartDot,
  ChartSurface,
  EdgeTriangleMark,
  HollowDot,
  RETICLE_REACH,
  RecordRing,
  RecordStaircase,
  ReticleMark,
  SelectionRing,
  YAxisLabels,
  areaWashOpacity,
  bandSvgPath,
  chartStroke,
  durationTicks,
  fittedAxis,
  polylineSvgPath,
  seriesSummary,
  seriesTable,
  useChartColors,
  useChartGestures,
  useMeasuredWidth,
  type SummarySeries,
} from '@/shared/charts';
import { GestureDetector } from 'react-native-gesture-handler';
import {
  formatCalendarTick,
  formatDuration,
  formatShortDate,
  formatSportSpeedText,
  formatSportSpeedValue,
  sportSpeedUnitLabel,
  MPS_TO_KPH,
  MPS_TO_MPH,
} from '@/shared/format/format';
import { readsAsPace } from '@/shared/activity/activityUtils';
import { directionColour } from '@/features/routes/lib/directionColour';
import {
  scatterTimeTicks,
  splitAndPositionChartData,
  placeEngineTrend,
  nearestScatterPointIndex,
  resolveChartDirection,
  type ChartDirection,
  type ScatterChartPoint,
} from '@/features/routes/lib/scatterData';
import {
  TAP_REACH_PX,
  clampToRange,
  placeRecordStaircase,
  scatterMarkFor,
  scatterRange,
  scatterStanding,
  scatterStandingText,
  type ScatterMark,
} from '@/features/routes/lib/scatterMarks';
import { chartStyles, opacity, PERFORMANCE_PLOT_HEIGHT, typography } from '@/theme';
import type {
  FfiPaceText,
  FfiPaceTick,
  FfiRecordProgressions,
  FfiScatterFocus,
  FfiSectionTrendCurves,
} from 'veloqrs';
import type { ActivityType, PerformanceDataPoint } from '@/types';
import type { DirectionSummaryStats } from '@/features/routes/lib/performanceTypes';
import { showsDirectionRow } from '@/features/routes/lib/performancePanel';
import { StatsRow } from './StatsRow';

const X_STRIP = typography.caption.lineHeight;
/** The most calendar ticks on the time axis, and the width each label may take. */
const TIME_TICK_MAX = 4;
const TIME_TICK_WIDTH = 72;
/** Every mark round a point reaches as far as the reticle, so the plot is inset by it. */
const PLOT_PADDING = {
  left: RETICLE_REACH,
  right: RETICLE_REACH,
  top: RETICLE_REACH,
  bottom: RETICLE_REACH + X_STRIP,
} as const;
const X_DOMAIN: [number, number] = [0, 1];
const NO_SERIES = {} as Record<never, (p: ScatterChartPoint) => number>;
const NO_PROGRESSION: FfiRecordProgressions = { forward: [], reverse: [] };
const NO_FOCUS: FfiScatterFocus = {};
const NO_TICKS: FfiPaceTick[] = [];
const xOf = (p: { x: number }) => p.x;

export interface SectionScatterChartProps {
  chartData: (PerformanceDataPoint & { x: number })[];
  activityType: ActivityType;
  isDark: boolean;
  bestForwardIsRecord: boolean;
  bestReverseIsRecord: boolean;
  /**
   * Every activity's time stream is read, so the engine's best point is the
   * record. Until then the point draws no record mark. Absent means settled.
   */
  recordsSettled?: boolean | undefined;
  forwardStats: DirectionSummaryStats | null;
  reverseStats: DirectionSummaryStats | null;
  /** This activity, the one the screen was opened from, which carries the reticle. */
  highlightedActivityId?: string | undefined;
  /** When true, Y-axis shows time (inverted: shorter = higher) instead of speed */
  useTimeAxis?: boolean | undefined;
  /** The engine's trend curves for the counted attempts. */
  trendCurves: FfiSectionTrendCurves;
  /**
   * The engine's range per direction, with the attempts past it counted. A
   * read that carries none draws every attempt on the axis.
   */
  scatterFocus?: FfiScatterFocus | undefined;
  /** The engine's record progression per direction, drawn as the staircase. */
  recordProgression?: FfiRecordProgressions | undefined;
  /**
   * The direction shown, which the panel owns. Absent, the chart opens on this
   * activity's direction, else the one with attempts.
   */
  selectedDirection?: ChartDirection | undefined;
  /**
   * Draw both directions' attempts, each in its own colour, on one grade-adjusted scale: the
   * trend and range are read from the forward fields and the trend is drawn in a neutral ink.
   */
  bothDirections?: boolean | undefined;
  /** The point the panel's card describes, which carries the focus ring. */
  selectedPointId?: string | undefined;
  /** Called with the point a tap or a scrub lands on. */
  onSelectPoint?: ((point: ScatterChartPoint) => void) | undefined;
}

interface PlacedPoint {
  point: ScatterChartPoint;
  mark: ScatterMark;
  x: number;
  y: number;
}

export function SectionScatterChart({
  chartData,
  activityType,
  isDark,
  bestForwardIsRecord,
  bestReverseIsRecord,
  recordsSettled = true,
  forwardStats,
  reverseStats,
  highlightedActivityId,
  useTimeAxis,
  trendCurves,
  scatterFocus = NO_FOCUS,
  recordProgression = NO_PROGRESSION,
  selectedDirection: controlledDirection,
  bothDirections = false,
  selectedPointId,
  onSelectPoint,
}: SectionScatterChartProps) {
  const axis = useTimeAxis ? 'time' : 'speed';
  const chartColors = useChartColors();
  const { t } = useTranslation();

  const isMetric = useMetricSystem();
  const { width: plotWidth, onLayout: onPlotLayout } = useMeasuredWidth();

  const { forwardPoints, reversePoints, allPoints, drawn } = useMemo(
    () => splitAndPositionChartData(chartData),
    [chartData]
  );
  // The engine says on each best point whether its outing is recent: the row's record shines on that.
  const forwardBestIsRecent = forwardPoints.some((p) => p.isBest && p.isRecentBest);
  const reverseBestIsRecent = reversePoints.some((p) => p.isBest && p.isRecentBest);
  const originDirection =
    allPoints.find((point) => point.activityId === highlightedActivityId)?.direction === 'reverse'
      ? 'reverse'
      : 'forward';
  const selectedDirection =
    controlledDirection ??
    resolveChartDirection(null, originDirection, drawn.forward, drawn.reverse);
  const selectedColour = directionColour(selectedDirection, isDark);
  const trendColour = bothDirections ? chartColors.ink : selectedColour;
  const drawnPoints = useMemo(
    () =>
      bothDirections
        ? allPoints
        : allPoints.filter(
            (point) => (point.direction === 'reverse' ? 'reverse' : 'forward') === selectedDirection
          ),
    [allPoints, selectedDirection, bothDirections]
  );

  /** The value each point is drawn at, and the one a tap is resolved against. */
  const yOf = useCallback(
    (p: PerformanceDataPoint) => (useTimeAxis ? (p.sectionTime ?? NaN) : p.speed),
    [useTimeAxis]
  );

  const focus = scatterFocus[selectedDirection];
  // The engine writes the pace of every speed the plot prints: each point's own
  // and the axis marks'. A value that is neither prints no pace.
  const paceTicks = (isMetric ? focus?.paceTicksMetric : focus?.paceTicksImperial) ?? NO_TICKS;
  const paceTexts = useMemo(() => {
    const texts = new Map<number, FfiPaceText>();
    for (const point of allPoints) {
      if (point.speedPace) texts.set(point.speed, point.speedPace);
    }
    if (focus) {
      if (focus.lowPace) texts.set(focus.low, focus.lowPace);
      if (focus.midPace) texts.set((focus.low + focus.high) / 2, focus.midPace);
      if (focus.highPace) texts.set(focus.high, focus.highPace);
    }
    for (const tick of paceTicks) texts.set(tick.speed, tick.pace);
    return texts;
  }, [allPoints, focus, paceTicks]);
  const formatValue = useCallback(
    (value: number) =>
      useTimeAxis
        ? formatDuration(value)
        : formatSportSpeedText(value, activityType, isMetric, paceTexts.get(value) ?? {}),
    [useTimeAxis, activityType, isMetric, paceTexts]
  );
  // Ticks are bare values: the axis caption states the unit once.
  const formatTick = useCallback(
    (value: number) =>
      useTimeAxis
        ? formatDuration(value)
        : formatSportSpeedValue(value, activityType, isMetric, paceTexts.get(value) ?? {}),
    [useTimeAxis, activityType, isMetric, paceTexts]
  );
  const range = useMemo(
    () => scatterRange(focus, drawnPoints.map(yOf)) ?? ([0, 1] as [number, number]),
    [focus, drawnPoints, yOf]
  );
  // Faster is up: speed rises up the axis, time falls.
  const yDomain = useMemo<[number, number]>(
    () => (useTimeAxis ? [range[1], range[0]] : [range[0], range[1]]),
    [range, useTimeAxis]
  );
  // Round values inside the engine's range, so a label never prints a raw end of the data. A
  // pace sport takes the engine's round pace values, the only ones it has pace text for.
  const tickValues = useMemo(() => {
    const [low, high] = range;
    const fallback = [yDomain[1], (yDomain[0] + yDomain[1]) / 2, yDomain[0]];
    let round: number[] = [];
    if (useTimeAxis) {
      round = durationTicks([low, high], 4);
    } else if (readsAsPace(activityType)) {
      round = paceTicks.map((tick) => tick.speed);
    } else {
      round = fittedAxis([low, high], {
        baseline: 'free',
        unit: { kind: 'linear', factor: isMetric ? MPS_TO_KPH : MPS_TO_MPH },
      }).ticks.filter((tick) => tick >= low && tick <= high);
    }
    if (round.length < 2) return fallback;
    return round;
  }, [range, yDomain, useTimeAxis, activityType, isMetric, paceTicks]);
  const yTicks = useMemo(
    () =>
      tickValues.map((value, i) => ({
        value,
        label: formatTick(value),
        testID: `section-scatter-y-axis-${i}`,
      })),
    [tickValues, formatTick]
  );
  const gridValues = useMemo(() => yTicks.map((tick) => tick.value), [yTicks]);

  const selectedTrend = useMemo(
    () =>
      placeEngineTrend(
        selectedDirection === 'reverse'
          ? useTimeAxis
            ? trendCurves.reverseTime
            : trendCurves.reverseSpeed
          : useTimeAxis
            ? trendCurves.forwardTime
            : trendCurves.forwardSpeed,
        allPoints
      ),
    [trendCurves, allPoints, useTimeAxis, selectedDirection]
  );
  const staircase = useMemo(() => {
    const first = allPoints.at(0);
    const last = allPoints.at(-1);
    return placeRecordStaircase(
      recordsSettled ? recordProgression[selectedDirection] : [],
      first && last ? { first: first.date, last: last.date } : null,
      axis,
      range
    );
  }, [recordProgression, selectedDirection, allPoints, axis, range, recordsSettled]);

  const timeTicks = useMemo(() => scatterTimeTicks(allPoints, TIME_TICK_MAX), [allPoints]);

  const selectedPoint = drawnPoints.find((point) => point.id === selectedPointId);
  const markContext = useMemo(
    () => ({
      highlightedActivityId,
      selected: selectedPoint
        ? { id: selectedPoint.id, activityId: selectedPoint.activityId }
        : null,
      recordsSettled,
    }),
    [highlightedActivityId, selectedPoint, recordsSettled]
  );
  const marks = useMemo(
    () => drawnPoints.map((point) => scatterMarkFor(point, markContext)),
    [drawnPoints, markContext]
  );

  const highlighted = drawnPoints.find((p) => p.activityId === highlightedActivityId);
  const standingText = highlighted
    ? scatterStandingText(
        recordsSettled
          ? scatterStanding(highlighted, recordProgression[selectedDirection], axis)
          : null,
        axis,
        activityType,
        isMetric,
        t
      )
    : null;

  const spoken = useMemo(() => {
    const title = t('sections.performanceOverTime');
    const series: SummarySeries = {
      name: title,
      points: drawnPoints
        .filter((p) => p.isExcluded !== true)
        .map((p) => ({ label: formatShortDate(p.date), key: p.id, value: yOf(p) })),
      format: formatValue,
      lowerIsBetter: !!useTimeAxis,
    };
    return {
      summary: seriesSummary(series, t),
      table: seriesTable(title, t('charts.column.date'), [series]),
    };
  }, [drawnPoints, yOf, formatValue, useTimeAxis, t]);

  const handlePointPress = useCallback(
    (point: ScatterChartPoint) => onSelectPoint?.(point),
    [onSelectPoint]
  );

  const contentWidth = plotWidth - PLOT_PADDING.left - PLOT_PADDING.right;
  const contentHeight = PERFORMANCE_PLOT_HEIGHT - PLOT_PADDING.top - PLOT_PADDING.bottom;

  // A point past the range is drawn at the edge, so a tap reaches it there.
  const tapPoints = useMemo(
    () => drawnPoints.map((p) => ({ x: p.x, y: clampToRange(yOf(p), range) })),
    [drawnPoints, yOf, range]
  );

  const resolveTapIndex = useCallback(
    (x: number, y: number) =>
      nearestScatterPointIndex(
        tapPoints,
        {
          x: (x - PLOT_PADDING.left) / contentWidth,
          y: (y - PLOT_PADDING.top) / contentHeight,
        },
        yDomain,
        { width: contentWidth, height: contentHeight, radius: TAP_REACH_PX }
      ),
    [tapPoints, contentWidth, contentHeight, yDomain]
  );

  const describePoint = useCallback(
    (point: ScatterChartPoint) => `${formatShortDate(point.date)}, ${formatValue(yOf(point))}`,
    [formatValue, yOf]
  );

  const { gesture, crosshairStyle, syncBounds, syncXCoords, accessibilityProps } =
    useChartGestures<ScatterChartPoint>({
      data: drawnPoints,
      accessibilityLabel: t('sections.performanceOverTime'),
      crosshairMode: 'finger',
      onSelect: handlePointPress,
      resolveTapIndex,
      describePoint,
    });

  // Trend and band paths are pixels, so they only move when the box or the
  // domain does, never on a scrub tick.
  const trendPaths = useMemo(() => {
    if (plotWidth <= 0 || !selectedTrend || selectedTrend.length < 2) {
      return { line: null, band: null };
    }
    const xFor = (value: number) => PLOT_PADDING.left + value * contentWidth;
    const yFor = (value: number) => {
      const along = (value - yDomain[0]) / (yDomain[1] - yDomain[0] || 1);
      return PLOT_PADDING.top + (1 - along) * contentHeight;
    };
    const held = (value: number) => yFor(clampToRange(value, range));
    return {
      line: Skia.Path.MakeFromSVGString(
        polylineSvgPath(selectedTrend.map((p) => ({ x: xFor(p.x), y: held(p.y) })))
      ),
      band: Skia.Path.MakeFromSVGString(
        bandSvgPath(
          selectedTrend.map((p) => ({ x: xFor(p.x), y: held(p.upper) })),
          selectedTrend.map((p) => ({ x: xFor(p.x), y: held(p.lower) }))
        )
      ),
    };
  }, [selectedTrend, plotWidth, contentWidth, contentHeight, yDomain, range]);

  if (chartData.length < 1) return null;

  const labelStyle = [chartStyles.chartLabel, isDark && chartStyles.chartLabelDark];

  return (
    <View style={styles.container}>
      <Text
        testID="section-scatter-y-title"
        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
        style={labelStyle}
      >
        {useTimeAxis
          ? t(bothDirections ? 'sections.gradeAdjustedTime' : 'sections.fasterAtTopTitle')
          : `${t(bothDirections ? 'sections.gradeAdjustedPace' : 'sections.fasterAtTopTitle')} · ${sportSpeedUnitLabel(activityType, isMetric)}`}
      </Text>
      <ChartSurface
        testID="section-scatter-chart"
        summary={spoken.summary}
        table={spoken.table}
        style={styles.plot}
      >
        <View style={styles.row}>
          <YAxisLabels
            ticks={yTicks}
            domain={yDomain}
            padding={PLOT_PADDING}
            testID="section-scatter-y-axis"
          />
          <GestureDetector gesture={gesture}>
            <View style={chartStyles.chartWrapper} onLayout={onPlotLayout} {...accessibilityProps}>
              <ChartCanvas
                data={drawnPoints}
                x={xOf}
                series={NO_SERIES}
                xDomain={X_DOMAIN}
                yDomain={yDomain}
                padding={PLOT_PADDING}
                gridValues={gridValues}
                solidGrid
              >
                {({ bounds, xFor, yFor }) => {
                  syncBounds(bounds);
                  syncXCoords(drawnPoints, (p) => xFor(p.x));
                  const placed: PlacedPoint[] = [];
                  drawnPoints.forEach((point, i) => {
                    const value = yOf(point);
                    const mark = marks[i];
                    if (!mark || !Number.isFinite(value)) return;
                    placed.push({
                      point,
                      mark,
                      x: xFor(point.x),
                      y: yFor(clampToRange(value, range)),
                    });
                  });
                  const carried = staircase.carriedIn;
                  return (
                    <>
                      {trendPaths.band ? (
                        <Path
                          path={trendPaths.band}
                          color={trendColour}
                          style="fill"
                          opacity={areaWashOpacity(isDark)}
                        />
                      ) : null}
                      {trendPaths.line ? (
                        <Path
                          path={trendPaths.line}
                          color={trendColour}
                          style="stroke"
                          strokeWidth={chartStroke.series}
                          strokeJoin="round"
                          strokeCap="round"
                        />
                      ) : null}
                      {staircase.steps.length > 0 || carried != null ? (
                        <RecordStaircase
                          steps={staircase.steps.map((s) => ({ x: xFor(s.x), y: yFor(s.value) }))}
                          carriedIn={
                            carried != null ? { x: bounds.left, y: yFor(carried) } : undefined
                          }
                          rightEdge={bounds.right}
                        />
                      ) : null}
                      {placed.map(({ point, mark, x, y }) => (
                        <PointMark
                          key={`${point.activityId}-${point.id}`}
                          mark={mark}
                          x={x}
                          y={y}
                          colour={
                            bothDirections
                              ? directionColour(
                                  point.direction === 'reverse' ? 'reverse' : 'forward',
                                  isDark
                                )
                              : selectedColour
                          }
                          mutedColour={chartColors.muted}
                        />
                      ))}
                      {/* The record, this activity and the selection sit above every dot. */}
                      {placed.map(({ point, mark, x, y }) => (
                        <React.Fragment key={`marks-${point.activityId}-${point.id}`}>
                          {mark.record ? <RecordRing x={x} y={y} /> : null}
                          {mark.thisActivity ? <ReticleMark x={x} y={y} /> : null}
                          {mark.selected ? <SelectionRing x={x} y={y} /> : null}
                        </React.Fragment>
                      ))}
                    </>
                  );
                }}
              </ChartCanvas>

              <ChartCrosshair style={crosshairStyle} />

              {standingText && highlighted && plotWidth > 0 ? (
                <StandingLabel
                  text={standingText}
                  x={PLOT_PADDING.left + highlighted.x * contentWidth}
                  y={
                    PLOT_PADDING.top +
                    (1 -
                      (clampToRange(yOf(highlighted), range) - yDomain[0]) /
                        (yDomain[1] - yDomain[0] || 1)) *
                      contentHeight
                  }
                  plotWidth={plotWidth}
                  isDark={isDark}
                />
              ) : null}

              {timeTicks.length > 0 ? (
                <View style={styles.timeAxis} pointerEvents="none">
                  {timeTicks.map((tick) => (
                    <View
                      key={tick.value}
                      style={[
                        styles.timeTick,
                        { left: PLOT_PADDING.left + tick.x * contentWidth - TIME_TICK_WIDTH / 2 },
                      ]}
                    >
                      <Text maxFontSizeMultiplier={DENSE_TEXT_SCALE} style={labelStyle}>
                        {formatCalendarTick(new Date(tick.value), tick.unit, tick.showYear)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          </GestureDetector>
        </View>
      </ChartSurface>

      {!bothDirections &&
        showsDirectionRow(forwardStats?.count ?? 0, reverseStats?.count ?? 0) &&
        selectedDirection === 'forward' &&
        forwardPoints.length > 0 && (
          <StatsRow
            direction="forward"
            bestIsRecord={bestForwardIsRecord}
            bestIsRecentRecord={forwardBestIsRecent}
            pointCount={forwardPoints.length}
            isDark={isDark}
          />
        )}
      {showsDirectionRow(forwardStats?.count ?? 0, reverseStats?.count ?? 0) &&
        selectedDirection === 'reverse' &&
        reversePoints.length > 0 && (
          <StatsRow
            direction="reverse"
            bestIsRecord={bestReverseIsRecord}
            bestIsRecentRecord={reverseBestIsRecent}
            pointCount={reversePoints.length}
            isDark={isDark}
          />
        )}
    </View>
  );
}

/** The dot, dimmed dot, hollow ring (outside the band, or an estimated time) or edge triangle one point is drawn as. */
function PointMark({
  mark,
  x,
  y,
  colour,
  mutedColour,
}: {
  mark: ScatterMark;
  x: number;
  y: number;
  colour: string;
  mutedColour: string;
}) {
  switch (mark.kind) {
    case 'excluded':
      return <ChartDot x={x} y={y} color={mutedColour} opacity={opacity.dim} />;
    case 'outsideBand':
    case 'estimated':
      return <HollowDot x={x} y={y} color={colour} />;
    case 'offScaleTop':
      return <EdgeTriangleMark x={x} y={y} color={colour} pointing="up" />;
    case 'offScaleBottom':
      return <EdgeTriangleMark x={x} y={y} color={colour} pointing="down" />;
    default:
      return <ChartDot x={x} y={y} color={colour} />;
  }
}

/** This activity's standing, beside its reticle, on whichever side has room. */
function StandingLabel({
  text,
  x,
  y,
  plotWidth,
  isDark,
}: {
  text: string;
  x: number;
  y: number;
  plotWidth: number;
  isDark: boolean;
}) {
  const leftHalf = x < plotWidth / 2;
  const top = y - RETICLE_REACH - typography.caption.lineHeight;
  return (
    <Text
      testID="section-scatter-standing"
      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
      pointerEvents="none"
      style={[
        chartStyles.chartLabel,
        isDark && chartStyles.chartLabelDark,
        styles.standing,
        { top: Math.max(0, top) },
        leftHalf ? { left: x + RETICLE_REACH } : { right: plotWidth - x + RETICLE_REACH },
      ]}
    >
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  plot: {
    height: PERFORMANCE_PLOT_HEIGHT,
  },
  row: {
    flex: 1,
    flexDirection: 'row',
  },
  timeAxis: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: X_STRIP,
  },
  timeTick: {
    position: 'absolute',
    width: TIME_TICK_WIDTH,
    alignItems: 'center',
  },
  standing: {
    position: 'absolute',
  },
});
