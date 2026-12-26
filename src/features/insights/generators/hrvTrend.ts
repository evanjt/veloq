import type { DataPoint, Insight } from '../types';
import { makeInsight } from '../lib/insightBuilder';
import type { InsightCandidate, LocaleKey, WordingContext } from '../lib/insightCandidate';
import type { InsightTone } from '@/theme';
import { fitnessTarget, rangeCovering } from '@/shared/app/fitnessEntry';
import { sparkline } from '../lib/sparkline';
import { formatHrv } from '@/shared/format/format';
import { printedValue } from '../lib/printedValue';
import { trendSourceKind } from '@/shared/format/sourceKind';
import type { FfiSourceKind } from 'veloqrs';

interface TrendShape {
  label: string; // "trendingUp" | "stable" | "trendingDown"
  /** Which rule produced `label`: "halves" or "lastTwoDays". */
  reason?: string;
  avg: number;
  latest: number;
  dataPoints: number;
  sparkline: { value: number; date: number }[];
  windowSplit?: number;
  signalDelta?: number;
  /** The sources that gave the readings. Absent on a trend that does not say. */
  sources?: FfiSourceKind[];
}

/** The verdict each of the engine's messages states, and the rule that gave it. */
const VERDICTS: Readonly<Record<string, { label: string; lastTwoDays: boolean }>> = {
  'hrv_trend.rising': { label: 'trendingUp', lastTwoDays: false },
  'hrv_trend.steady': { label: 'stable', lastTwoDays: false },
  'hrv_trend.falling': { label: 'trendingDown', lastTwoDays: false },
  'hrv_trend.last_two_days': { label: 'trendingDown', lastTwoDays: true },
};

/** The locale keys an HRV card reads. */
export const HRV_TREND_WORDS: readonly LocaleKey[] = [
  { key: 'insights.data.latestHrvOvernight' },
  { key: 'insights.data.latestHrv' },
  { key: 'insights.data.sevenDayAvg' },
  { key: 'insights.line.hrvLastTwo' },
  { key: 'insights.line.hrvRising' },
  { key: 'insights.line.hrvFalling' },
  { key: 'insights.line.hrvSteady' },
  { key: 'insights.hrvTrend.lastTwoDays' },
  { key: 'insights.hrvTrend.trendingUp' },
  { key: 'insights.hrvTrend.stable' },
  { key: 'insights.hrvTrend.trendingDown' },
  { key: 'insights.hrvTrend.lastTwoDaysBody' },
  { key: 'insights.hrvTrend.trendingUpBody' },
  { key: 'insights.hrvTrend.stableBody' },
  { key: 'insights.hrvTrend.trendingDownBody' },
  { key: 'insights.caption.mean' },
  { key: 'insights.data.dataPoints' },
  { key: 'insights.data.days' },
  { key: 'insights.data.hrvSevenDay' },
  { key: 'insights.methodology.hrvDescription' },
  { key: 'insights.methodology.hrvSourceGarmin' },
  { key: 'insights.methodology.hrvSourceIntervals' },
];

/**
 * HRV Trend Insight
 * Kiviniemi et al., 2007 - HRV-guided training RCT
 *
 * The verdict is the engine's, over the window the insights bundle carried it
 * on, and the engine decides the card. This words it from the trend the
 * bundle carries, and makes none when the bundle carries none, as while no
 * source serves wellness.
 *
 * The card names the source that gave the readings the trend used, and
 * Garmin's one overnight average a night is labelled as such. A window of
 * several sources, or an unknown one, names none. The library's wellness
 * source names it for a trend that carries no sources of its own.
 */
export function hrvTrendInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const trend: TrendShape | null | undefined = context.hrvTrend;
  const verdict = VERDICTS[candidate.key];
  if (!trend || !verdict) return null;
  const { t, now } = context;
  const source = trendSourceKind(trend.sources, context.hrvSource ?? null);
  const lastTwoDays = verdict.lastTwoDays;

  const trendKey = verdict.label;

  let trendTone: InsightTone;
  let trendIcon: string;
  if (trendKey === 'trendingUp') {
    trendTone = 'positive';
    trendIcon = 'trending-up';
  } else if (trendKey === 'trendingDown') {
    // A fall in HRV is a judgement on what already happened, not a warning
    // about what comes next, so it is the negative rung and not caution.
    trendTone = 'negative';
    trendIcon = 'trending-down';
  } else {
    trendTone = 'info';
    trendIcon = 'minus';
  }

  const lastReading = trend.sparkline[trend.sparkline.length - 1];
  const latest: DataPoint = {
    key: 'hrvLatest',
    label: t(source === 'garmin' ? 'insights.data.latestHrvOvernight' : 'insights.data.latestHrv'),
    value: Math.round(trend.latest),
    unit: 'ms',
    context: 'neutral',
  };
  const average: DataPoint = {
    key: 'hrvAverage',
    label: t('insights.data.sevenDayAvg'),
    value: Math.round(trend.avg),
    unit: 'ms',
    context: 'neutral',
  };
  const lineKey = lastTwoDays
    ? 'insights.line.hrvLastTwo'
    : trendKey === 'trendingUp'
      ? 'insights.line.hrvRising'
      : trendKey === 'trendingDown'
        ? 'insights.line.hrvFalling'
        : 'insights.line.hrvSteady';

  return makeInsight({
    id: 'hrv_trend',
    category: 'hrv_trend',
    priority: candidate.priority as Insight['priority'],
    icon: trendIcon,
    iconTone: trendTone,
    title: t(lastTwoDays ? 'insights.hrvTrend.lastTwoDays' : `insights.hrvTrend.${trendKey}`),
    // The latest reading is the sheet's hero, so the subtitle carries the mean.
    subtitle: t('insights.caption.mean', { avg: printedValue(average) }),
    line: t(lineKey, { latest: printedValue(latest), mean: printedValue(average) }),
    // Two rules end in `trendingDown` and they are different claims, so the
    // body says which one fired rather than reporting a falling average
    // over a window whose average did not fall.
    body: t(
      lastTwoDays ? 'insights.hrvTrend.lastTwoDaysBody' : `insights.hrvTrend.${trendKey}Body`
    ),
    // The verdict is a trailing window, so the tab opens on the narrowest
    // range that holds it rather than on its own six months.
    navigationTarget: fitnessTarget({ range: rangeCovering(trend.dataPoints) }),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
      // The window the verdict was read over is the spread the latest day is
      // measured against, so the ranker can tell a move from a wobble. The
      // engine reads it off the same window it took the verdict from.
      signalDelta: candidate.signalDelta,
    },
    supportingData: {
      hero: latest,
      dataPoints: [
        average,
        latest,
        {
          label: t('insights.data.dataPoints'),
          value: trend.dataPoints,
          unit: t('insights.data.days'),
        },
      ],
      ...sparkline(
        trend.sparkline,
        t('insights.data.hrvSevenDay'),
        fitnessTarget({ range: rangeCovering(trend.dataPoints) }),
        {
          mark:
            trend.windowSplit !== undefined && lastReading
              ? { from: trend.windowSplit, to: lastReading.date }
              : undefined,
          format: formatHrv,
        }
      ),
    },
    methodology: {
      description: [
        t('insights.methodology.hrvDescription'),
        source === 'garmin'
          ? t('insights.methodology.hrvSourceGarmin')
          : source === 'intervals'
            ? t('insights.methodology.hrvSourceIntervals')
            : null,
      ]
        .filter(Boolean)
        .join(' '),
    },
  });
}
