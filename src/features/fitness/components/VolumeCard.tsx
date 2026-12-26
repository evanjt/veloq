import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { Picture, Skia } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { useTranslation } from 'react-i18next';
import { RangeCoverage } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import {
  SPORT_FAMILY_LABELS,
  sportMarkColour,
  type SportFamily,
} from '@/shared/activity/sportCategories';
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
  formatWeekdayName,
  getIntlLocale,
  parseDayString,
} from '@/shared/format/format';
import { formatDecimalTrimmed } from '@/shared/format';
import { ABSENT } from '@/shared/format/absent';
import { formatLocalDate } from '@/shared/time/localDay';
import { addDaysToDay } from '@/shared/time/startDate';
import { CardHeader, ErrorState, ToggleButton } from '@/shared/ui';
import { ChartReadout } from '@/shared/ui/ChartReadout';
import { Txt } from '@/shared/ui/Txt';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { chartHeight, colorWithOpacity, ink, layout, opacity, spacing } from '@/theme';
import { seasonUnit, seasonValueText, type SeasonMetric } from '@/features/stats/light';

import { volumeBarOf, volumeView, type VolumeBar, type VolumeSpan } from '../lib/volumeView';

interface VolumeCardProps {
  /** The span the range at the top names, from the fitness screen read; undefined until it answers. */
  span: VolumeSpan | undefined;
  /** The families chosen on the page, none meaning every sport. */
  chosenFamilies: readonly SportFamily[];
  /** The page's one measure, shared with the year comparison. */
  measure: SeasonMetric;
  onMeasureChange: (measure: SeasonMetric) => void;
  /** The screen's selected day, which a day bar is and a week bar holds. */
  selectedDate: string | null;
  /** The week chosen on this card, its Monday, which the day grid outlines. */
  selectedWeek: string | null;
  /** A day bar chosen by a scrub or a tap, null when the scrub lets go. */
  onDateSelect: (day: string | null) => void;
  /** A week bar chosen by a scrub or a tap, null to clear it. */
  onWeekSelect: (week: string | null) => void;
  /** True while a scrub runs, which holds the page still. */
  onInteractionChange: (active: boolean) => void;
  readError?: unknown;
  onRetry: () => void;
}

const MEASURES: readonly SeasonMetric[] = ['hours', 'distance', 'tss'];
/** Each measure's name, as the year comparison names it. */
const MEASURE_LABELS = {
  hours: 'stats.hours',
  distance: 'activity.distance',
  tss: 'metrics.load',
} as const satisfies Record<SeasonMetric, string>;

export const PLOT_HEIGHT = chartHeight.detail;
/** The strip under the bars the date labels sit in. */
export const LABEL_STRIP = spacing.lg;
/** Room above the tallest bar, so it never touches the top gridline's label. */
export const HEADROOM = spacing.sm;
export const PLOT_PADDING = { top: HEADROOM, bottom: LABEL_STRIP } as const;
/** Steps the value axis is cut into, as on the year comparison. */
export const Y_INTERVALS = 2;
/** The box an x label is centred in under its bar. */
export const X_LABEL_WIDTH = spacing.xxl;
/** Day bars up to this many each carry their weekday. */
const WEEKDAY_LABELS_MAX = 8;
/** Month labels past this many are narrowed to a letter. */
const SHORT_MONTHS_MAX = 6;

/** A figure in the measure with its unit: hours as a duration, distance and load as the year comparison prints them. */
function volumeText(value: number, measure: SeasonMetric, isMetric: boolean): string {
  if (measure === 'hours') return formatDurationHuman(value * 3600);
  return seasonValueText(value, measure, isMetric);
}

/** The centre of each of `count` bars spread over `width`. */
export function barCentres(width: number, count: number): number[] {
  if (width <= 0 || count === 0) return [];
  const slot = width / count;
  return Array.from({ length: count }, (_, i) => slot * i + slot / 2);
}

