import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Circle,
  DashPathEffect,
  Group,
  Rect,
  Line as SkiaLine,
  Path,
  Skia,
  vec,
} from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { GestureDetector } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { chartStyles, darkColors, colors, spacing } from '@/theme';
import { formZoneColor, type FormZone } from '@/features/fitness';
import { formBarLayout } from '../lib/formBar';
import { riseDayPoints } from '../lib/fitnessChange';
import { plotScaleOf, type PlotScale } from '../lib/plotScale';
import { scrubDateLabel } from '../lib/scrubDateLabel';
import {
  BAR_GAP,
  buildMonotoneSvg,
  ChartCrosshair,
  ChartDot,
  chartStroke,
  dotDisks,
  LINE_CAP,
  LINE_JOIN,
  ScrubDot,
  useChartColors,
  useChartGestures,
  YAxisLabels,
} from '@/shared/charts';
import { PERIOD_CAPTION_LINE } from './SummaryCardPeriodButton';

const PLOT_TOP = 2;
const PLOT_BOTTOM = 2;

/**
 * Fewest days either sparkline draws. One day is a single point with no line
 * through it, and a full-width bar that scrubs to one value.
 */
export const SPARKLINE_MIN_DAYS = 2;

const CHART_HEIGHT = 44;
const FORM_BAR_HEIGHT = 4;
const FATIGUE_LANE_HEIGHT = CHART_HEIGHT / 2;
const LANE_GAP = spacing.xs;
/** The dash of the fatigue line, so it reads apart from fitness without its colour. */
const FATIGUE_DASH = [4, 3];
/** The caption line above the fitness plot, where the card draws its period button. */
const CAPTION_LINE = PERIOD_CAPTION_LINE;
/** The line ends sit this far in from the edges, so a dot at either end is whole. */
export const EDGE_INSET = dotDisks().ring;

const FITNESS_TOP = CAPTION_LINE;
/** The fatigue lane's top: under the fitness plot, the gap between and its caption line. */
const FATIGUE_LANE_TOP = FITNESS_TOP + CHART_HEIGHT + LANE_GAP + CAPTION_LINE;
/**
 * The fatigue axis starts at the empty caption line above the lane. The lane is too short to
 * hold both limits' labels, so the high one needs the room above it.
 */
const FATIGUE_AXIS_TOP = FATIGUE_LANE_TOP - CAPTION_LINE;
const FATIGUE_AXIS_HEIGHT = CAPTION_LINE + FATIGUE_LANE_HEIGHT;

/**
 * The row's height: the fitness plot, the fatigue lane under it when drawn, and the form bar.
 * It depends on the setting alone, so the card does not move while its series load.
 */
export function fitnessSparklineHeight(withFatigue: boolean): number {
  const plots = withFatigue ? FATIGUE_LANE_TOP + FATIGUE_LANE_HEIGHT : FITNESS_TOP + CHART_HEIGHT;
  return plots + FORM_BAR_HEIGHT;
}

/** The row's height with fitness alone. */
export const FITNESS_SPARKLINE_HEIGHT = fitnessSparklineHeight(false);
const RISE_DOT_RADIUS = spacing.xxs;

export interface ScrubValues {
  fitness: number;
  fatigue: number;
  form: number;
  /** The engine's zone and printed text for the day's form, null where it states none. */
  formZone: FormZone | null;
  formText: string | null;
  /** Null on a day with no reading of its own, which the line carries over. */
  hrv?: number | null | undefined;
  rhr?: number | null | undefined;
  dateLabel: string;
}

interface SummaryCardSparklineProps {
  fitnessData: number[];
  fatigueData?: number[] | undefined;
  formData: number[];
  /** Beside `formData`: the engine's zone and printed text for each day's form. */
  formZoneData: (FormZone | null)[];
  formTextData: (string | null)[];
  /** Indices into `fitnessData` of the days fitness rose, marked with a dot. */
  riseDays?: number[] | undefined;
  /** Beside `fitnessData` and `fatigueData`, to one decimal, for drawing the line. */
  fitnessLine?: number[] | undefined;
  fatigueLine?: number[] | undefined;
  /** The engine's limits for each measure's plot. Absent, the plot fits its own series. */
  fitnessScale?: PlotScale | undefined;
  fatigueScale?: PlotScale | undefined;
  /** Draws fatigue in a lane of its own under fitness. Scrubbing reports it either way. */
  showFatigueLane?: boolean | undefined;
  /** A long span: the form bar joins neighbouring days in one zone and draws no dividers. */
  joinZones?: boolean | undefined;
  width: number;
  /** Called during scrub with selected index values, or null on release */
  onScrub?: ((values: ScrubValues | null) => void) | undefined;
  /** Called for a single quick tap (no scrub) */
  onTap?: (() => void) | undefined;
}

