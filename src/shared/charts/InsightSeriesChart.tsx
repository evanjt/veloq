import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { ChartKey } from './ChartKey';
import { CurveChart, type FurtherSeries } from './CurveChart';
import { CardHeader } from '@/shared/ui/CardHeader';
import { Stack, Txt } from '@/shared/ui';
import type { AccessibleAction } from '@/shared/ui/accessibleActions';
import { formatEpochDayUtc } from '@/shared/format/format';
import { chartStyles, spacing } from '@/theme';
import { useMeasuredWidth } from './useMeasuredWidth';
import {
  seriesChartHeight,
  seriesChartModel,
  type SeriesDatum,
  type SeriesSample,
} from './seriesChart';

/** A series drawn beside the first, such as a week's second total. */
export interface InsightFurtherSeries {
  label: string;
  samples: readonly SeriesSample[];
  color: string;
}

interface InsightSeriesChartProps {
  samples: readonly SeriesSample[];
  /** Names the series, and so the value axis. */
  title: string;
  color: string;
  /**
   * Series drawn beside the first, read at the same positions in their
   * arrays. With any, a key names each series by its label, the first by
   * `label`.
   */
  others?: readonly InsightFurtherSeries[];
  /** The first series' name in the key, when there are others. Defaults to `title`. */
  label?: string;
  /**
   * Prints a value with its unit, on the ticks and in the readout. `decimals`
   * is what tells neighbouring values apart over this series' range.
   */
  formatValue: (value: number, decimals: number) => string;
  /**
   * Draw the lowest value at the top, for a time where lower is better. A
   * caption under the plot says so; an upright chart needs none, as its
   * ticks already say up is more.
   */
  invert?: boolean;
  /** What the caption under an inverted plot says, when it is not about a time. */
  invertNote?: string;
  /** Mark the value axis on samples' own values, for text the engine sent per sample. */
  marksOnSamples?: boolean;
  /** A dot on every sample, for a series of discrete efforts. */
  pointColor?: string;
  /** Draw the line between samples. Off for separate efforts, which draw as dots alone. */
  joined?: boolean;
  /** The record's gold ring or the reticle on the sample at this index in `samples`. */
  marker?: { index: number; kind: 'record' | 'this' } | null;
  /** Shown at the title's trailing edge, such as a glyph for the series' verdict. */
  accessory?: React.ReactNode;
  /** Set beside the title text, such as an info button for how the series is worked out. */
  titleAccessory?: React.ReactNode;
  /** One bar per sample from zero, for totals over a period. */
  bars?: boolean;
  /** The window the claim was read over, shaded behind the series, in epoch seconds. */
  band?: { from: number; to: number } | undefined;
  /** A level held over a span of dates, such as a block's mean, drawn as a segment. */
  levels?: readonly { from: number; to: number; value: number }[];
  /** Fills under the line. Off for a bare line over a domain that excludes zero. */
  area?: boolean;
  /** What the chart offers a screen reader beside stepping its samples. */
  actions?: readonly AccessibleAction[];
  /** The dates the axis spans at least, so charts stacked over one time axis line up. */
  xRange?: { from: number; to: number } | undefined;
  /**
   * A line under the newest value in the readout, such as a change over the series, already
   * formatted.
   */
  changeNote?: string | undefined;
  /**
   * Draws the title row above the plot. Off where the card the chart sits in already
   * titles it: `title` then still names the reading and the key, and the readout takes
   * a row of its own.
   */
  titled?: boolean;
}

/** Engine dates are wall-clock stamps stored as UTC, so the day is read in UTC. */
const formatDate = formatEpochDayUtc;

/** An estimate of one printed character of a value label. */
const VALUE_LABEL_CHAR_WIDTH = spacing.sm;

const NO_OTHERS: readonly InsightFurtherSeries[] = [];

/**
 * An insight's history on the shared scrubbable chart: the series name, value
 * ticks in the series' unit, date ticks, and a readout of the newest sample
 * until a scrub picks another.
 */