/** The bars that carry a date label, and the label each carries. */
export function xLabels(bars: readonly { startDay: string }[], days: boolean, locale: string) {
  if (days && bars.length <= WEEKDAY_LABELS_MAX) {
    return bars.map((bar, index) => ({ index, text: formatWeekdayName(bar.startDay, 'short') }));
  }
  if (days) {
    // Every seventh day back from today, so today's bar is always named.
    const last = bars.length - 1;
    return bars
      .map((bar, index) => ({ index, bar }))
      .filter(({ index }) => (last - index) % 7 === 0)
      .map(({ index, bar }) => ({ index, text: formatShortDate(bar.startDay) }));
  }
  const starts = bars
    .map((bar, index) => ({ index, date: parseDayString(bar.startDay) }))
    .filter(({ index, date }) => {
      const before = bars[index - 1];
      return !before || parseDayString(before.startDay).getMonth() !== date.getMonth();
    });
  const month = starts.length > SHORT_MONTHS_MAX ? 'narrow' : 'short';
  return starts.map(({ index, date }) => ({
    index,
    text: date.toLocaleDateString(locale, { month }),
  }));
}

/**
 * Volume over the range at the top: a bar a day for a week or a month, a bar a week beyond, each
 * stacked by sport in the sports' own colours, or the chosen sports' alone. The headline is two
 * fixed cells, the average a bar and the range's total, and a chosen bar's dates and figures take
 * their place. The running bar is drawn in outline, as every chart draws a total still accruing.
 */
