import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { View, StyleSheet, LayoutChangeEvent } from 'react-native';
import { Text } from 'react-native-paper';
import { FfiSourceKind, RangeCoverage, type FfiWellnessSource } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { DashPathEffect, Line as SkiaLine, Picture, Skia, vec } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { GestureDetector } from 'react-native-gesture-handler';

import { useTheme } from '@/shared/app';
import { spacing, typography, stroke, chartStyles } from '@/theme';
import { curveLineSvg } from '@/shared/charts/curvePath';
import {
  chartLinePaint,
  chartStroke,
  ChartSurface,
  type ChartReadingSource,
  DOT_RADIUS,
  drawChartDot,
  REFERENCE_DASH,
  lanesSummary,
  seriesTable,
  useChartColors,
  useChartGestures,
  withPeriod,
  type SummarySeries,
} from '@/shared/charts';
import { useLinkedDateSelection } from '@/shared/charts/useLinkedDateSelection';
import { calendarDays } from '@/features/wellness/lib/calendarDays';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { displayWeightValue, weightSymbol } from '@/shared/format/weight';
import {
  formatShortDate,
  formatShortDateIn,
  formatShortDateWithWeekday,
  getIntlLocale,
} from '@/shared/format/format';
import { ABSENT } from '@/shared/format/absent';
import { Divider } from '@/shared/ui/Divider';
import { DENSE_TEXT_SCALE, denseExtent } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
import { StatTile } from '@/shared/ui/StatTile';
import { Txt } from '@/shared/ui/Txt';
import {
  smoothDataPoints,
  getEffectiveWindow,
  getSmoothingDescription,
  type SmoothingWindow,
} from '@/shared/math/smoothing';
import type { WellnessData } from '@/types';

import type { TimeRange } from '../hooks';
import {
  dayHrvLabel,
  daySourceLines,
  dayHrvMethod,
  wellnessRowDomain,
  WELLNESS_ROW_MIN_HEIGHT,
  wellnessRowMarker,
  wellnessRowReading,
  wellnessRowStats,
  runMarks,
  smoothWithinMethod,
  wellnessSourceKind,
  wellnessSourceLine,
} from '../lib';
import { EmptyState } from '@/shared/ui/EmptyState';
import { formatDecimal } from '@/shared/format';
import { logCommitMark } from '@/shared/debug/renderTimer';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';

const wellnessDay = (day: WellnessData) => day.id;

interface WellnessTrendsChartProps {
  data?: WellnessData[] | undefined;
  timeRange: TimeRange;
  smoothingWindow?: SmoothingWindow | undefined;
  /**
   * Whether wellness was downloaded for the range drawn. `NotFetched` turns the
   * empty state into "not downloaded". Absent, the chart claims nothing.
   */
  coverage?: RangeCoverage | undefined;
  /** The data is the previous range's, kept on screen while the new range is read. */
  held?: boolean;
  /** Which source serves the library's wellness. Absent, the chart names none. */
  source?: FfiWellnessSource | undefined;
  /**
   * Called with the date the chart reads out, the scrubbed day or at rest the newest
   * reading, so the card can name it in its header.
   */
  onReadoutDate?: ((date: string | null) => void) | undefined;
  /** The day a sibling chart pinned. A day with no row here leaves the rows at rest. */
  selectedDate?: string | null | undefined;
  /** Reports the day a scrub selects, and null when the scrub lets go. */
  onDateSelect?: ((date: string | null) => void) | undefined;
  /** Reports a scrub starting and ending. */
  onInteractionChange?: ((isActive: boolean) => void) | undefined;
}

interface MetricChartData {
  x: number;
  value: number;
  date: string;
  rawValue: number;
  /** HRV only: the measurement method, so two are never joined, smoothed or averaged. */
  method?: string | undefined;
}

function splitSleepDuration(hours: number): { hours: number; minutes: number } {
  const totalMinutes = Math.round(hours * 60);
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
}

const SPARKLINE_PADDING = { left: 4, right: 4, top: 8, bottom: 8 } as const;

/**
 * The least each row's scale spans, a display floor beside the 15% padding: hours for
 * sleep, kilograms for weight, beats per minute and milliseconds for the rest.
 */
const MIN_SPAN = { hrv: 5, rhr: 3, sleep: 0.5, sleepScore: 0, weightKg: 0.5 } as const;

/**
 * The figures drawn beside the core five, each read off the day. Garmin's stress is its own
 * row with its own key, since the how-you-felt stress is a different measure.
 */