export const InsightSeriesChart = React.memo(function InsightSeriesChart({
  samples,
  title,
  color,
  others = NO_OTHERS,
  label,
  formatValue,
  invert = false,
  invertNote,
  marksOnSamples = false,
  pointColor,
  joined = true,
  marker,
  accessory,
  titleAccessory,
  bars = false,
  band,
  levels,
  area = true,
  actions,
  xRange,
  changeNote,
  titled = true,
}: InsightSeriesChartProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [selected, setSelected] = useState<SeriesDatum | null>(null);

  const otherSamples = useMemo(() => others.map((other) => other.samples), [others]);
  const { width: plotWidth, onLayout } = useMeasuredWidth();
  const model = useMemo(() => {
    const options = {
      formatDate,
      invert,
      fromZero: bars,
      marksOnSamples,
      others: otherSamples,
      xRange,
    };
    const base = seriesChartModel(samples, options);
    // Separate efforts start clear of the widest value label, which would sit over a dot at
    // the plot's left edge.
    if (!base || joined || plotWidth <= 0) return base;
    const widest = Math.max(
      0,
      ...(base.yMarks ?? []).map((mark) => formatValue(mark, base.decimals).length)
    );
    return seriesChartModel(samples, {
      ...options,
      clearLeft: { plotWidth, labelWidth: widest * VALUE_LABEL_CHAR_WIDTH },
    });
  }, [samples, invert, bars, marksOnSamples, otherSamples, xRange, joined, plotWidth, formatValue]);
  const further = useMemo<FurtherSeries<SeriesDatum>[]>(
    () => others.map((other, i) => ({ y: (d: SeriesDatum) => d.others[i], color: other.color })),
    [others]
  );
  const decimals = model?.decimals ?? 0;
  const formatY = useCallback(
    (value: number) => formatValue(value, decimals),
    [formatValue, decimals]
  );
  // An undated series is placed by its order, so its rows are numbered rather than dated.
  const dated = model?.data[0]?.date != null;
  const reading = useMemo(
    () => ({
      title,
      xHeader: dated ? t('charts.column.date') : '#',
      formatX: dated ? formatDate : (x: number) => String(x + 1),
      lowerIsBetter: invert,
      shape: 'series' as const,
    }),
    [title, dated, invert, t]
  );
  const onInteractionChange = useCallback((active: boolean) => {
    if (!active) setSelected(null);
  }, []);

  const markerAt = useMemo(() => {
    if (!marker || !model) return null;
    const at = model.data.findIndex((d) => d.index === marker.index);
    return at >= 0 ? { index: at, kind: marker.kind } : null;
  }, [marker, model]);

  // An undated series is placed by its order, so a window of dates has nowhere to go.
  const shaded = band && dated ? band : null;

  const shown = selected ?? model?.data.at(-1);
  if (!model || !shown) return null;

  const readout = (
    <Stack row gap="xs">
      {accessory}
      <View style={styles.readout}>
        <Txt role="bodyCompactBold" testID="insight-series-readout-value">
          {[shown.value, ...shown.others]
            .map((value) => (value == null ? '–' : formatValue(value, decimals)))
            .join(' · ')}
        </Txt>
        {shown.date != null ? (
          <Txt role="micro" tone="secondary" testID="insight-series-readout-date">
            {formatDate(shown.date)}
          </Txt>
        ) : null}
        {changeNote ? (
          <Txt role="micro" tone="secondary" testID="insight-series-change">
            {changeNote}
          </Txt>
        ) : null}
      </View>
    </Stack>
  );

  return (
    <View onLayout={onLayout}>
      {titled ? (
        <CardHeader title={title} accessory={readout} titleAccessory={titleAccessory} />
      ) : (
        <View style={styles.untitledRow}>{readout}</View>
      )}
      <View style={{ height: seriesChartHeight(model.data.length) }}>
        <CurveChart
          testID="insight-series-chart"
          topAxisTestID="insight-series-axis-top"
          data={model.data}
          others={further}
          xDomain={model.xDomain}
          yDomain={model.yDomain}
          {...(model.yMarks ? { yMarks: model.yMarks } : {})}
          xLabels={model.xLabels}
          formatY={formatY}
          reading={reading}
          color={color}
          curve="linear"
          area={joined ? area : false}
          joined={joined}
          bars={bars}
          marker={markerAt}
          band={shaded}
          {...(levels && dated ? { levels } : {})}
          {...(pointColor !== undefined && { pointColor })}
          referenceLine={null}
          describePoint={(d) => {
            const values =
              others.length > 0
                ? [
                    `${label ?? title} ${formatValue(d.value, decimals)}`,
                    ...others.map((other, i) => {
                      const value = d.others[i];
                      return value == null
                        ? null
                        : `${other.label} ${formatValue(value, decimals)}`;
                    }),
                  ]
                    .filter((part) => part !== null)
                    .join(', ')
                : formatValue(d.value, decimals);
            return d.date != null ? `${formatDate(d.date)}, ${values}` : values;
          }}
          onSelect={setSelected}
          onInteractionChange={onInteractionChange}
          {...(actions ? { actions } : {})}
        />
      </View>
      {invert ? (
        <Text
          testID="insight-series-caption"
          style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark]}
        >
          {invertNote ?? t('charts.fasterIsUp')}
        </Text>
      ) : null}
      {others.length > 0 ? (
        <ChartKey
          testID="insight-series-key"
          isDark={isDark}
          style={styles.key}
          entries={[{ label: label ?? title, color }, ...others].map((entry) => ({
            kind: 'dot' as const,
            color: entry.color,
            label: entry.label,
          }))}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  untitledRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: spacing.sm,
  },
  readout: {
    alignItems: 'flex-end',
  },
  key: {
    marginTop: spacing.xs,
  },
});