export function VolumeCard({
  span,
  chosenFamilies,
  measure,
  onMeasureChange,
  selectedDate,
  selectedWeek,
  onDateSelect,
  onWeekSelect,
  onInteractionChange,
  readError,
  onRetry,
}: VolumeCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const chartColors = useChartColors();
  const locale = getIntlLocale();
  const title = t('fitnessScreen.volume');

  const view = useMemo(
    () => (span ? volumeView(span, chosenFamilies, measure, isMetric) : null),
    [span, chosenFamilies, measure, isMetric]
  );
  const bars = useMemo(() => view?.bars ?? [], [view]);
  const days = view?.days ?? true;

  const [width, setWidth] = useState(0);
  const onPlotLayout = useCallback((event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  }, []);
  const centres = useMemo(() => barCentres(width, bars.length), [width, bars.length]);
  const barWidth = useMemo(() => barWidthFor(centres, width), [centres, width]);

  const barDates = useCallback(
    (bar: VolumeBar) =>
      days
        ? formatShortDateWithWeekday(bar.startDay)
        : t('stats.calendarRange', {
            start: formatShortDate(bar.startDay),
            end: formatShortDate(addDaysToDay(bar.startDay, 6)),
          }),
    [days, t]
  );
  const valueText = useCallback(
    (value: number) => volumeText(value, measure, isMetric),
    [measure, isMetric]
  );

  // A day bar is the screen's selected day; a week bar is this card's week, else the one holding
  // the screen's day.
  const selected = days
    ? volumeBarOf(bars, selectedDate, true)
    : volumeBarOf(bars, selectedWeek ?? selectedDate, false);
  const selectedBar = selected >= 0 ? bars[selected] : undefined;

  const handleSelect = useCallback(
    (bar: VolumeBar) => (days ? onDateSelect(bar.startDay) : onWeekSelect(bar.startDay)),
    [days, onDateSelect, onWeekSelect]
  );
  const handleInteraction = useCallback(
    (active: boolean) => {
      onInteractionChange(active);
      if (active) return;
      if (days) onDateSelect(null);
      else onWeekSelect(null);
    },
    [days, onInteractionChange, onDateSelect, onWeekSelect]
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
    (bar: VolumeBar) =>
      composeAccessibilityLabel(
        barDates(bar),
        valueText(bar.value),
        t('stats.activitiesCount', { count: bar.count })
      ),
    [barDates, valueText, t]
  );

  // The bars are scaled to the round top of the axis, so each gridline is the value its label names.
  const highestValue = view && view.highest !== null ? (bars[view.highest]?.value ?? 0) : 0;
  const yScale = useMemo(() => niceScale([0, highestValue], Y_INTERVALS), [highestValue]);
  const axisMax = yScale.domain[1];
  const unit = seasonUnit(measure, isMetric);
  const yTicks = yScale.ticks.map((value, i) => ({
    value,
    label:
      i === yScale.ticks.length - 1
        ? `${formatDecimalTrimmed(value, 1)} ${unit}`.trim()
        : formatDecimalTrimmed(value, 1),
  }));

  const families = useMemo(() => {
    const seen = new Set<SportFamily>();
    for (const bar of bars) for (const segment of bar.segments) seen.add(segment.family);
    return [...seen];
  }, [bars]);
  const firstBar = bars[0];
  const lastBar = bars[bars.length - 1];
  // The range ends today, inside the running bar.
  const today = formatLocalDate(new Date());
  const period =
    firstBar && lastBar
      ? t('stats.calendarRange', {
          start: formatShortDate(firstBar.startDay),
          end: formatShortDate(
            days
              ? lastBar.startDay
              : ([addDaysToDay(lastBar.startDay, 6), today].sort()[0] ?? today)
          ),
        })
      : undefined;
  const reading = useMemo(() => {
    const titled = `${title}, ${t(MEASURE_LABELS[measure])}`;
    const lane = (name: string, pick: (bar: VolumeBar) => number): SummarySeries => ({
      name,
      unit: unit || undefined,
      points: bars.map((bar) => ({ label: barDates(bar), key: bar.startDay, value: pick(bar) })),
      format: valueText,
    });
    const lanes = families.map((family) =>
      lane(
        t(SPORT_FAMILY_LABELS[family]),
        (bar) => bar.segments.find((segment) => segment.family === family)?.value ?? 0
      )
    );
    if (lanes.length !== 1)
      lanes.push(lane(t('fitnessScreen.volumeCard.total'), (bar) => bar.value));
    const column = days ? t('charts.column.date') : t('fitnessScreen.volumeCard.week');
    const table = withPeriod(seriesTable(titled, column, lanes), period);
    const high = view && view.highest !== null ? bars[view.highest] : undefined;
    if (!view || !high || !firstBar) {
      return { summary: t('charts.summary.empty', { name: titled }), table };
    }
    const per = days ? t('fitnessScreen.volumeCard.perDay') : t('fitnessScreen.volumeCard.perWeek');
    const parts = {
      title: titled,
      period: period ?? '',
      total: valueText(view.total),
      highest: valueText(high.value),
      when: barDates(high),
    };
    const summary =
      view.average === null
        ? t('fitnessScreen.volumeCard.summaryNoAverage', parts)
        : t('fitnessScreen.volumeCard.summary', {
            ...parts,
            average: `${valueText(view.average)} ${per}`,
          });
    return { summary, table };
  }, [title, t, measure, unit, bars, barDates, valueText, families, days, period, view, firstBar]);

  const { gesture, syncXCoords, accessibilityProps } = useChartGestures({
    data: bars,
    accessibilityLabel: title,
    onSelect: handleSelect,
    onInteractionChange: handleInteraction,
    describePoint: describeBar,
    resolveTapIndex,
    enabled: !view?.noDistance,
  });
  useEffect(() => {
    syncXCoords(centres, (x) => x);
  }, [centres, syncXCoords]);

  const picture = useMemo(() => {
    if (width === 0 || !view || view.noDistance || axisMax <= 0) return null;
    const bottom = PLOT_HEIGHT - LABEL_STRIP;
    const rise = bottom - HEADROOM;
    const recorder = Skia.PictureRecorder();
    const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, PLOT_HEIGHT));

    const gridPaint = Skia.Paint();
    gridPaint.setAntiAlias(true);
    gridPaint.setColor(Skia.Color(chartColors.grid));
    gridPaint.setStrokeWidth(StyleSheet.hairlineWidth);
    for (const tick of yScale.ticks) {
      const y = bottom - (tick / axisMax) * rise;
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
      for (const segment of bar.segments) {
        const height = (segment.value / axisMax) * rise;
        paint.setColor(Skia.Color(sportMarkColour(segment.family, isDark)));
        paint.setAlphaf(alpha);
        drawChartBar(canvas, paint, {
          x,
          from: base,
          to: base - height,
          width: barWidth,
          outline: bar.partial,
        });
        base -= height;
      }
    });
    return recorder.finishRecordingAsPicture();
  }, [width, view, axisMax, yScale, chartColors.grid, centres, selected, barWidth, bars, isDark]);

  const labels = useMemo(() => xLabels(bars, days, locale), [bars, days, locale]);

  const average = view?.average ?? null;
  const readout = selectedBar
    ? [
        {
          key: 'figure',
          label: barDates(selectedBar),
          value: valueText(selectedBar.value),
          testID: 'volume-headline-figure',
        },
        {
          key: 'count',
          label: t('charts.column.activities'),
          value: String(selectedBar.count),
          testID: 'volume-headline-count',
        },
      ]
    : [
        {
          key: 'figure',
          label: days
            ? t('fitnessScreen.volumeCard.perDay')
            : t('fitnessScreen.volumeCard.perWeek'),
          value: average === null ? ABSENT : valueText(average),
          testID: 'volume-headline-figure',
        },
        {
          key: 'count',
          label: t('fitnessScreen.volumeCard.total'),
          value: view ? valueText(view.total) : ABSENT,
          testID: 'volume-headline-count',
        },
      ];

  const header = (
    <CardHeader
      title={title}
      accessory={
        <View style={styles.measures}>
          {MEASURES.map((m) => (
            <ToggleButton
              key={m}
              testID={`volume-measure-${m}`}
              label={t(MEASURE_LABELS[m])}
              selected={measure === m}
              onPress={() => onMeasureChange(m)}
            />
          ))}
        </View>
      }
    />
  );

  if (readError != null) {
    return (
      <View testID="volume-card">
        {header}
        <ErrorState variant="inline" error={readError} onRetry={onRetry} testID="volume-failed" />
      </View>
    );
  }

  // A plot with nothing in it keeps its height and says why, so a choice never moves the page.
  const noDistanceSport = chosenFamilies[0];
  const emptyText = view?.noDistance
    ? t('fitnessScreen.volumeCard.noDistance', {
        sport: noDistanceSport ? t(SPORT_FAMILY_LABELS[noDistanceSport]) : '',
      })
    : view && view.highest === null
      ? span?.coverage === RangeCoverage.NotFetched
        ? t('stats.rangeNotDownloaded')
        : t('fitnessScreen.volumeCard.empty')
      : null;

  return (
    <View testID="volume-card">
      {header}
      <ChartReadout items={readout} align="spread" testID="volume-headline" />
      <ChartSurface summary={reading.summary} table={reading.table} testID="volume-chart">
        <View style={styles.plotRow}>
          {emptyText === null ? (
            <YAxisLabels
              ticks={yTicks}
              domain={yScale.domain}
              padding={PLOT_PADDING}
              testID="volume-y-axis"
            />
          ) : null}
          <GestureDetector gesture={gesture}>
            <View
              style={styles.plot}
              onLayout={onPlotLayout}
              testID="volume-plot"
              {...accessibilityProps}
            >
              {picture ? (
                <Canvas style={styles.canvas}>
                  <Picture picture={picture} />
                </Canvas>
              ) : null}
              {emptyText !== null ? (
                <View style={styles.empty} pointerEvents="none">
                  <Txt testID="volume-empty" role="caption" tone="secondary" numberOfLines={2}>
                    {emptyText}
                  </Txt>
                </View>
              ) : (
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
              )}
            </View>
          </GestureDetector>
        </View>
      </ChartSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  measures: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  plotRow: {
    flexDirection: 'row',
    height: PLOT_HEIGHT,
  },
  plot: {
    flex: 1,
  },
  canvas: {
    width: '100%',
    height: PLOT_HEIGHT,
  },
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
  label: {
    position: 'absolute',
    width: X_LABEL_WIDTH,
    textAlign: 'center',
  },
});
