import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { Picture, Skia } from '@shopify/react-native-skia';
import { useTranslation } from 'react-i18next';

import { Canvas } from '@/shared/ui/SkiaCanvas';
import { useTheme } from '@/shared/app';
import {
  ChartSurface,
  barWidthFor,
  drawChartBar,
  niceScale,
  seriesTable,
  useChartColors,
  useChartGestures,
  withPeriod,
  YAxisLabels,
  type SummarySeries,
} from '@/shared/charts';
import { ChartLabel } from '@/shared/charts/ChartLabel';
import {
  formatDurationHuman,
  formatShortDate,
  formatShortDateWithWeekday,
  getIntlLocale,
} from '@/shared/format/format';
import { formatDecimalTrimmed } from '@/shared/format';
import { addDaysToDay } from '@/shared/time/startDate';
import { Txt } from '@/shared/ui/Txt';
import { colorWithOpacity, ink, layout, opacity, spacing, zoneColour } from '@/theme';

import { seasonUnit } from '@/features/stats/light';
import type { ZoneSeriesBar } from '../hooks/useZoneDistribution';
import {
  HEADROOM,
  LABEL_STRIP,
  PLOT_HEIGHT,
  PLOT_PADDING,
  X_LABEL_WIDTH,
  Y_INTERVALS,
  barCentres,
  xLabels,
} from './VolumeCard';

interface ZoneTimeBarsProps {
  title: string;
  /** One bar for each volume bar, in its order. */
  bars: readonly ZoneSeriesBar[];
  /** Day bars rather than week bars. */
  days: boolean;
  /** The bar chosen, -1 for none. */
  selected: number;
  onSelect: (index: number) => void;
  onInteractionChange: (active: boolean) => void;
  testID?: string;
}

const HOUR = 3600;

/** The sum of a bar's zones. */
const totalOf = (bar: ZoneSeriesBar) => bar.seconds.reduce((sum, value) => sum + value, 0);

/**
 * Time in each zone as a stacked bar per volume bar, in the zone colours. It takes the volume
 * card's plot geometry, so each bar sits under the volume bar of the same day or week.
 */
