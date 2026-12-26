import type { DataPoint, Insight } from '../types';
import type { InsightCandidate, LocaleKey, WordingContext } from '../lib/insightCandidate';
import { sparkline } from '../lib/sparkline';
import { formatDecimal, formatMonthYear, formatSigned } from '@/shared/format';
import { efficiencyReference } from '@/shared/format/efficiencyReference';
import { comparedBlocksQuery } from '@/shared/format/efficiencyBlocks';
import { verdictRung } from '@/shared/format/trend';
import { printedValue } from '../lib/printedValue';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

/**
 * Heart rate at a matched pace Insights
 *
 * Reports the change in heart rate at one pace (or one power, for rides)
 * between a section's most recent activities and the ones before them. The
 * engine takes one effort per activity, the newest fifteen at most and none
 * over 760 days old, compares the newest five with up to ten before them, and
 * regresses heart rate on the block and on speed together. It calls a
 * direction only from eight activities, past 1.25 times the 95% margin and
 * past 2% of the mean heart rate, and orders the claims by that evidence.
 *
 * Evidence base:
 * Buchheit, M. (2014). Monitoring training status with HR measures: do all
 *   roads lead to Rome? Front Physiol, 5:73.
 * Lamberts, R. P. & Lambert, M. I. (2009). Day-to-day variation in heart rate
 *   at different levels of submaximal exertion. J Strength Cond Res, 23(3),
 *   1005–1010.
 * Shushan, T. et al. (2023). Submaximal fitness tests in team sports. Sports
 *   Med Open, 9:21.
 */

/** The locale keys a heart rate at matched pace card reads. */
export const EFFICIENCY_TREND_WORDS: readonly LocaleKey[] = [
  { key: 'insights.efficiencyTrend.quantity' },
  { key: 'insights.data.hrChange' },
  { key: 'insights.efficiencyTrend.title' },
  { key: 'insights.efficiencyTrend.compared' },
  { key: 'insights.line.efficiency' },
  { key: 'insights.efficiencyTrend.body' },
  { key: 'insights.efficiencyTrend.seriesLabel' },
  { key: 'insights.data.hrChangeInterval' },
  { key: 'insights.data.efforts' },
  { key: 'insights.data.referencePower' },
  { key: 'insights.data.referencePace' },
  { key: 'insights.methodology.efficiencyDescription' },
  { key: 'insights.methodology.efficiencyFormula' },
];

/**
 * The card for one heart rate trend the engine decided, or none when the
 * bundle no longer holds it, as while sections are off. The engine decides
 * which trends are said and in what order, and this words the trend's row.
 */
export function efficiencyTrendInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const { t, now } = context;
  const isMetric = context.isMetric ?? true;
  const trend = (context.efficiencyTrends ?? []).find(
    (row) => row.sectionId === candidate.sectionId && row.sportType === candidate.sportType
  );
  const comparison = trend?.comparison;
  if (!trend || !comparison) return null;
  const quantity = t('insights.efficiencyTrend.quantity');

  const reference = efficiencyReference(trend, isMetric);
  const hrChange = formatSigned(trend.hrChangeBpm, 0);
  const interval = formatDecimal(trend.hrChangeIntervalBpm, 1);
  const lastEffort = trend.points[trend.points.length - 1];
  const heartRateChange: DataPoint = {
    key: 'hrChange',
    label: t('insights.data.hrChange'),
    value: hrChange,
    unit: 'bpm',
    context: 'neutral',
  };

  return {
    id: `efficiency_trend-${trend.sectionId}-${trend.sportType}`,
    category: 'efficiency_trend',
    priority: candidate.priority as Insight['priority'],
    icon: 'heart-pulse',
    iconTone: verdictRung('moved'),
    title: t('insights.efficiencyTrend.title', {
      name: trend.sectionName,
      reference,
      hrChange,
    }),
    subtitle: t('insights.efficiencyTrend.compared', {
      recent: comparison.recentCount,
      baseline: comparison.baselineCount,
      since: formatMonthYear(wallClockSecondsToLocalDate(comparison.baselineFrom)),
      interval,
    }),
    line: t('insights.line.efficiency', {
      change: printedValue(heartRateChange),
      reference,
      name: trend.sectionName,
    }),
    body: t('insights.efficiencyTrend.body', { name: trend.sectionName, reference }),
    navigationTarget: `/section/${trend.sectionId}${comparedBlocksQuery(comparison)}`,
    timestamp: now,
    isNew: comparison.isNew,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: now,
      comparisonKind: 'self',
      repetitionCount: candidate.repetitionCount,
      placeName: trend.sectionName,
      sectionId: trend.sectionId,
      // The newest effort against the mean of its own series, taken where
      // the series is built rather than averaged again here.
      signalDelta: candidate.signalDelta,
    },
    supportingData: {
      ...sparkline(
        trend.points.map((point) => ({ date: point.date, value: point.hrAtReferencePace })),
        t('insights.efficiencyTrend.seriesLabel', { quantity }),
        `/section/${trend.sectionId}`,
        {
          unit: 'bpm',
          efforts: true,
          // A lower heart rate at the same pace is better, drawn higher.
          inverted: true,
          // Each block's mean level, the earlier one to where the recent one starts.
          levels: [
            {
              from: comparison.baselineFrom,
              to: comparison.recentFrom,
              value: comparison.baselineHrBpm,
            },
            { from: comparison.recentFrom, to: Infinity, value: comparison.recentHrBpm },
          ],
          // The recent block, against the earlier one left unmarked.
          mark: lastEffort ? { from: comparison.recentFrom, to: lastEffort.date } : undefined,
          format: (bpm) => `${Math.round(bpm)} bpm`,
        }
      ),
      trend: {
        direction: trend.hrChangeBpm < 0 ? 'down' : trend.hrChangeBpm > 0 ? 'up' : 'flat',
        verdict: 'moved',
      },
      hero: heartRateChange,
      dataPoints: [
        heartRateChange,
        {
          label: t('insights.data.hrChangeInterval'),
          value: `±${interval}`,
          unit: 'bpm',
          context: 'neutral' as const,
        },
        {
          key: 'effortCount',
          label: t('insights.data.efforts'),
          value: trend.effortCount,
        },
        {
          label: t(
            trend.referencePowerWatts != null
              ? 'insights.data.referencePower'
              : 'insights.data.referencePace'
          ),
          value: reference,
          context: 'neutral' as const,
        },
      ],
      sections: [
        {
          sectionId: trend.sectionId,
          sectionName: trend.sectionName,
          sportType: trend.sportType,
        },
      ],
    },
    methodology: {
      description: t('insights.methodology.efficiencyDescription'),
      formula: t('insights.methodology.efficiencyFormula', { quantity, unit: 'bpm' }),
    },
  };
}
