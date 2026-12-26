/**
 * The small trend at the end of an insight row, for a type whose shape answers
 * the card's question faster than its number.
 *
 * A fixed strip that never stretches. Every row that plots a series draws a
 * line: a timeline of efforts is a line through them in date order, spaced
 * evenly so several on one day never stack, drawn faster up, with the marked
 * one a dot in the category colour; a sparkline is a line with the marked
 * span in colour and its latest reading dotted; weekly bars stand on zero with
 * the compared week in colour and a running week in outline, or solid when it
 * is too short to hold one, since its total is only the days so far. Nothing
 * in the strip is translucent: context marks are a solid colour that holds
 * 3:1 on the card, quieter by size and not by paleness. It
 * prints no scale and no dates and is no press target of its own: the row
 * opens the sheet, which draws the same history labelled.
 */

import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Circle, Path } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';

import {
  ChartBar,
  chartStroke,
  dotDisks,
  groupedBarCentre,
  groupedBarWidth,
  LINE_CAP,
  LINE_JOIN,
  polylineSvgPath,
} from '@/shared/charts';
import { ComponentErrorBoundary } from '@/shared/ui';
import { chartStyles, colourTokens, spacing } from '@/theme';
import { historyRange } from '../lib/sparkline';
import { historyIsEfforts } from '../types';
import type { HistoryMark, HistorySeries, InsightHistory, SeriesPoint } from '../types';

/** The strip the trend is drawn in, the same on every row. */
const TREND_WIDTH = spacing.xxl + spacing.sm;
/** Under the 36 dp a two line row's text already takes, so no row grows. */
const TREND_HEIGHT = spacing.lg + spacing.sm;
const BOX = { width: TREND_WIDTH, height: TREND_HEIGHT };

/** Room for the ringed dot at the strip's edges without clipping it. */
const INSET = dotDisks().ring;
/** A running week shorter than this cannot hold an outline, so it draws solid. */
const MIN_OUTLINE_HEIGHT = chartStroke.ring * 4;
/** The height of a solid bar standing in for a running week too short to outline. */
const MIN_SOLID_HEIGHT = chartStroke.ring * 2;

interface Palette {
  mark: string;
  markSecond: string;
  muted: string;
}

type SeriesHistory = Extract<InsightHistory, { series: HistorySeries[] }>;

function isMarked(date: number, mark: HistoryMark | undefined): boolean {
  if (!mark) return false;
  return 'date' in mark ? date === mark.date : date >= mark.from && date <= mark.to;
}

/** How far down the drawable height a value sits, between the range's top and bottom edge. */
function downFrom(range: { top: number; bottom: number }, value: number): number {
  return (range.top - value) / (range.top - range.bottom || 1);
}

/** A dated series into the strip: dates across, values between the range's top and bottom. */
function placeSeries(
  points: SeriesPoint[],
  kind: 'timeline' | 'sparkline',
  evenly: boolean,
  inverted: boolean
) {
  const first = points[0];
  if (!first) return [];
  const firstDate = points.reduce((lowest, p) => Math.min(lowest, p.date), first.date);
  const lastDate = points.reduce((highest, p) => Math.max(highest, p.date), first.date);
  const dateSpan = lastDate - firstDate;
  const range = historyRange(
    kind,
    points.map((p) => p.value),
    inverted
  );
  const w = TREND_WIDTH - INSET * 2;
  const h = TREND_HEIGHT - INSET * 2;
  return points.map((point, index) => {
    const along =
      dateSpan > 0 && !evenly
        ? (point.date - firstDate) / dateSpan
        : points.length > 1
          ? index / (points.length - 1)
          : 0.5;
    return {
      x: INSET + along * w,
      y: INSET + downFrom(range, point.value) * h,
      date: point.date,
    };
  });
}