/**
 * Fitness/Fatigue/Form sparkline chart for the SummaryCard.
 *
 * Fitness (CTL) draws alone on the engine's scale with both limits drawn as axis labels over its left edge. Fatigue
 * (ATL), when asked for, draws in a lane under it on its own scale. Below: a thin form zone bar.
 * Long-press to scrub - updates hero value via onScrub callback.
 */
export const SummaryCardSparkline = memo(function SummaryCardSparkline({
  fitnessData,
  fatigueData,
  formData,
  formZoneData,
  formTextData,
  riseDays,
  fitnessLine,
  fatigueLine,
  fitnessScale,
  fatigueScale,
  showFatigueLane = false,
  joinZones = false,
  width,
  onScrub,
  onTap,
}: SummaryCardSparklineProps) {
  const { isDark } = useTheme();
  const chartColors = useChartColors();
  const { t } = useTranslation();

  // Refs for stable access inside gesture callbacks (avoids stale closures)
  const fitnessRef = useRef(fitnessData);
  const fatigueRef = useRef(fatigueData);
  const formRef = useRef(formData);
  const formZoneRef = useRef(formZoneData);
  const formTextRef = useRef(formTextData);
  const onScrubRef = useRef(onScrub);
  const onTapRef = useRef(onTap);
  // Updated after each render, before a gesture can read them.
  useLayoutEffect(() => {
    fitnessRef.current = fitnessData;
    fatigueRef.current = fatigueData;
    formRef.current = formData;
    formZoneRef.current = formZoneData;
    formTextRef.current = formTextData;
    onScrubRef.current = onScrub;
    onTapRef.current = onTap;
  });

  const fatigueSeries =
    fatigueData && fatigueData.length === fitnessData.length ? fatigueData : null;

  // The lines draw from the engine's one-decimal series where it sent them, so a steady month
  // is not stepped by whole points. Scrubbing and the hero keep the whole points.
  const fitnessDrawn =
    fitnessLine && fitnessLine.length === fitnessData.length ? fitnessLine : fitnessData;
  const fatigueDrawn =
    fatigueSeries && fatigueLine && fatigueLine.length === fatigueSeries.length
      ? fatigueLine
      : fatigueSeries;
  const drawsFatigue = showFatigueLane && fatigueSeries !== null;
  const fitnessLimits = useMemo(
    () => fitnessScale ?? plotScaleOf(fitnessDrawn),
    [fitnessScale, fitnessDrawn]
  );
  const fatigueLimits = useMemo(
    () => fatigueScale ?? (fatigueDrawn ? plotScaleOf(fatigueDrawn) : null),
    [fatigueScale, fatigueDrawn]
  );

  const totalHeight = fitnessSparklineHeight(drawsFatigue);
  const formBarTop = totalHeight - FORM_BAR_HEIGHT;
  // The plots run the full width less the dot inset at each end.
  const plotWidth = Math.max(0, width - 2 * EDGE_INSET);

  // Index maps over the full chart width so the crosshair lines up with the
  // form bar rects, which are laid out on the same N-1 interval spacing.
  const notifyScrub = useCallback((_point: number, index: number) => {
    const fitness = fitnessRef.current;
    const fatigue = fatigueRef.current;
    const form = formRef.current;
    const cb = onScrubRef.current;
    if (!cb || index < 0 || index >= fitness.length) return;
    const dateLabel = scrubDateLabel(fitness.length - 1 - index);
    cb({
      fitness: fitness[index],
      fatigue: fatigue ? fatigue[index] : fitness[index],
      form: form[index],
      formZone: formZoneRef.current[index] ?? null,
      formText: formTextRef.current[index] ?? null,
      dateLabel,
    });
  }, []);

  const handleInteractionChange = useCallback((active: boolean) => {
    if (!active) onScrubRef.current?.(null);
  }, []);

  const fireTap = useCallback(() => {
    onTapRef.current?.();
  }, []);

  const { gesture, crosshairStyle, syncBounds, scrubIndex } = useChartGestures<number>({
    data: fitnessData,
    accessibilityLabel: drawsFatigue
      ? `${t('metrics.fitness')}, ${t('metrics.fatigue')}`
      : t('metrics.fitness'),
    scrubEnabled: !!onScrub,
    scrubActivation: 'drag',
    tapMaxDuration: 500,
    onSelect: notifyScrub,
    onInteractionChange: handleInteractionChange,
    onTap: onTap ? fireTap : undefined,
  });

  useEffect(() => {
    syncBounds({ left: EDGE_INSET, right: EDGE_INSET + plotWidth, top: 0, bottom: totalHeight });
  }, [syncBounds, plotWidth, totalHeight]);

  // Zoned like the hero above it, by the engine: each day's form against that
  // day's fitness, under the athlete's form-as-percent setting.
  const { rects: formBarRects, transitions } = useMemo(
    () => formBarLayout(formZoneData, plotWidth, { joined: joinZones }),
    [formZoneData, plotWidth, joinZones]
  );

  // Direct-Skia line paths, each series on the limits its own plot draws between.
  const fitnessPlot = useMemo(
    () => ({
      width: plotWidth,
      top: FITNESS_TOP + PLOT_TOP,
      height: CHART_HEIGHT - PLOT_TOP - PLOT_BOTTOM,
      min: fitnessLimits.low,
      max: fitnessLimits.high,
    }),
    [plotWidth, fitnessLimits]
  );
  const fatiguePlot = useMemo(
    () =>
      fatigueLimits
        ? {
            width: plotWidth,
            top: FATIGUE_LANE_TOP + PLOT_TOP,
            height: FATIGUE_LANE_HEIGHT - PLOT_TOP - PLOT_BOTTOM,
            min: fatigueLimits.low,
            max: fatigueLimits.high,
          }
        : null,
    [plotWidth, fatigueLimits]
  );

  const linePaths = useMemo(() => {
    const draw = (values: number[], p: typeof fitnessPlot) => {
      const svg = buildMonotoneSvg(values, p.min, p.max, p.width, p.top, p.height);
      return svg ? Skia.Path.MakeFromSVGString(svg) : null;
    };
    return {
      fitness: draw(fitnessDrawn, fitnessPlot),
      fatigue: drawsFatigue && fatigueDrawn && fatiguePlot ? draw(fatigueDrawn, fatiguePlot) : null,
    };
  }, [fitnessDrawn, fatigueDrawn, drawsFatigue, fitnessPlot, fatiguePlot]);

  const risePoints = useMemo(() => {
    if (!riseDays || riseDays.length === 0) return [];
    return riseDayPoints(fitnessDrawn, riseDays, fitnessPlot);
  }, [riseDays, fitnessDrawn, fitnessPlot]);

  // Today, the last day of each drawn line, which a dot marks.
  const todayPoints = useMemo(() => {
    const last = fitnessData.length - 1;
    return {
      fitness: riseDayPoints(fitnessDrawn, [last], fitnessPlot)[0],
      fatigue:
        drawsFatigue && fatigueDrawn && fatiguePlot
          ? riseDayPoints(fatigueDrawn, [last], fatiguePlot)[0]
          : undefined,
    };
  }, [fitnessData, fitnessDrawn, fatigueDrawn, drawsFatigue, fitnessPlot, fatiguePlot]);

  // The scrubbed day on each drawn line, which a dot marks.
  const scrubPoints = useMemo(() => {
    if (scrubIndex < 0) return null;
    return {
      fitness: riseDayPoints(fitnessDrawn, [scrubIndex], fitnessPlot)[0],
      fatigue:
        drawsFatigue && fatigueDrawn && fatiguePlot
          ? riseDayPoints(fatigueDrawn, [scrubIndex], fatiguePlot)[0]
          : undefined,
    };
  }, [scrubIndex, fitnessDrawn, fatigueDrawn, drawsFatigue, fitnessPlot, fatiguePlot]);

  if (
    fitnessData.length < SPARKLINE_MIN_DAYS ||
    formData.length < SPARKLINE_MIN_DAYS ||
    width <= 0
  ) {
    return <View style={{ width, height: totalHeight }} />;
  }

  // Each line in its one hue, the colour the Fitness chart draws it in.
  const fitnessLineColor = chartColors.fitness;
  const fatigueLineColor = chartColors.fatigue;

  const dividerColor = isDark ? darkColors.surface : colors.surface;

  return (
    <GestureDetector gesture={gesture}>
      <View style={[styles.container, chartStyles.plotDirection, { width, height: totalHeight }]}>
        <View style={styles.chartRow}>
          {/* Chart area - single Skia canvas: fitness plot, fatigue lane when drawn, form zone bar */}
          <View style={{ width, height: totalHeight }}>
            <Canvas style={{ width, height: totalHeight }}>
              <Group transform={[{ translateX: EDGE_INSET }]}>
                {linePaths.fatigue ? (
                  <Path
                    path={linePaths.fatigue}
                    color={fatigueLineColor}
                    style="stroke"
                    strokeWidth={chartStroke.series}
                    strokeJoin={LINE_JOIN}
                    strokeCap={LINE_CAP}
                  >
                    <DashPathEffect intervals={FATIGUE_DASH} />
                  </Path>
                ) : null}
                {linePaths.fitness ? (
                  <Path
                    path={linePaths.fitness}
                    color={fitnessLineColor}
                    style="stroke"
                    strokeWidth={chartStroke.series}
                    strokeJoin={LINE_JOIN}
                    strokeCap={LINE_CAP}
                  />
                ) : null}
                {risePoints.map((p, i) => (
                  <Circle
                    key={`rise-${i}`}
                    cx={p.x}
                    cy={p.y}
                    r={RISE_DOT_RADIUS}
                    color={fitnessLineColor}
                  />
                ))}
                {todayPoints.fitness ? (
                  <ChartDot
                    x={todayPoints.fitness.x}
                    y={todayPoints.fitness.y}
                    color={fitnessLineColor}
                  />
                ) : null}
                {todayPoints.fatigue ? (
                  <ChartDot
                    x={todayPoints.fatigue.x}
                    y={todayPoints.fatigue.y}
                    color={fatigueLineColor}
                  />
                ) : null}
                {scrubPoints?.fatigue ? (
                  <ScrubDot at={scrubPoints.fatigue} color={fatigueLineColor} />
                ) : null}
                {scrubPoints?.fitness ? (
                  <ScrubDot at={scrubPoints.fitness} color={fitnessLineColor} />
                ) : null}
                {/* Form zone bar - directly below the plots */}
                {formBarRects.map((rect, i) => (
                  <Rect
                    key={i}
                    x={rect.x}
                    y={formBarTop}
                    width={rect.width}
                    height={FORM_BAR_HEIGHT}
                    color={rect.zone ? formZoneColor(rect.zone, isDark) : 'transparent'}
                  />
                ))}
                {transitions.map((x, i) => (
                  <SkiaLine
                    key={`div-${i}`}
                    p1={vec(x, formBarTop)}
                    p2={vec(x, formBarTop + FORM_BAR_HEIGHT)}
                    color={dividerColor}
                    strokeWidth={BAR_GAP}
                  />
                ))}
              </Group>
            </Canvas>

            {/* Each plot's limits as the Fitness page's axis */}
            <View style={[styles.axis, { top: FITNESS_TOP, height: CHART_HEIGHT }]}>
              <YAxisLabels
                ticks={limitTicks(fitnessLimits)}
                domain={[fitnessLimits.low, fitnessLimits.high]}
                padding={{ top: PLOT_TOP, bottom: PLOT_BOTTOM }}
                testID="summary-card-fitness-axis"
              />
            </View>
            {drawsFatigue && fatigueLimits ? (
              <View style={[styles.axis, { top: FATIGUE_AXIS_TOP, height: FATIGUE_AXIS_HEIGHT }]}>
                <YAxisLabels
                  ticks={limitTicks(fatigueLimits)}
                  domain={[fatigueLimits.low, fatigueLimits.high]}
                  padding={{ top: CAPTION_LINE + PLOT_TOP, bottom: PLOT_BOTTOM }}
                  testID="summary-card-fatigue-axis"
                />
              </View>
            ) : null}

            <ChartCrosshair style={crosshairStyle} topOffset={0} bottomOffset={0} />
          </View>
        </View>
      </View>
    </GestureDetector>
  );
});

/** A plot's two limits as axis ticks, the high first. */
function limitTicks(scale: PlotScale) {
  return [
    { value: scale.high, label: String(scale.high) },
    { value: scale.low, label: String(scale.low) },
  ];
}

const styles = StyleSheet.create({
  axis: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  container: {
    position: 'relative',
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    flex: 1,
  },
});