interface ExtraFigure {
  key: 'steps' | 'vo2max' | 'bodyFat' | 'bodyBattery' | 'garminStress' | 'respiration' | 'pulseOx';
  read: (day: WellnessData) => number | undefined;
  label: (t: TFunction) => string;
  unit: (t: TFunction) => string;
  /** The decimals the figure prints. */
  decimals: number;
  minSpan: number;
}

const EXTRA_FIGURES: readonly ExtraFigure[] = [
  {
    key: 'steps',
    label: (t) => t('wellness.steps'),
    unit: () => '',
    read: (d) => d.steps,
    decimals: 0,
    minSpan: 0,
  },
  {
    key: 'vo2max',
    label: (t) => t('wellness.vo2max'),
    unit: () => 'ml/kg/min',
    read: (d) => d.vo2max,
    decimals: 1,
    minSpan: 1,
  },
  {
    key: 'bodyFat',
    label: (t) => t('wellness.bodyFat'),
    unit: () => '%',
    read: (d) => d.bodyFat,
    decimals: 1,
    minSpan: 1,
  },
  {
    key: 'bodyBattery',
    label: (t) => t('wellness.bodyBattery'),
    unit: () => '',
    read: (d) => d.garmin?.bodyBattery,
    decimals: 0,
    minSpan: 0,
  },
  {
    key: 'garminStress',
    label: (t) => t('wellness.garminStress'),
    unit: () => '',
    read: (d) => d.garmin?.stress,
    decimals: 0,
    minSpan: 0,
  },
  {
    key: 'respiration',
    label: (t) => t('wellness.respiration'),
    unit: (t) => t('wellness.breathsPerMinute'),
    read: (d) => d.garmin?.respiration,
    decimals: 1,
    minSpan: 1,
  },
  {
    key: 'pulseOx',
    label: (t) => t('wellness.pulseOx'),
    unit: () => '%',
    read: (d) => d.garmin?.pulseOx,
    decimals: 0,
    minSpan: 1,
  },
];

const GARMIN_FIGURE_KEYS = ['bodyBattery', 'garminStress', 'respiration', 'pulseOx'] as const;

const WINDOW_COMMIT_MARK = 'wellness:window-commit';

interface MetricConfig {
  key: string;
  data: MetricChartData[];
  label: string;
  unit: string;
  formatValue: (v: number) => string;
  /** The least the row's scale spans, in the row's own units. */
  minSpan: number;
}

interface RowScale {
  sx: (x: number) => number;
  sy: (y: number) => number;
}

/** A row's day index and value to canvas pixels, offset to the row's place in the combined canvas. */
function rowScale(
  width: number,
  rowHeight: number,
  yOffset: number,
  totalDays: number,
  yMin: number,
  yMax: number
): RowScale {
  const pad = SPARKLINE_PADDING;
  const cw = width - pad.left - pad.right;
  const ch = rowHeight - pad.top - pad.bottom;
  const xRange = Math.max(totalDays - 1, 1);
  const yRange = yMax - yMin || 1;
  return {
    sx: (x: number) => pad.left + (x / xRange) * cw,
    sy: (y: number) => yOffset + pad.top + ((yMax - y) / yRange) * ch,
  };
}

function buildSparklineMarks(data: MetricChartData[], scale: RowScale) {
  const lines: NonNullable<ReturnType<typeof buildSparklinePath>>[] = [];
  const dots: { x: number; y: number }[] = [];
  for (const mark of runMarks(data)) {
    if (mark.kind === 'dot') {
      dots.push({ x: scale.sx(mark.point.x), y: scale.sy(mark.point.value) });
      continue;
    }
    const path = buildSparklinePath(mark.points, scale);
    if (path) lines.push(path);
  }
  return { paths: lines, dots };
}

/**
 * A row's run as a Skia path, through the shared curve. The curve passes through every
 * point, so a dot at a point's value sits on it.
 */
function buildSparklinePath(
  data: MetricChartData[],
  { sx, sy }: RowScale
): ReturnType<typeof Skia.Path.Make> | null {
  const d = curveLineSvg(data.map((p) => ({ x: sx(p.x), y: sy(p.value) })));
  return d === null ? null : Skia.Path.MakeFromSVGString(d);
}

