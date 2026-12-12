import React, { useMemo, useCallback, useState } from 'react';
import { View, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { useTheme } from '@/shared/app';

import { EmptyState } from '@/shared/ui/EmptyState';
import { ChartLabel } from '@/shared/charts/ChartLabel';
import { denseExtent } from '@/shared/ui/DenseText';
import { useTranslation } from 'react-i18next';
import { Line as SkiaLine, Rect, vec } from '@shopify/react-native-skia';
import { GestureDetector } from 'react-native-gesture-handler';
import type { SharedValue } from 'react-native-reanimated';
import { chartHeight, chartStyles, spacing, typography } from '@/theme';
import { formatSignedPercentage } from '@/shared/format';
import {
  chartBoundsFor,
  ChartCanvas,
  ChartCrosshair,
  chartStroke,
  ChartSurface,
  type ChartReadingSource,
  CurveLine,
  dataExtent,
  plotBoxHeight,
  projectRuns,
  ScrubDot,
  seriesSummary,
  seriesTable,
  useChartColors,
  useChartGestures,
  withPeriod,
  yForValue,
  YAxisLabels,
  type SummarySeries,
} from '@/shared/charts';
import {
  formZoneBandColor,
  formZoneBands,
  formZoneLabel,
  formChartSeries,
  type FormChartPoint,
  type FormZone,
} from '@/features/fitness/lib/fitness';
import { formDomain } from '@/features/fitness/lib/formDomain';
import { useLinkedDateSelection } from '@/features/fitness/hooks/useLinkedDateSelection';
import { zoneLabelSpots, type ZoneBandPx } from '@/features/fitness/lib/zoneLabelSpots';
import { formatShortDate } from '@/shared/format/format';
import type { WellnessData } from '@/types';
import { useFormZoneEdges } from '@/features/wellness';
import { useFormPreference } from '@/shared/app/FormPreferenceStore';

interface FormZoneChartProps {
  data: WellnessData[];
  height?: number;
  selectedDate?: string | null;
  /** Shared value for instant crosshair sync between charts */
  sharedSelectedIdx?: SharedValue<number>;
  onDateSelect?: (date: string | null) => void;
  onInteractionChange?: (isInteracting: boolean) => void;
  /** The data is the previous range's, kept on screen while the new range is read. */
  held?: boolean;
  /** The period the plot covers, named in the Show data sheet above the table. */
  periodLabel?: string | undefined;
}

/** The card's one date axis, a label row under this, its last lane. */
const DATE_AXIS_HEIGHT = typography.caption.lineHeight;
// Half a label line above the top tick and below the bottom one, so each centres on its value,
// and the date row under the plot.
const CHART_PADDING = {
  top: typography.caption.lineHeight / 2,
  bottom: typography.caption.lineHeight / 2 + DATE_AXIS_HEIGHT,
} as const;
/** A zone name's width per character in ems, enough for the widest glyphs a name holds. */
const ZONE_LABEL_EMS_PER_CHAR = 0.6;
const ZONE_LABEL_INSET = spacing.xs;
const zoneLabelSize = (zone: FormZone) => {
  // Before the catalogue loads a name reads as nothing, and takes no width.
  const name: string | undefined = formZoneLabel(zone);
  return {
    width: denseExtent(typography.caption.fontSize, (name ?? '').length * ZONE_LABEL_EMS_PER_CHAR),
    height: denseExtent(typography.caption.lineHeight, 1),
  };
};
const signedForm = (n: number) => (n > 0 ? `+${n}` : String(n === 0 ? 0 : n));
// An axis label: a percentage of fitness under the percentage setting, else the signed TSB.
const signedFormValue = (n: number, asPercent: boolean) =>
  asPercent ? formatSignedPercentage(n) : signedForm(n);
const SERIES = { form: (d: FormChartPoint) => d.form };
const xOf = (d: FormChartPoint) => d.x;
const ZONES: FormZone[] = ['transition', 'fresh', 'greyZone', 'optimal', 'highRisk'];

export const FormZoneChart = React.memo(function FormZoneChart({
  data,
  height = chartHeight.glance,
  selectedDate,
  sharedSelectedIdx,
  onDateSelect,
  onInteractionChange,
  held = false,
  periodLabel,
}: FormZoneChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const chartColors = useChartColors();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const onPlotLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    setSize((prev) =>
      prev && prev.width === width && prev.height === h ? prev : { width, height: h }
    );
  }, []);
  const asPercent = useFormPreference((state) => state.formAsPercent) === true;
  const zoneEdges = useFormZoneEdges();
  const bands = useMemo(() => formZoneBands(zoneEdges), [zoneEdges]);

  const chartData = useMemo(() => formChartSeries(data ?? []), [data]);

  // What a screen reader hears and the Show data sheet lists: the form line, day by day.
  const reading = useMemo<ChartReadingSource>(() => {
    const textOf = new Map(chartData.flatMap((d) => (d.form === null ? [] : [[d.form, d.text]])));
    const build = () => {
      const series: SummarySeries = {
        name: t('metrics.form'),
        unit: asPercent ? '%' : undefined,
        points: chartData.map((d) => ({
          label: formatShortDate(d.date),
          key: d.date,
          value: d.form,
        })),
        // The engine's own text for each plotted value.
        format: (v) => textOf.get(v) ?? String(Math.round(v)),
      };
      return {
        summary: seriesSummary(series, t),
        table: withPeriod(seriesTable(series.name, t('charts.column.date'), [series]), periodLabel),
      };
    };
    return { hasRows: chartData.some((d) => Number.isFinite(d.form)), read: build };
  }, [chartData, asPercent, periodLabel, t]);

  const { externalSelectedIdx, handleSelect, handleInteractionChange } =
    useLinkedDateSelection<FormChartPoint>({
      data: chartData,
      selectedDate,
      onDateSelect,
      onInteractionChange,
    });

  const describePoint = useCallback(
    (point: FormChartPoint) => {
      const day = formatShortDate(point.date);
      if (point.text === null)
        return `${day}, ${t('systemSurfaces.spoken.noReading', { label: t('metrics.form') })}`;
      return [
        day,
        `${t('metrics.form')} ${point.text}`,
        ...(point.zone ? [formZoneLabel(point.zone)] : []),
      ].join(', ');
    },
    [t]
  );

  const { gesture, crosshairStyle, syncBounds, syncXCoords, accessibilityProps, scrubIndex } =
    useChartGestures<FormChartPoint>({
      data: chartData,
      accessibilityLabel: t('metrics.form'),
      onSelect: handleSelect,
      onInteractionChange: handleInteractionChange,
      sharedSelectedIdx,
      externalSelectedIdx,
      describePoint,
    });

  // The day this chart's scrub or step holds, else the day the sibling chart pinned.
  const scrubbed =
    scrubIndex >= 0
      ? chartData[scrubIndex]
      : selectedDate
        ? chartData.find((d) => d.date === selectedDate)
        : undefined;

  if (chartData.length === 0) {
    return <EmptyState variant="inline" title={t('fitness.noData')} />;
  }

  const formValues = chartData.flatMap((d) => (d.form === null ? [] : [d.form]));
  const yDomain = formDomain(formValues);
  const [minForm, maxForm] = yDomain;
  // The ends and zero, each on its own value, so zero sits on the zero line.
  // The unit, when form is a percentage, is printed once, on the top label.
  const yTicks = [Math.round(maxForm), 0, Math.round(minForm)].map((value, i) => ({
    value,
    label: i === 0 ? signedFormValue(value, asPercent) : signedForm(value),
  }));

  // Each zone named inside its band where the form line leaves room, in the
  // plot's own pixels so the names sit on the bands the canvas draws.
  const zoneSpots = (() => {
    if (!size) return [];
    const bounds = chartBoundsFor(size.width, size.height, {
      left: 0,
      right: 0,
      ...CHART_PADDING,
    });
    const bandsPx: ZoneBandPx[] = ZONES.flatMap((zone) => {
      const band = bands[zone];
      if (!band) return [];
      return [
        {
          zone,
          top: Math.max(bounds.top, yForValue(band.max, yDomain, bounds)),
          bottom: Math.min(bounds.bottom, yForValue(band.min, yDomain, bounds)),
        },
      ];
    });
    const line = projectRuns(
      chartData,
      xOf,
      SERIES.form,
      dataExtent(chartData, xOf),
      yDomain,
      bounds
    );
    return zoneLabelSpots(
      bandsPx,
      line,
      bounds,
      zoneLabelSize,
      ZONE_LABEL_INSET,
      yForValue(0, yDomain, bounds)
    );
  })();

  return (
    <View style={styles.container}>
      <ChartSurface reading={reading} style={styles.plot} held={held} showDataButton={false}>
        <View style={styles.plotRow}>
          <GestureDetector gesture={gesture}>
            <View
              style={[chartStyles.chartWrapper, { height: plotBoxHeight(height, CHART_PADDING) }]}
              testID="form-chart-surface"
              onLayout={onPlotLayout}
              {...accessibilityProps}
            >
              <ChartCanvas
                data={chartData}
                x={xOf}
                series={SERIES}
                yDomain={yDomain}
                padding={CHART_PADDING}
                gridValues={yTicks.map((tick) => tick.value)}
              >
                {({ points, bounds, xFor, yFor }) => {
                  syncBounds(bounds);
                  // One coordinate per day, including a gap day, so a drag index is a data index.
                  syncXCoords(chartData, (d) => xFor(d.x));
                  return (
                    <>
                      {ZONES.flatMap((zone) => {
                        const band = bands[zone];
                        return band
                          ? [
                              <ZoneBackground
                                key={zone}
                                bounds={bounds}
                                minY={Math.max(bounds.top, yFor(band.max))}
                                maxY={Math.min(bounds.bottom, yFor(band.min))}
                                color={formZoneBandColor(zone, isDark)}
                              />,
                            ]
                          : [];
                      })}
                      <SkiaLine
                        p1={vec(bounds.left, yFor(0))}
                        p2={vec(bounds.right, yFor(0))}
                        color={chartColors.axis}
                        strokeWidth={chartStroke.axis}
                        style="stroke"
                      />
                      <CurveLine points={points.form} color={chartColors.formLine} />
                      <ScrubDot
                        at={
                          scrubbed && scrubbed.form !== null
                            ? { x: xFor(scrubbed.x), y: yFor(scrubbed.form) }
                            : null
                        }
                        color={chartColors.formLine}
                      />
                    </>
                  );
                }}
              </ChartCanvas>

              <View style={StyleSheet.absoluteFill} pointerEvents="none">
                {zoneSpots.map((spot) => (
                  <ChartLabel
                    key={spot.zone}
                    testID={`form-zone-label-${spot.zone}`}
                    style={[styles.zoneLabel, { left: spot.x, top: spot.y }]}
                  >
                    {formZoneLabel(spot.zone)}
                  </ChartLabel>
                ))}
              </View>

              {/* Animated crosshair - runs at native 120Hz using synced point coordinates */}
              <ChartCrosshair style={crosshairStyle} bottomOffset={DATE_AXIS_HEIGHT} />

              <View style={styles.dateAxis} pointerEvents="none" testID="form-chart-date-axis">
                <ChartLabel>{formatShortDate(chartData[0].date)}</ChartLabel>
                <ChartLabel>{formatShortDate(chartData[chartData.length - 1].date)}</ChartLabel>
              </View>
            </View>
          </GestureDetector>
          <YAxisLabels
            ticks={yTicks}
            domain={yDomain}
            padding={CHART_PADDING}
            testID="form-chart-y-axis"
          />
        </View>
      </ChartSurface>
    </View>
  );
});

function ZoneBackground({
  bounds,
  minY,
  maxY,
  color,
}: {
  bounds: { left: number; right: number };
  minY: number;
  maxY: number;
  color: string;
}) {
  const height = maxY - minY;
  if (height <= 0) return null;

  return (
    <Rect
      x={bounds.left}
      y={minY}
      width={bounds.right - bounds.left}
      height={height}
      color={color}
    />
  );
}

const styles = StyleSheet.create({
  container: {},
  // The plot sets its own height, so the surface is sized by it rather than filling.
  plot: {
    flex: 0,
  },
  plotRow: {
    flexDirection: 'row',
  },
  zoneLabel: {
    position: 'absolute',
  },
  dateAxis: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: DATE_AXIS_HEIGHT,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});
