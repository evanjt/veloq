import React, { useCallback, useMemo } from 'react';

import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { Card, ComponentErrorBoundary } from '@/shared/ui';
import { colorWithOpacity, ink, opacity, chartHeight } from '@/theme';
import { historyIsEfforts } from '../types';
import type { HistoryMark, InsightCategory, InsightHistory, SeriesPoint, TFunc } from '../types';
import { insightGraphicColour } from '../lib/insightCategory';
import { dataLinkLabel } from '../lib/dataLink';
import { followInsightLink } from '../lib/followLink';
import { useInsightSheet } from './InsightSheetContext';
import { InsightSeriesChart, type InsightFurtherSeries } from '@/shared/charts';
import { formatDecimal } from '@/shared/format/number';

const CHART_HEIGHT = chartHeight.trend;

/** The screen-reader action that opens the screen the history was read from. */
const OPEN_PICTURED = 'openPictured';

/** A series value as precise as its range needs, with the series' unit when it has one. */
export function formatSeriesValue(
  value: number,
  decimals: number,
  unit: string | undefined
): string {
  const number = formatDecimal(value, decimals);
  return unit ? `${number} ${unit}` : number;
}

/** The sample a dated mark points at, -1 for a span or no mark. */
export function markedIndex(points: SeriesPoint[], mark: HistoryMark | undefined): number {
  if (!mark || !('date' in mark)) return -1;
  if (mark.activityId !== undefined) {
    const own = points.findIndex((point) => point.activityId === mark.activityId);
    if (own >= 0) return own;
  }
  return points.findIndex((point) => point.date === mark.date);
}

/** The window a span mark names, which the sheet shades; none for a dated mark. */
export function markedSpan(
  mark: HistoryMark | undefined
): { from: number; to: number } | undefined {
  return mark && 'from' in mark ? { from: mark.from, to: mark.to } : undefined;
}

interface InsightHistoryChartProps {
  /** The card's own history, which the sheet draws whole. */
  history: InsightHistory | undefined;
  /**
   * The card's category, which names what the history measures and so the
   * colour it is drawn in. The verdict is the badge's, never the series'.
   */
  category: InsightCategory;
  /** Shown at the title's trailing edge, such as a glyph for the series' verdict. */
  accessory?: React.ReactNode;
}

/**
 * The history the card drew, at full size in its sheet: every sample, on the
 * shared scrubbable chart, bars where the card drew bars and a timeline's
 * fastest effort at the top, every series with a key naming each. A card
 * marked on one sample draws the reticle there, and one marked over a window
 * shades that window. In a sheet, a screen reader is offered the screen the
 * history was read from as an action on the chart, which closes the sheet and
 * opens it. A history with no dated series, a section's
 * line or the section trend's changes, is drawn by its kind's own sheet
 * content instead.
 */
export const InsightHistoryChart = React.memo(function InsightHistoryChart({
  history,
  category,
  accessory,
}: InsightHistoryChartProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const sheet = useInsightSheet();
  const color = insightGraphicColour(category, isDark);
  const allSeries = history && 'series' in history ? history.series : undefined;
  const series = allSeries?.[0];
  const kind = history && 'series' in history ? history.kind : undefined;
  const mark = history && 'series' in history ? history.mark : undefined;
  const inverted = history && 'series' in history ? history.inverted === true : false;
  const points = series?.points;
  const format = series?.format;
  const unit = series?.unit;

  const formatValue = useCallback(
    (value: number, decimals: number) =>
      format ? format(value) : formatSeriesValue(value, decimals, unit),
    [format, unit]
  );
  const marker = useMemo(() => {
    const index = points ? markedIndex(points, mark) : -1;
    return index >= 0 ? { index, kind: 'this' as const } : null;
  }, [points, mark]);
  const band = useMemo(() => markedSpan(mark), [mark]);
  const target = history && 'series' in history ? history.target : undefined;
  const levels = history && 'series' in history ? history.levels : undefined;
  const actions = useMemo(
    () =>
      sheet && target
        ? [
            {
              name: OPEN_PICTURED,
              label: dataLinkLabel(sheet.insight, target, t as unknown as TFunc),
              run: () => followInsightLink(target, sheet.onLeave, sheet.insight.id),
            },
          ]
        : undefined,
    [sheet, target, t]
  );

  // A further series is the first's colour at a lighter tone, as the card draws it.
  const others = useMemo<InsightFurtherSeries[]>(
    () =>
      (allSeries ?? []).slice(1).map((other) => ({
        label: other.label,
        samples: other.points,
        color: colorWithOpacity(color, opacity.disabled),
      })),
    [allSeries, color]
  );

  if (!series || !points || points.length < 2) return null;

  const timeline = kind === 'timeline';
  const efforts = history !== undefined && 'series' in history && historyIsEfforts(history);
  const dotColor = isDark
    ? colorWithOpacity(ink.white, opacity.dim)
    : colorWithOpacity(ink.black, opacity.tint3);

  return (
    <ComponentErrorBoundary part="chart" height={CHART_HEIGHT}>
      <Card variant="tinted" padding="sm" testID="insight-history-chart">
        <InsightSeriesChart
          samples={points}
          title={(allSeries ?? [series]).map((each) => each.label).join(' · ')}
          label={series.label}
          color={color}
          others={others}
          formatValue={formatValue}
          invert={timeline || inverted}
          {...(inverted && !timeline
            ? { invertNote: t('sections.aerobicEfficiencyInverted') }
            : {})}
          {...(series.marksOnSamples ? { marksOnSamples: true } : {})}
          bars={kind === 'bars'}
          marker={marker}
          band={band}
          {...(levels ? { levels } : {})}
          accessory={accessory}
          {...(efforts ? { pointColor: dotColor, joined: false } : {})}
          {...(actions ? { actions } : {})}
        />
      </Card>
    </ComponentErrorBoundary>
  );
});