export const WellnessTrendsChart = React.memo(function WellnessTrendsChart({
  data,
  timeRange,
  smoothingWindow = 'auto',
  coverage,
  held = false,
  source,
  onReadoutDate,
  selectedDate,
  onDateSelect,
  onInteractionChange,
}: WellnessTrendsChartProps) {
  const { t } = useTranslation();
  const sourceKind = wellnessSourceKind(source);
  const { isDark } = useTheme();
  const styles = useMemo(makeStyles, []);
  const chartColors = useChartColors();
  const isMetric = useMetricSystem();
  // The sparkline column as the first row lays it out, which places the one canvas over every row.
  const [sparklineColumn, setSparklineColumn] = useState({ left: 0, width: 0 });
  // Each row's label and value columns as they lay out at their natural height, keyed by
  // metric and column.
  const [contentHeights, setContentHeights] = useState<Record<string, number>>({});

  // Calculate effective smoothing window
  const effectiveWindow = useMemo(
    () => getEffectiveWindow(smoothingWindow, timeRange),
    [smoothingWindow, timeRange]
  );

  // A window change runs the five smoothing passes below. The mark sits on the commit that
  // shows them, so a debug frame capture can attribute the change. The mark's `[COMMIT]` line
  // is the handset reader. Dev builds only: both are absent from release. The first window is
  // not a change, and a scrub leaves it unmoved.
  const committedWindow = useRef(effectiveWindow);
  useLayoutEffect(() => {
    if (committedWindow.current === effectiveWindow) return;
    committedWindow.current = effectiveWindow;
    logCommitMark(WINDOW_COMMIT_MARK, `window=${effectiveWindow}`);
  }, [effectiveWindow]);

  // The rows in date order and each metric's unsmoothed points. Neither depends on the
  // smoothing window, so changing the window sorts nothing and re-reads no row.
  const { sortedData, hrvRaw, rhrRaw, sleepRaw, sleepScoreRaw, weightRaw, extraRaw, totalDays } =
    useMemo(() => {
      if (!data || data.length === 0) {
        return {
          sortedData: [],
          hrvRaw: [],
          rhrRaw: [],
          sleepRaw: [],
          sleepScoreRaw: [],
          weightRaw: [],
          extraRaw: EXTRA_FIGURES.map(() => [] as MetricChartData[]),
          totalDays: 0,
        };
      }

      // Sort by date ascending
      const sorted = calendarDays(data);

      const hrvDataRaw: MetricChartData[] = [];
      const rhrDataRaw: MetricChartData[] = [];
      const sleepDataRaw: MetricChartData[] = [];
      const sleepScoreDataRaw: MetricChartData[] = [];
      const weightDataRaw: MetricChartData[] = [];
      const extraDataRaw = EXTRA_FIGURES.map(() => [] as MetricChartData[]);

      sorted.forEach((d, idx) => {
        EXTRA_FIGURES.forEach((figure, n) => {
          const value = figure.read(d);
          if (value != null && Number.isFinite(value)) {
            extraDataRaw[n].push({ x: idx, value, date: d.id, rawValue: value });
          }
        });
        if (d.hrv != null) {
          hrvDataRaw.push({
            x: idx,
            value: d.hrv,
            date: d.id,
            rawValue: d.hrv,
            method: dayHrvMethod(d, sourceKind),
          });
        }
        if (d.restingHR != null) {
          rhrDataRaw.push({
            x: idx,
            value: d.restingHR,
            date: d.id,
            rawValue: d.restingHR,
          });
        }
        if (d.sleepSecs != null) {
          const hours = d.sleepSecs / 3600;
          sleepDataRaw.push({
            x: idx,
            value: hours,
            date: d.id,
            rawValue: hours,
          });
        }
        if (d.sleepScore != null) {
          sleepScoreDataRaw.push({
            x: idx,
            value: d.sleepScore,
            date: d.id,
            rawValue: d.sleepScore,
          });
        }
        if (d.weight != null) {
          weightDataRaw.push({
            x: idx,
            value: displayWeightValue(d.weight, isMetric),
            date: d.id,
            rawValue: displayWeightValue(d.weight, isMetric),
          });
        }
      });

      return {
        sortedData: sorted,
        hrvRaw: hrvDataRaw,
        rhrRaw: rhrDataRaw,
        sleepRaw: sleepDataRaw,
        sleepScoreRaw: sleepScoreDataRaw,
        weightRaw: weightDataRaw,
        extraRaw: extraDataRaw,
        totalDays: sorted.length,
      };
    }, [data, isMetric, sourceKind]);

  // The only work a window change does: five smoothing passes over the raw points.
  const { hrvData, rhrData, sleepData, sleepScoreData, weightData, extraData } = useMemo(
    () => ({
      extraData: extraRaw.map((raw) => smoothDataPoints(raw, effectiveWindow)),
      hrvData: smoothWithinMethod(hrvRaw, effectiveWindow),
      rhrData: smoothDataPoints(rhrRaw, effectiveWindow),
      sleepData: smoothDataPoints(sleepRaw, effectiveWindow),
      sleepScoreData: smoothDataPoints(sleepScoreRaw, effectiveWindow),
      weightData: smoothDataPoints(weightRaw, effectiveWindow),
    }),
    [hrvRaw, rhrRaw, sleepRaw, sleepScoreRaw, weightRaw, extraRaw, effectiveWindow]
  );

  // Build metric configs for active metrics
  const activeMetrics: MetricConfig[] = useMemo(() => {
    const metrics: MetricConfig[] = [];
    if (hrvData.length > 0)
      metrics.push({
        key: 'hrv',
        data: hrvData,
        label: t('metrics.hrv'),
        unit: t('units.ms'),
        formatValue: (v) => formatDecimal(v, 0),
        minSpan: MIN_SPAN.hrv,
      });
    if (rhrData.length > 0)
      metrics.push({
        key: 'rhr',
        data: rhrData,
        label: t('wellness.restingHR'),
        unit: t('units.bpm'),
        formatValue: (v) => formatDecimal(v, 0),
        minSpan: MIN_SPAN.rhr,
      });
    if (sleepData.length > 0)
      metrics.push({
        key: 'sleep',
        data: sleepData,
        label: t('wellness.sleep'),
        unit: '',
        formatValue: (v) => t('wellness.sleepDuration', splitSleepDuration(v)),
        minSpan: MIN_SPAN.sleep,
      });
    if (sleepScoreData.length > 0)
      metrics.push({
        key: 'sleepScore',
        data: sleepScoreData,
        label: t('wellness.sleepScore'),
        unit: '',
        formatValue: (v) => formatDecimal(v, 0),
        minSpan: MIN_SPAN.sleepScore,
      });
    if (weightData.length > 0)
      metrics.push({
        key: 'weight',
        data: weightData,
        label: t('wellness.weight'),
        unit: weightSymbol(isMetric),
        formatValue: (v) => formatDecimal(v, 1),
        minSpan: displayWeightValue(MIN_SPAN.weightKg, isMetric),
      });
    EXTRA_FIGURES.forEach((figure, n) => {
      const points = extraData[n];
      if (!points || points.length === 0) return;
      metrics.push({
        key: figure.key,
        data: points,
        label: figure.label(t),
        unit: figure.unit(t),
        formatValue: (v) => formatDecimal(v, figure.decimals),
        minSpan: figure.minSpan,
      });
    });
    return metrics;
  }, [hrvData, rhrData, sleepData, sleepScoreData, weightData, extraData, t, isMetric]);

  const hasAnyData = activeMetrics.length > 0;

  // A day's short label depends on the rows and the app language, not on the window, so it is
  // formatted once per data rather than once per window change.
  const locale = getIntlLocale();
  const dayLabels = useMemo(
    () => sortedData.map((day) => formatShortDateIn(day.id, locale)),
    [sortedData, locale]
  );

  // What a screen reader hears and the Show data sheet lists: each drawn row, day by day. Each
  // day is the athlete's own reading, not the smoothed value the line passes through: a
  // measurement shown is the athlete's measurement.
  const reading = useMemo<ChartReadingSource>(() => {
    const build = () => {
      const title = t('wellnessScreen.trends');
      const lanes: SummarySeries[] = activeMetrics.map((metric) => {
        const byDay = new Map(metric.data.map((d) => [d.x, d.rawValue]));
        return {
          name: metric.label,
          unit: metric.unit || undefined,
          points: sortedData.map((day, idx) => ({
            label: dayLabels[idx] ?? '',
            key: day.id,
            value: byDay.get(idx),
          })),
          format: (v) =>
            metric.unit ? `${metric.formatValue(v)} ${metric.unit}` : metric.formatValue(v),
        };
      });
      return {
        summary: lanesSummary(title, lanes, t),
        table: withPeriod(
          seriesTable(title, t('charts.column.date'), lanes),
          t(PERIOD_LABEL_KEYS.short[timeRange])
        ),
      };
    };
    const hasRows = activeMetrics.some((metric) =>
      metric.data.some((d) => Number.isFinite(d.rawValue))
    );
    return { hasRows, read: build };
  }, [activeMetrics, sortedData, dayLabels, t, timeRange]);

  const sparklineWidth = sparklineColumn.width;
  const leftPadding = sparklineColumn.left;
  const chartWidth = sparklineWidth;

  // Every row takes the tallest row's height, so the one canvas behind them keeps a sparkline
  // per row however far the system text size grows the values column. It is read from the
  // columns, which no row height feeds back into: a row measured over the height it was given,
  // as the pixel grid can make it, would otherwise grow every row on each layout pass.
  const rowHeight = useMemo(() => {
    const keys = new Set(activeMetrics.map((metric) => metric.key));
    let tallest = 0;
    for (const [id, height] of Object.entries(contentHeights)) {
      if (keys.has(id.slice(0, id.lastIndexOf(':')))) tallest = Math.max(tallest, height);
    }
    return Math.max(MIN_ROW_HEIGHT, Math.ceil(tallest + ROW_CHROME));
  }, [activeMetrics, contentHeights]);

  const sparklineHeight = rowHeight;

  // Where each day sits across the whole row, so the shared scrub snaps to the
  // day under the finger and the hold gives the same tick as every other chart.
  const dayXCoords = useMemo(() => {
    if (chartWidth <= 0 || totalDays <= 0) return [];
    const xRange = Math.max(totalDays - 1, 1);
    const plotWidth = chartWidth - SPARKLINE_PADDING.left - SPARKLINE_PADDING.right;
    return sortedData.map(
      (_, idx) => leftPadding + SPARKLINE_PADDING.left + (idx / xRange) * plotWidth
    );
  }, [chartWidth, totalDays, leftPadding, sortedData]);

  const describeDay = useCallback(
    (day: WellnessData, idx: number) =>
      [
        formatShortDateWithWeekday(day.id),
        ...activeMetrics.map((metric) => {
          const reading = wellnessRowReading(metric.data, idx);
          if (!reading) return t('systemSurfaces.spoken.noReading', { label: metric.label });
          const value = metric.formatValue(reading.value);
          return metric.unit
            ? `${metric.label} ${value} ${metric.unit}`
            : `${metric.label} ${value}`;
        }),
      ].join(', '),
    [activeMetrics, t]
  );

  // The day this chart shows: the one a scrub selects here, or the one pinned elsewhere.
  const [selectedDay, setSelectedDay] = useState<WellnessData | null>(null);
  const { externalSelectedIdx, handleSelect, handleInteractionChange } =
    useLinkedDateSelection<WellnessData>({
      data: sortedData,
      dateOf: wellnessDay,
      selectedDate,
      onDateSelect,
      onInteractionChange,
      onPointChange: setSelectedDay,
    });

  const { gesture, syncXCoords, accessibilityProps } = useChartGestures<WellnessData>({
    data: sortedData,
    accessibilityLabel: t('wellnessScreen.trends'),
    describePoint: describeDay,
    onSelect: handleSelect,
    onInteractionChange: handleInteractionChange,
    externalSelectedIdx,
  });

  useEffect(() => {
    syncXCoords(dayXCoords, (x) => x);
  }, [syncXCoords, dayXCoords]);

  const selectedIdx = useMemo(
    () => (selectedDay ? sortedData.indexOf(selectedDay) : null),
    [selectedDay, sortedData]
  );

  // Geometry is what the scrub does not move, so it is built once per data or
  // layout change and both pictures below read it.
  const metricGeometry = useMemo(() => {
    if (activeMetrics.length === 0 || sparklineWidth <= 0) return null;
    return activeMetrics.map((metric, i) => {
      const yOffset = i * sparklineHeight;
      const domain = wellnessRowDomain(metric.data, metric.minSpan);
      const scale = rowScale(
        sparklineWidth,
        sparklineHeight,
        yOffset,
        totalDays,
        domain.min,
        domain.max
      );
      return {
        metric,
        yOffset,
        scale,
        ...buildSparklineMarks(metric.data, scale),
      };
    });
  }, [activeMetrics, sparklineWidth, sparklineHeight, totalDays]);

  // The sparklines, every row in the one series colour since the row label
  // names it. Nothing here depends on the selection, so a scrub tick
  // re-records none of it.
  const chartPicture = useMemo(() => {
    if (!metricGeometry) return null;

    const totalHeight = metricGeometry.length * sparklineHeight;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, sparklineWidth, totalHeight));
    const linePaint = chartLinePaint(chartColors.series);
    const dotPaint = Skia.Paint();
    dotPaint.setStyle(0);
    dotPaint.setAntiAlias(true);
    dotPaint.setColor(Skia.Color(chartColors.series));
    for (const { paths, dots } of metricGeometry) {
      for (const path of paths) canvas.drawPath(path, linePaint);
      for (const dot of dots) canvas.drawCircle(dot.x, dot.y, DOT_RADIUS, dotPaint);
    }
    return recorder.finishRecordingAsPicture();
  }, [metricGeometry, sparklineWidth, sparklineHeight, chartColors.series]);

  // The selection line and dots, the only thing a scrub tick redraws.
  const selectionPicture = useMemo(() => {
    if (!metricGeometry || selectedIdx === null) return null;

    const totalHeight = metricGeometry.length * sparklineHeight;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, sparklineWidth, totalHeight));

    const linePaint = Skia.Paint();
    linePaint.setStyle(1);
    linePaint.setStrokeWidth(chartStroke.crosshair);
    linePaint.setColor(Skia.Color(chartColors.crosshair));

    for (const { metric, yOffset, scale } of metricGeometry) {
      const marker = wellnessRowMarker(metric.data, selectedIdx);
      if (!marker) continue;
      canvas.drawLine(
        scale.sx(selectedIdx),
        yOffset + SPARKLINE_PADDING.top,
        scale.sx(selectedIdx),
        yOffset + sparklineHeight - SPARKLINE_PADDING.bottom,
        linePaint
      );
      drawChartDot(
        canvas,
        { x: scale.sx(marker.x), y: scale.sy(marker.value) },
        chartColors.series,
        chartColors.surface
      );
    }

    return recorder.finishRecordingAsPicture();
  }, [metricGeometry, sparklineWidth, sparklineHeight, selectedIdx, chartColors]);

  // The range and average of an HRV row cover the readout day's method alone.
  const rowStats = useCallback(
    (metric: MetricConfig) => {
      if (metric.key !== 'hrv') return wellnessRowStats(metric.data);
      const point =
        (selectedIdx === null ? undefined : metric.data.find((d) => d.x === selectedIdx)) ??
        metric.data[metric.data.length - 1];
      return wellnessRowStats(metric.data, point?.method);
    },
    [selectedIdx]
  );

  const smoothingDescription = getSmoothingDescription(smoothingWindow, timeRange, t as never);

  // At rest the header names the newest reading across the rows, and a row whose
  // own reading is older carries its date, so no stale value reads as today's.
  const newestReadingDate = useMemo(
    () =>
      activeMetrics.reduce<string | null>((newest, metric) => {
        const date = metric.data[metric.data.length - 1]?.date;
        return date && (!newest || date > newest) ? date : newest;
      }, null),
    [activeMetrics]
  );

  // What each row prints: its own range, the day's reading, and one caption line.
  // At rest the caption is the stale date, else the period average. While scrubbing
  // it is the smoothed value the dot sits on, when a window applies.
  const metricDisplayValues = useMemo(() => {
    return activeMetrics.map((metric) => {
      const stats = rowStats(metric);
      const isSelected = selectedIdx !== null;
      const displayValue = wellnessRowReading(metric.data, selectedIdx);
      const marker = effectiveWindow > 0 ? wellnessRowMarker(metric.data, selectedIdx) : null;
      const withUnit = (v: number) =>
        metric.unit ? `${metric.formatValue(v)} ${metric.unit}` : metric.formatValue(v);
      const staleDate =
        !isSelected && displayValue && displayValue.date !== newestReadingDate
          ? displayValue.date
          : null;
      let caption: { text: string; testID?: string } | null = null;
      if (isSelected) {
        if (marker) {
          caption = {
            text: `${smoothingDescription} ${metric.formatValue(marker.value)}`,
            testID: `wellness-smoothed-${metric.key}`,
          };
        }
      } else if (staleDate) {
        caption = { text: formatShortDate(staleDate) };
      } else if (stats) {
        caption = {
          text: `${t('sections.avg')} ${metric.formatValue(stats.average)}`,
          testID: `wellness-average-${metric.key}`,
        };
      }
      return {
        displayValue,
        range: stats ? `${metric.formatValue(stats.low)}-${withUnit(stats.high)}` : null,
        caption,
      };
    });
  }, [
    activeMetrics,
    selectedIdx,
    effectiveWindow,
    smoothingDescription,
    newestReadingDate,
    t,
    rowStats,
  ]);

  const onSparklineLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setSparklineColumn((current) =>
      current.left === x && current.width === width ? current : { left: x, width }
    );
  }, []);

  const measureContent = useCallback((id: string, e: LayoutChangeEvent) => {
    const { height } = e.nativeEvent.layout;
    setContentHeights((current) =>
      current[id] === height ? current : { ...current, [id]: height }
    );
  }, []);

  const readoutDate = selectedDay?.id ?? newestReadingDate;
  useEffect(() => {
    onReadoutDate?.(readoutDate);
  }, [onReadoutDate, readoutDate]);
  // The readout day names its own HRV source and method, so a chart that mixes methods
  // says which one the figure on screen is.
  const readoutDay = sortedData.find((d) => d.id === readoutDate);
  const labelOf = (metric: MetricConfig): string =>
    metric.key === 'hrv' && readoutDay ? dayHrvLabel(readoutDay, sourceKind, t) : metric.label;
  // One line for each source that gave a figure of the readout day, so a day credits each
  // figure to its own source rather than all of it to the HRV's.
  const dayLines = readoutDay ? daySourceLines(readoutDay, sourceKind, t) : [];
  const sourceLines =
    dayLines.length > 0
      ? dayLines
      : [{ key: 'library', text: wellnessSourceLine(sourceKind, t) }].filter(
          (line): line is { key: string; text: string } => line.text !== null
        );

  // Each figure the readout day holds from a named source says where it came from, and the
  // figures only Garmin serves share one line.
  const figureLabel = (key: ExtraFigure['key']) =>
    EXTRA_FIGURES.find((f) => f.key === key)?.label(t) ?? key;
  const figureSourceLines: { testID: string; text: string }[] = [];
  if (readoutDay) {
    const sourced = [
      ['steps', readoutDay.steps, readoutDay.stepsSource],
      ['vo2max', readoutDay.vo2max, readoutDay.vo2maxSource],
    ] as const;
    for (const [key, value, kind] of sourced) {
      const name = kind === undefined ? undefined : t(SOURCE_NAME_KEY[kind]);
      if (value != null && name) {
        figureSourceLines.push({
          testID: `wellness-figure-source-${key}`,
          text: t('wellness.figureFrom', { figure: figureLabel(key), source: name }),
        });
      }
    }
    const garminLabels = GARMIN_FIGURE_KEYS.filter(
      (key) => EXTRA_FIGURES.find((f) => f.key === key)?.read(readoutDay) != null
    ).map((key) => figureLabel(key));
    if (garminLabels.length > 0) {
      figureSourceLines.push({
        testID: 'wellness-figure-source-garmin',
        text: t('wellness.figureFrom', {
          figure: garminLabels.join(', '),
          source: t(SOURCE_NAME_KEY[FfiSourceKind.Garmin]),
        }),
      });
    }
  }

  if (!data || data.length === 0 || !hasAnyData) {
    return (
      <View style={styles.container}>
        {coverage === RangeCoverage.NotFetched && sourceKind === 'garmin' ? (
          <EmptyState
            variant="chart"
            testID="wellness-trends-arriving"
            title={t('wellness.historyArriving')}
            description={t('wellness.historyArrivingHint')}
          />
        ) : coverage === RangeCoverage.NotFetched ? (
          <EmptyState
            variant="chart"
            testID="wellness-trends-not-downloaded"
            title={t('stats.rangeNotDownloaded')}
          />
        ) : (
          <EmptyState
            variant="chart"
            title={t('wellness.noTrendData')}
            description={
              sourceKind === 'garmin' ? t('wellness.trendHintGarmin') : t('wellness.trendHint')
            }
          />
        )}
      </View>
    );
  }

  const canvasHeight = activeMetrics.length * sparklineHeight;

  return (
    <View style={styles.container}>
      <ChartSurface reading={reading} style={styles.lanes} held={held}>
        <GestureDetector gesture={gesture}>
          <View testID="wellness-trends-surface" {...accessibilityProps}>
            {activeMetrics.map((metric, i) => (
              <View
                key={metric.key}
                testID={`wellness-row-${metric.key}`}
                style={[styles.metricRow, { minHeight: rowHeight }]}
              >
                {/* Left: the label, which names the row's line, and the row's own range */}
                <View
                  style={styles.metricInfo}
                  testID={`wellness-labels-${metric.key}`}
                  onLayout={(e) => measureContent(`${metric.key}:info`, e)}
                >
                  <Text
                    maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                    style={[
                      chartStyles.chartLabelStrong,
                      isDark && chartStyles.chartLabelStrongDark,
                    ]}
                  >
                    {labelOf(metric)}
                  </Text>
                  {metricDisplayValues[i]?.range ? (
                    <FitText
                      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                      testID={`wellness-range-${metric.key}`}
                      style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark]}
                    >
                      {metricDisplayValues[i].range}
                    </FitText>
                  ) : null}
                </View>

                {/* Center: the sparkline column, measured by the first row; the canvas overlays it */}
                <View
                  style={styles.sparklineContainer}
                  testID={`wellness-sparkline-column-${metric.key}`}
                  onLayout={i === 0 ? onSparklineLayout : undefined}
                />

                {/* Right: values */}
                <View
                  style={styles.metricValues}
                  testID={`wellness-readings-${metric.key}`}
                  onLayout={(e) => measureContent(`${metric.key}:values`, e)}
                >
                  {/* The label column names the row, so the tile speaks it and does not draw it.
                      One caption line in both states, so the column keeps its height. */}
                  <StatTile
                    testID={`wellness-reading-${metric.key}`}
                    size="sm"
                    figures="tabular"
                    align="end"
                    accessible={false}
                    label={labelOf(metric)}
                    hideLabel
                    value={
                      metricDisplayValues[i]?.displayValue
                        ? metric.formatValue(metricDisplayValues[i].displayValue.value)
                        : ABSENT
                    }
                    unit={metric.unit}
                    caption={metricDisplayValues[i]?.caption?.text ?? ' '}
                    captionTestID={metricDisplayValues[i]?.caption?.testID}
                    captionLines={1}
                  />
                </View>
                {i < activeMetrics.length - 1 ? <Divider style={styles.metricRule} /> : null}
              </View>
            ))}

            {/* Single Skia canvas overlaid on the sparkline column area */}
            {sparklineWidth > 0 && chartPicture ? (
              <View
                style={{
                  position: 'absolute',
                  top: 0,
                  left: sparklineColumn.left,
                  width: sparklineWidth,
                  height: canvasHeight,
                }}
                pointerEvents="none"
              >
                <Canvas style={{ width: sparklineWidth, height: canvasHeight }}>
                  {/* Each row's period average, a dashed reference rule under its line */}
                  {metricGeometry?.map(({ metric, scale }) => {
                    const stats = rowStats(metric);
                    const averageY = stats ? scale.sy(stats.average) : null;
                    return averageY === null ? null : (
                      <SkiaLine
                        key={metric.key}
                        p1={vec(SPARKLINE_PADDING.left, averageY)}
                        p2={vec(sparklineWidth - SPARKLINE_PADDING.right, averageY)}
                        color={chartColors.reference}
                        strokeWidth={chartStroke.reference}
                      >
                        <DashPathEffect intervals={REFERENCE_DASH} />
                      </SkiaLine>
                    );
                  })}
                  <Picture picture={chartPicture} />
                  {selectionPicture ? <Picture picture={selectionPicture} /> : null}
                </Canvas>
              </View>
            ) : null}
          </View>
        </GestureDetector>
      </ChartSurface>
      {sourceLines.map((line, index) => (
        <Txt
          key={line.key}
          role="caption"
          tone="secondary"
          testID={index === 0 ? 'wellness-source-line' : `wellness-source-line-${index}`}
        >
          {line.text}
        </Txt>
      ))}
      {figureSourceLines.map((line) => (
        <Txt key={line.testID} role="caption" tone="secondary" testID={line.testID}>
          {line.text}
        </Txt>
      ))}
    </View>
  );
});

