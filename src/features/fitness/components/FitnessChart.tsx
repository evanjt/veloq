import React, { useMemo, useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '@/shared/app';
import { RangeCoverage } from 'veloqrs';

import { useLargeText } from '@/shared/ui/useLargeText';
import { useTranslation } from 'react-i18next';
import { GestureDetector } from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import {
  colors,
  typography,
  spacing,
  chartHeight,
  chartStyles,
  slopToMinTapTarget,
  themedStyles,
  type Palette,
} from '@/theme';
import { calendarDays, carriedLoads } from '@/features/wellness';
import { formatShortDate } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';
import { ComponentErrorBoundary, EmptyState, StatTile, Txt } from '@/shared/ui';
import { useLibraryOrigin, type LibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import {
  ChartCanvas,
  ChartCrosshair,
  ChartDot,
  ChartKey,
  chartStroke,
  CurveArea,
  ChartSurface,
  type ChartReadingSource,
  CurveLine,
  lanesSummary,
  fittedAxis,
  plotBoxHeight,
  ScrubDot,
  seriesTable,
  TRIANGLE_SIZE,
  TriangleMark,
  useChartColors,
  useChartGestures,
  withPeriod,
  YAxisLabels,
  type SummarySeries,
} from '@/shared/charts';
import type { WellnessData } from '@/types';
import { useLinkedDateSelection } from '@/shared/charts/useLinkedDateSelection';
import { displayedDay, headerDay } from '../lib/pinnedDay';
import { formZoneColor, formZoneLabel, type FormZone } from '../lib';
import { eftpChangesOn, formatEftpChange, type EftpChange } from '../lib/eftpChanges';
import { ABSENT } from '@/shared/format/absent';
import { formatDecimal, formatSigned } from '@/shared/format';

interface FitnessChartProps {
  data: WellnessData[];
  /** Days the accepted eFTP moved, drawn as a mark on the plot. */
  markers?: EftpChange[];
  /** The plot's height alone, the readout above it sits outside it. */
  plotHeight?: number;
  selectedDate?: string | null;
  /** Shared value for instant crosshair sync between charts */
  sharedSelectedIdx?: SharedValue<number>;
  onDateSelect?: (date: string | null) => void;
  onInteractionChange?: (isInteracting: boolean) => void;
  /**
   * Whether wellness was downloaded for the range drawn. `NotFetched` turns the
   * empty state into "not downloaded". Absent, the chart claims nothing.
   */
  coverage?: RangeCoverage | undefined;
  /** The data is the previous range's, kept on screen while the new range is read. */
  held?: boolean;
  /** The period the plot covers, named in the Show data sheet above the table. */
  periodLabel?: string | undefined;
  /** The figures switch is off and withholds the only fitness, fatigue and form the library holds. */
  figuresWithheld?: boolean;
}

interface ChartDataPoint {
  x: number;
  date: string;
  fitness: number;
  fatigue: number;
  /** The day's fitness and fatigue as the engine prints them, null on a day missing the load. */
  fitnessText: string | null;
  fatigueText: string | null;
  /** The zone the engine judged the day's form to be in, null on a day it states none. */
  formZone: FormZone | null;
  /** The day's form as the engine prints it, null on a day it states none. */
  formText: string | null;
  /** Fitness points a week as the wellness row logs it, null when it logs none. */
  rampRate: number | null;
  /** True when the day's figures hold Veloq's own work, drawn as a dot on the fitness line. */
  holdsVeloq: boolean;
}

// The bottom tick label centres on the floor; the card's date axis runs under its last lane.
const CHART_PADDING = {
  top: 8,
  bottom: typography.caption.lineHeight / 2,
} as const;
const SERIES = {
  fitness: (d: ChartDataPoint) => d.fitness,
  fatigue: (d: ChartDataPoint) => d.fatigue,
};
const xOf = (d: ChartDataPoint) => d.x;

/** An eFTP mark's centre below the plot's top edge, its ring clear of the edge. */
const MARKER_INSET = TRIANGLE_SIZE / 2 + chartStroke.ring;
/** Steps the load axis is cut into, so the gutter carries three or four round values. */
const Y_INTERVALS = 3;

/** The chart indices of the days that carry a marker, in chart order. */
function markerIndicesOf(chartData: { date: string }[], markers: EftpChange[]): number[] {
  if (markers.length === 0) return [];
  const dates = new Set(markers.map((m) => m.date));
  const indices: number[] = [];
  chartData.forEach((d, idx) => {
    if (dates.has(d.date)) indices.push(idx);
  });
  return indices;
}

/** What the empty chart blames: the switch when it withholds the figures, else intervals.icu when the library holds that account, else Veloq's own load. */
function noDataCauseKey(origin: LibraryOrigin, figuresWithheld: boolean) {
  if (figuresWithheld) return 'fitness.noDataCauseFiguresOff';
  if (origin.intervals) return 'fitness.noDataCause';
  return 'fitness.noDataCauseOwnLoad';
}

export const FitnessChart = React.memo(function FitnessChart({
  data,
  markers = [],
  plotHeight = chartHeight.trend,
  selectedDate,
  sharedSelectedIdx,
  onDateSelect,
  onInteractionChange,
  coverage,
  held = false,
  periodLabel,
  figuresWithheld = false,
}: FitnessChartProps) {
  const { t } = useTranslation();
  const origin = useLibraryOrigin();
  const { isDark } = useTheme();
  const styles = themedStyles(makeStyles, isDark);
  const largeText = useLargeText();
  const chartColors = useChartColors();
  const plotBox = plotBoxHeight(plotHeight, CHART_PADDING);
  const [tooltipData, setTooltipData] = useState<ChartDataPoint | null>(null);
  const [visibleLines, setVisibleLines] = useState({
    fitness: true,
    fatigue: true,
  });
  const toggleLine = useCallback((line: 'fitness' | 'fatigue') => {
    setVisibleLines((prev) => ({ ...prev, [line]: !prev[line] }));
  }, []);

  // Process data for the chart
  const { chartData, yScale } = useMemo(() => {
    if (!data || data.length === 0) {
      return {
        chartData: [],
        yScale: fittedAxis([], { baseline: 'zero', intervals: Y_INTERVALS }),
      };
    }

    const points: ChartDataPoint[] = [];

    // Sort by date
    const sorted = calendarDays(data);
    const loads = carriedLoads(sorted);

    const lines: number[] = [];

    sorted.forEach((day, idx) => {
      const { ctl: fitness, atl: fatigue } = loads[idx] ?? { ctl: 0, atl: 0 };
      lines.push(fitness, fatigue);

      points.push({
        x: idx,
        date: day.id,
        fitness,
        fatigue,
        fitnessText: day.fitnessText ?? null,
        fatigueText: day.fatigueText ?? null,
        formZone: day.formZone ?? null,
        formText: day.formText ?? null,
        rampRate: day.rampRate ?? null,
        holdsVeloq: day.source?.includes('veloq') ?? false,
      });
    });

    return {
      chartData: points,
      yScale: fittedAxis(lines, { baseline: 'zero', intervals: Y_INTERVALS }),
    };
  }, [data]);

  // The first day whose figures hold Veloq's own work, named in the legend.
  const veloqFrom = useMemo(
    () => calendarDays(data).find((day) => day.source?.includes('veloq'))?.id ?? null,
    [data]
  );

  // What a screen reader hears and the Show data sheet lists: the lines drawn, day by day.
  const reading = useMemo<ChartReadingSource>(() => {
    const build = () => {
      const title = t('fitnessScreen.fitnessAndFatigue');
      const lane = (key: 'fitness' | 'fatigue', name: string): SummarySeries => {
        const textKey = key === 'fitness' ? 'fitnessText' : 'fatigueText';
        const textOf = new Map(chartData.map((d) => [d[key], d[textKey]]));
        return {
          name,
          points: chartData.map((d) => ({
            label: formatShortDate(d.date),
            key: d.date,
            value: d[key],
          })),
          // A day prints the engine's text; a mean or a range over days has none of its own.
          format: (v) => textOf.get(v) ?? formatDecimal(v, 0),
        };
      };
      const lanes = [
        ...(visibleLines.fitness ? [lane('fitness', t('metrics.fitness'))] : []),
        ...(visibleLines.fatigue ? [lane('fatigue', t('metrics.fatigue'))] : []),
      ];
      return {
        summary: lanesSummary(title, lanes, t),
        table: withPeriod(seriesTable(title, t('charts.column.date'), lanes), periodLabel),
      };
    };
    const shown = (['fitness', 'fatigue'] as const).filter((key) => visibleLines[key]);
    const hasRows = chartData.some((d) => shown.some((key) => Number.isFinite(d[key])));
    return { hasRows, read: build };
  }, [chartData, visibleLines, periodLabel, t]);

  const { externalSelectedIdx, handleSelect, handleInteractionChange } =
    useLinkedDateSelection<ChartDataPoint>({
      data: chartData,
      selectedDate,
      onDateSelect,
      onInteractionChange,
      onPointChange: setTooltipData,
    });

  const describePoint = useCallback(
    (point: ChartDataPoint) => {
      const form = point.formText;
      return [
        formatShortDate(point.date),
        `${t('metrics.fitness')} ${point.fitnessText ?? ABSENT}`,
        `${t('metrics.fatigue')} ${point.fatigueText ?? ABSENT}`,
        form === null
          ? t('systemSurfaces.spoken.noReading', { label: t('metrics.form') })
          : `${t('metrics.form')} ${form}`,
      ].join(', ');
    },
    [t]
  );

  const { gesture, isActive, crosshairStyle, syncBounds, syncXCoords, accessibilityProps } =
    useChartGestures<ChartDataPoint>({
      data: chartData,
      accessibilityLabel: t('fitnessScreen.fitnessAndFatigue'),
      onSelect: handleSelect,
      onInteractionChange: handleInteractionChange,
      sharedSelectedIdx,
      externalSelectedIdx,
      describePoint,
    });

  const newest = chartData[chartData.length - 1];
  if (!newest) {
    return (
      <View style={[styles.placeholder, { height: plotBox }]}>
        {coverage === RangeCoverage.NotFetched ? (
          <EmptyState
            variant="inline"
            testID="fitness-chart-not-downloaded"
            title={t('stats.rangeNotDownloaded')}
          />
        ) : (
          <EmptyState
            variant="inline"
            title={t('fitness.noData')}
            description={t(noDataCauseKey(origin, figuresWithheld))}
          />
        )}
      </View>
    );
  }

  // Get current (latest) values
  const header = headerDay({
    selectedDate,
    isActive,
    selectedRowDate: tooltipData?.date,
    newestDate: newest.date,
    today: formatLocalDate(new Date()),
  });
  const displayData = displayedDay({
    selectedDate,
    isActive,
    selected: tooltipData,
    newest,
  });
  const formZone = displayData?.formZone ?? null;
  const formText = displayData?.formText ?? ABSENT;
  const fitnessText = displayData?.fitnessText ?? ABSENT;
  const fatigueText = displayData?.fatigueText ?? ABSENT;
  const rampRate = displayData?.rampRate ?? null;
  const yDomain: [number, number] = [yScale.low, yScale.high];
  const yTicks = yScale.ticks.map((value) => ({ value, label: String(value) }));
  const markerChanges = tooltipData ? eftpChangesOn(markers, tooltipData.date) : [];
  const markerIndices = markerIndicesOf(chartData, markers);
  // The day the scrub, a step or the sibling chart pinned, which each line marks with a dot.
  const scrubIndex = tooltipData ? chartData.indexOf(tooltipData) : -1;

  return (
    <ComponentErrorBoundary part="chart" height={plotBox} debugName="Fitness Chart">
      <View style={styles.container}>
        {/* The readout's first row holds the day and the three values, its second the form zone and the ramp. */}
        <View style={styles.readout}>
          <View
            testID="fitness-readout-values"
            style={[styles.valuesLine, largeText && styles.valuesLineStacked]}
          >
            <Txt
              role="bodySmallBold"
              testID="fitness-chart-day"
              style={isDark ? styles.textLight : undefined}
            >
              {header.isToday ? t('time.today') : formatShortDate(header.date)}
            </Txt>
            <View style={styles.values}>
              <StatTile
                layout="inline"
                size="sm"
                figures="tabular"
                chartText
                label={t('metrics.fitness')}
                value={fitnessText}
                keyColor={chartColors.fitness}
                keyTestID="fitness-ctl-key"
                testID="fitness-ctl"
                accessibilityLabel={t('fitness.fitnessCTL')}
                pressRole="switch"
                checked={visibleLines.fitness}
                onPress={() => toggleLine('fitness')}
                hitSlop={READOUT_SLOP}
                minHeight={READOUT_ITEM_HEIGHT}
              />
              <StatTile
                layout="inline"
                size="sm"
                figures="tabular"
                chartText
                label={t('metrics.fatigue')}
                value={fatigueText}
                keyColor={chartColors.fatigue}
                keyTestID="fitness-atl-key"
                testID="fitness-atl"
                accessibilityLabel={t('fitness.fatigueATL')}
                pressRole="switch"
                checked={visibleLines.fatigue}
                onPress={() => toggleLine('fatigue')}
                hitSlop={READOUT_SLOP}
                minHeight={READOUT_ITEM_HEIGHT}
              />
              <StatTile
                layout="inline"
                size="sm"
                figures="tabular"
                chartText
                label={t('metrics.form')}
                value={formText}
                keyColor={formZone ? formZoneColor(formZone, isDark) : undefined}
                keyTestID="fitness-form-key"
                testID="fitness-form"
                minHeight={READOUT_ITEM_HEIGHT}
              />
            </View>
          </View>
          <View testID="fitness-readout-notes" style={styles.notesLine}>
            {formZone ? (
              <Txt dense role="caption" tone="secondary" testID="fitness-form-zone">
                {formZoneLabel(formZone)}
              </Txt>
            ) : null}
            {rampRate != null ? (
              <Txt dense role="caption" tone="secondary" testID="fitness-ramp">
                {t('fitnessScreen.rampRate')}{' '}
                <Txt dense role="caption" tone="secondary" testID="fitness-ramp-value">
                  {t('fitnessScreen.rampRateValue', { value: formatSigned(rampRate, 1) })}
                </Txt>
              </Txt>
            ) : null}
            {veloqFrom != null && (
              <ChartKey
                isDark={isDark}
                testID="fitness-legend-veloq"
                entries={[
                  {
                    kind: 'swatch',
                    color: chartColors.fitness,
                    label: t('fitnessScreen.veloqFiguresLegend', {
                      date: formatShortDate(veloqFrom),
                    }),
                    labelTestID: 'fitness-veloq-figures',
                  },
                ]}
              />
            )}
            {/* The eFTP key shows only on a day the plot marks, naming the change. */}
            {markerChanges.length > 0 && (
              <ChartKey
                isDark={isDark}
                testID="fitness-legend-eftp"
                entries={[
                  {
                    kind: 'triangle',
                    color: chartColors.ftp,
                    label: markerChanges.map((c) => formatEftpChange(c)).join(', '),
                    labelTestID: 'fitness-eftp-change',
                  },
                ]}
              />
            )}
          </View>
        </View>

        {/* Chart */}
        <ChartSurface
          reading={reading}
          held={held}
          showDataButton={false}
          testID="fitness-chart-plot"
        >
          <View style={[styles.plotRow, { height: plotBox }]} testID="fitness-chart-plot-row">
            <GestureDetector gesture={gesture}>
              <View
                style={chartStyles.chartWrapper}
                testID="fitness-chart-surface"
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
                    syncXCoords(points.fitness, (p) => p.x);
                    return (
                      <>
                        {visibleLines.fitness ? (
                          <>
                            <CurveArea
                              points={points.fitness}
                              yDomain={yDomain}
                              y0={bounds.bottom}
                              color={chartColors.fitness}
                              isDark={isDark}
                            />
                            <CurveLine points={points.fitness} color={chartColors.fitness} />
                          </>
                        ) : null}
                        {visibleLines.fatigue ? (
                          <>
                            <CurveLine points={points.fatigue} color={chartColors.fatigue} />
                          </>
                        ) : null}
                        {visibleLines.fitness
                          ? chartData.map((d, idx) => {
                              const at = points.fitness[idx];
                              return d.holdsVeloq && at ? (
                                <ChartDot
                                  key={d.date}
                                  x={at.x}
                                  y={at.y}
                                  color={chartColors.fitness}
                                />
                              ) : null;
                            })
                          : null}
                        {markerIndices.map((idx) => {
                          const day = chartData[idx];
                          const at = points.fitness[idx];
                          return day && at ? (
                            <TriangleMark
                              key={day.date}
                              x={at.x}
                              y={bounds.top + MARKER_INSET}
                              color={chartColors.ftp}
                            />
                          ) : null;
                        })}
                        {visibleLines.fitness ? (
                          <ScrubDot at={points.fitness[scrubIndex]} color={chartColors.fitness} />
                        ) : null}
                        {visibleLines.fatigue ? (
                          <ScrubDot at={points.fatigue[scrubIndex]} color={chartColors.fatigue} />
                        ) : null}
                      </>
                    );
                  }}
                </ChartCanvas>

                {/* Animated crosshair - runs at native 120Hz using synced point coordinates */}
                <ChartCrosshair style={crosshairStyle} topOffset={8} />
              </View>
            </GestureDetector>
            <YAxisLabels
              ticks={yTicks}
              domain={yDomain}
              padding={CHART_PADDING}
              testID="fitness-chart-y-axis"
            />
          </View>
        </ChartSurface>
      </View>
    </ComponentErrorBoundary>
  );
});

// The readout switches sit side by side a gap apart, so the slop lifts only
// their height, one line of value and label, and each keeps its own width.
const READOUT_ITEM_HEIGHT = typography.metricValue.lineHeight;
const READOUT_SLOP = slopToMinTapTarget(READOUT_ITEM_HEIGHT);

const makeStyles = (_palette: Palette) =>
  StyleSheet.create({
    container: {},
    placeholder: {
      justifyContent: 'center',
    },
    textLight: {
      color: colors.textOnFill,
    },
    readout: {
      marginBottom: spacing.sm,
    },
    valuesLine: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      columnGap: spacing.md,
    },
    // Past the dense text size the day sits over the values rather than beside them.
    valuesLineStacked: {
      flexDirection: 'column',
      alignItems: 'flex-start',
      gap: spacing.xs,
    },
    values: {
      flexDirection: 'row',
      alignItems: 'center',
      columnGap: spacing.md,
    },
    // Always drawn, so the plot below does not move when a day has no zone or ramp.
    notesLine: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      columnGap: spacing.md,
      minHeight: typography.caption.lineHeight,
    },
    plotRow: {
      flexDirection: 'row',
    },
  });