function SeriesDrawing({
  kind,
  efforts,
  inverted,
  series,
  mark,
  palette,
}: {
  kind: 'timeline' | 'sparkline';
  efforts: boolean;
  inverted: boolean;
  series: HistorySeries;
  mark: HistoryMark | undefined;
  palette: Palette;
}) {
  const placed = useMemo(() => {
    const ordered = efforts ? [...series.points].sort((a, b) => a.date - b.date) : series.points;
    return placeSeries(ordered, kind, efforts, inverted);
  }, [series.points, kind, efforts, inverted]);
  const span = mark && 'from' in mark ? placed.filter((p) => isMarked(p.date, mark)) : [];
  const best = placed.reduce<(typeof placed)[number] | undefined>(
    (top, p) => (!top || p.y < top.y ? p : top),
    undefined
  );
  // A timeline with no named effort rings its best, the point drawn highest.
  const marked =
    kind === 'timeline'
      ? (placed.find((p) => isMarked(p.date, mark)) ?? (mark ? undefined : best))
      : placed[placed.length - 1];

  return (
    <>
      <Path
        path={polylineSvgPath(placed)}
        style="stroke"
        strokeWidth={chartStroke.series}
        strokeJoin={LINE_JOIN}
        strokeCap={LINE_CAP}
        color={palette.muted}
      />
      {span.length > 1 ? (
        <Path
          path={polylineSvgPath(span)}
          style="stroke"
          strokeWidth={chartStroke.series}
          strokeJoin={LINE_JOIN}
          strokeCap={LINE_CAP}
          color={palette.mark}
        />
      ) : null}
      {marked ? (
        <Circle cx={marked.x} cy={marked.y} r={dotDisks().ring} color={palette.mark} />
      ) : null}
    </>
  );
}

/** Weekly bars from zero, one slot per week and one bar per series in it. */
function BarsDrawing({
  series,
  mark,
  palette,
}: {
  series: HistorySeries[];
  mark: HistoryMark | undefined;
  palette: Palette;
}) {
  const weeks = series[0]?.points ?? [];
  const range = historyRange(
    'bars',
    series.flatMap((s) => s.points.map((p) => p.value))
  );
  const span = range.top - range.bottom || 1;
  const h = TREND_HEIGHT - INSET * 2;
  const zeroY = INSET + downFrom(range, 0) * h;
  const slot = (TREND_WIDTH - INSET * 2) / Math.max(weeks.length, 1);
  const barWidth = groupedBarWidth(slot, series.length);

  return (
    <>
      {series.flatMap((s, seriesIndex) =>
        s.points.map((point, weekIndex) => {
          const marked = isMarked(point.date, mark);
          const length = (Math.abs(point.value) / span) * h;
          const solidShort = point.partial === true && length < MIN_OUTLINE_HEIGHT;
          const drawn = solidShort ? MIN_SOLID_HEIGHT : length;
          return (
            <ChartBar
              key={`${seriesIndex}-${weekIndex}`}
              x={groupedBarCentre(
                INSET + (weekIndex + 0.5) * slot,
                barWidth,
                series.length,
                seriesIndex
              )}
              from={zeroY}
              to={point.value >= 0 ? zeroY - drawn : zeroY + drawn}
              width={barWidth}
              color={
                marked ? (seriesIndex === 0 ? palette.mark : palette.markSecond) : palette.muted
              }
              outline={point.partial === true && !solidShort}
            />
          );
        })
      )}
    </>
  );
}

/** The history a row can draw: a dated series with at least two points. */
export function rowTrendHistory(history: InsightHistory | undefined): SeriesHistory | null {
  if (!history || !('series' in history)) return null;
  return (history.series[0]?.points.length ?? 0) >= 2 ? history : null;
}

interface InsightRowTrendProps {
  history: SeriesHistory;
  color: string;
  isDark: boolean;
}

export const InsightRowTrend = React.memo(function InsightRowTrend({
  history,
  color,
  isDark,
}: InsightRowTrendProps) {
  const tokens = colourTokens[isDark ? 'dark' : 'light'];
  const palette: Palette = {
    mark: color,
    markSecond: tokens['chart-axis'],
    muted: tokens['chart-muted'],
  };
  const first = history.series[0];

  return (
    <View testID="insight-row-trend" style={[styles.strip, chartStyles.plotDirection]}>
      <ComponentErrorBoundary part="chart" height={TREND_HEIGHT}>
        <Canvas style={BOX}>
          {history.kind === 'bars' ? (
            <BarsDrawing series={history.series} mark={history.mark} palette={palette} />
          ) : first ? (
            <SeriesDrawing
              kind={history.kind}
              efforts={historyIsEfforts(history)}
              inverted={history.inverted === true}
              series={first}
              mark={history.mark}
              palette={palette}
            />
          ) : null}
        </Canvas>
      </ComponentErrorBoundary>
    </View>
  );
});

const styles = StyleSheet.create({
  strip: {
    width: TREND_WIDTH,
    height: TREND_HEIGHT,
    flexGrow: 0,
    flexShrink: 0,
  },
});