/** A row's height at the default text size; a row grows past it when its values need more. */
const MIN_ROW_HEIGHT = WELLNESS_ROW_MIN_HEIGHT;
/** A row's padding above and below its columns. */
const ROW_PADDING = spacing.xs;
/** What a row adds to its tallest column: its padding and the rule under it. */
const ROW_CHROME = 2 * ROW_PADDING + stroke.hairline;
/** The label column fits about nine characters of the label at the cap, and wraps past that. */
const LABEL_COLUMN_WIDTH = denseExtent(typography.caption.fontSize, 5.4);
/** The value column fits the average caption "avg 7h 37m" on one line at the cap. */
const VALUE_COLUMN_WIDTH = denseExtent(typography.caption.fontSize, 6.2);

const makeStyles = () =>
  StyleSheet.create({
    container: {},
    // The rows set their own height, so the plot is sized by them rather than filling.
    lanes: {
      flex: 0,
    },
    metricRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: ROW_PADDING,
    },
    // The rule sits on the row's lower edge and takes no room of its own.
    metricRule: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
    },
    metricInfo: {
      width: LABEL_COLUMN_WIDTH,
    },
    sparklineContainer: {
      flex: 1,
      marginHorizontal: spacing.sm,
    },
    metricValues: {
      alignItems: 'flex-end',
      width: VALUE_COLUMN_WIDTH,
    },
  });