export function ZoneTimeBars({
  title,
  bars,
  days,
  selected,
  onSelect,
  onInteractionChange,
  testID,
}: ZoneTimeBarsProps): ReactNode {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const chartColors = useChartColors();
  const locale = getIntlLocale();

  const [width, setWidth] = useState(0);
  const onPlotLayout = useCallback((event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  }, []);
  const centres = useMemo(() => barCentres(width, bars.length), [width, bars.length]);
  const barWidth = useMemo(() => barWidthFor(centres, width), [centres, width]);

  const highest = useMemo(() => bars.reduce((max, bar) => Math.max(max, totalOf(bar)), 0), [bars]);
  const yScale = useMemo(() => niceScale([0, highest / HOUR], Y_INTERVALS), [highest]);
  const axisMax = yScale.domain[1] * HOUR;
  const yTicks = yScale.ticks.map((value, i) => ({
    value,
    label:
      i === yScale.ticks.length - 1
        ? `${formatDecimalTrimmed(value, 1)} ${seasonUnit('hours', true)}`.trim()
        : formatDecimalTrimmed(value, 1),
  }));

  const barDates = useCallback(
    (bar: ZoneSeriesBar) =>
      days
        ? formatShortDateWithWeekday(bar.startDay)
        : t('stats.calendarRange', {
            start: formatShortDate(bar.startDay),
            end: formatShortDate(addDaysToDay(bar.startDay, 6)),
          }),
    [days, t]
  );

  const handleSelect = useCallback(
    (bar: ZoneSeriesBar) => onSelect(bars.indexOf(bar)),
    [bars, onSelect]
  );
  const handleInteraction = useCallback(
    (active: boolean) => {
      onInteractionChange(active);
      if (!active) onSelect(-1);
    },
    [onInteractionChange, onSelect]
  );
  const resolveTapIndex = useCallback(
    (x: number) => {
      if (centres.length === 0) return -1;
      const slot = width / centres.length;
      return Math.max(0, Math.min(centres.length - 1, Math.floor(x / slot)));
    },
    [centres, width]
  );
  const describeBar = useCallback(
    (bar: ZoneSeriesBar) => `${barDates(bar)}, ${formatDurationHuman(totalOf(bar))}`,
    [barDates]
  );

  const { gesture, syncXCoords, accessibilityProps } = useChartGestures({
    data: bars as ZoneSeriesBar[],
    accessibilityLabel: title,
    onSelect: handleSelect,
    onInteractionChange: handleInteraction,
    describePoint: describeBar,
    resolveTapIndex,
    enabled: bars.length > 0,
  });
  useEffect(() => {
    syncXCoords(centres, (x) => x);
  }, [centres, syncXCoords]);

  const picture = useMemo(() => {
    if (width === 0 || axisMax <= 0) return null;
    const bottom = PLOT_HEIGHT - LABEL_STRIP;
    const rise = bottom - HEADROOM;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, PLOT_HEIGHT));

    const gridPaint = Skia.Paint();
    gridPaint.setAntiAlias(true);
    gridPaint.setColor(Skia.Color(chartColors.grid));
    gridPaint.setStrokeWidth(StyleSheet.hairlineWidth);
    for (const tick of yScale.ticks) {
      const y = bottom - ((tick * HOUR) / axisMax) * rise;
      canvas.drawLine(0, y, width, y, gridPaint);
    }

    const centre = centres[selected];
    if (centre !== undefined) {
      const band = Skia.Paint();
      band.setAntiAlias(true);
      band.setColor(
        Skia.Color(
          isDark
            ? colorWithOpacity(ink.white, opacity.tint2)
            : colorWithOpacity(ink.black, opacity.tint1)
        )
      );
      const reach = barWidth / 2 + spacing.xxs;
      canvas.drawRRect(
        Skia.RRectXY(
          Skia.XYWHRect(centre - reach, 0, 2 * reach, PLOT_HEIGHT),
          layout.borderRadiusXs,
          layout.borderRadiusXs
        ),
        band
      );
    }

    const paint = Skia.Paint();
    paint.setAntiAlias(true);
    bars.forEach((bar, index) => {
      const x = centres[index];
      if (x === undefined) return;
      const alpha = selected >= 0 && index !== selected ? opacity.dim : 1;
      let base = bottom;
      bar.seconds.forEach((seconds, zone) => {
        if (seconds <= 0) return;
        const height = (seconds / axisMax) * rise;
        paint.setColor(Skia.Color(zoneColour(zone + 1, isDark)));
        paint.setAlphaf(alpha);
        drawChartBar(canvas, paint, { x, from: base, to: base - height, width: barWidth });
        base -= height;
      });
    });
    return recorder.finishRecordingAsPicture();
  }, [width, axisMax, yScale, chartColors.grid, centres, selected, barWidth, bars, isDark]);

  // The same dated labels as the volume bars, which hold the same days.
  const labels = useMemo(() => xLabels(bars, days, locale), [bars, days, locale]);

  const reading = useMemo(() => {
    const zones = Math.max(0, ...bars.map((bar) => bar.seconds.length));
    const lanes: SummarySeries[] = Array.from({ length: zones }, (_, zone) => ({
      name: `Z${zone + 1}`,
      points: bars.map((bar) => ({
        label: barDates(bar),
        key: bar.startDay,
        value: bar.seconds[zone] ?? 0,
      })),
      format: (value: number) => formatDurationHuman(value),
    }));
    const first = bars[0];
    const last = bars[bars.length - 1];
    const period =
      first && last
        ? t('stats.calendarRange', {
            start: formatShortDate(first.startDay),
            end: formatShortDate(days ? last.startDay : addDaysToDay(last.startDay, 6)),
          })
        : undefined;
    const column = days ? t('charts.column.date') : t('fitnessScreen.volumeCard.week');
    return {
      summary: t('charts.summary.empty', { name: title }),
      table: withPeriod(seriesTable(title, column, lanes), period),
    };
  }, [bars, barDates, days, t, title]);

  return (
    <ChartSurface summary={reading.summary} table={reading.table} testID={testID}>
      <View style={styles.plotRow}>
        <YAxisLabels ticks={yTicks} domain={yScale.domain} padding={PLOT_PADDING} />
        <GestureDetector gesture={gesture}>
          <View
            style={styles.plot}
            onLayout={onPlotLayout}
            testID={testID ? `${testID}-plot` : undefined}
            {...accessibilityProps}
          >
            {picture ? (
              <Canvas style={styles.canvas}>
                <Picture picture={picture} />
              </Canvas>
            ) : null}
            <View style={styles.labels} pointerEvents="none">
              {labels.map(({ index, text }) => {
                const x = centres[index];
                if (x === undefined) return null;
                return (
                  <ChartLabel
                    key={index}
                    numberOfLines={1}
                    style={[styles.label, { left: x - X_LABEL_WIDTH / 2 }]}
                  >
                    {text}
                  </ChartLabel>
                );
              })}
            </View>
            {axisMax <= 0 ? (
              <View style={styles.empty} pointerEvents="none">
                <Txt role="caption" tone="secondary" numberOfLines={2}>
                  {t('fitnessScreen.volumeCard.empty')}
                </Txt>
              </View>
            ) : null}
          </View>
        </GestureDetector>
      </View>
    </ChartSurface>
  );
}

const styles = StyleSheet.create({
  plotRow: { flexDirection: 'row', height: PLOT_HEIGHT },
  plot: { flex: 1 },
  canvas: { width: '100%', height: PLOT_HEIGHT },
  empty: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  labels: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: LABEL_STRIP,
    justifyContent: 'center',
  },
  label: { position: 'absolute', width: X_LABEL_WIDTH, textAlign: 'center' },
});
