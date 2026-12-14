import type { EfficiencyTrend } from 'veloqrs';

import { EFFICIENCY_DIRECTION } from '../lib/engineEnums';

import type { DataPoint, Insight } from '../types';
import { INSIGHTS_CONFIG, confidenceFrom, maxPerCategoryFor } from '../lib/config';
import { sparkline } from '../lib/sparkline';
import { formatDecimal, formatSigned } from '@/shared/format';
import { efficiencyReference } from '@/shared/format/efficiencyReference';
import { verdictRung } from '@/shared/format/trend';
import { printedValue } from '../lib/printedValue';

/**
 * Heart rate at a matched pace Insights
 *
 * Reports the change in heart rate at one pace (or one power, for rides) over
 * repeat efforts on a section. The engine regresses each effort's mean heart
 * rate on the day and on speed together; the day coefficient over the window
 * is the change, and it calls a direction only from eight efforts of three
 * minutes or more, when its 95% interval excludes zero and the change is more
 * than 2% of the mean heart rate.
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

// Translation function type
type TFunc = (key: string, params?: Record<string, string | number>) => string;

/**
 * Generate aerobic efficiency trend insights from the engine's trends.
 */
export function generateEfficiencyTrendInsights(
  trends: EfficiencyTrend[],
  now: number,
  t: TFunc,
  isMetric = true
): Insight[] {
  if (trends.length === 0) return [];

  const cap = maxPerCategoryFor('efficiency_trend');
  const minEfforts = INSIGHTS_CONFIG.repetition.efficiency_trend_min;
  const insights: Insight[] = [];
  const quantity = t('insights.efficiencyTrend.quantity');

  const ordered = [...trends].sort(
    (a, b) =>
      Number(a.direction !== EFFICIENCY_DIRECTION.improving) -
      Number(b.direction !== EFFICIENCY_DIRECTION.improving)
  );
  for (const trend of ordered) {
    if (insights.length >= cap) break;
    if (trend.direction === EFFICIENCY_DIRECTION.flat || trend.effortCount < minEfforts) continue;

    const reference = efficiencyReference(trend, isMetric);
    const hrChange = formatSigned(trend.hrChangeBpm, 0);
    const interval = formatDecimal(trend.hrChangeIntervalBpm, 1);
    const firstEffort = trend.points[0];
    const lastEffort = trend.points[trend.points.length - 1];
    const heartRateChange: DataPoint = {
      key: 'hrChange',
      label: t('insights.data.hrChange'),
      value: hrChange,
      unit: 'bpm',
      context: 'neutral',
    };

    insights.push({
      id: `efficiency_trend-${trend.sectionId}-${trend.sportType}`,
      category: 'efficiency_trend',
      priority: 1,
      icon: 'heart-pulse',
      iconTone: verdictRung('moved'),
      title: t('insights.efficiencyTrend.title', {
        name: trend.sectionName,
        reference,
        hrChange,
      }),
      subtitle: t('insights.efficiencyTrend.subtitle', {
        count: trend.effortCount,
        interval,
      }),
      line: t('insights.line.efficiency', {
        change: printedValue(heartRateChange),
        reference,
        name: trend.sectionName,
      }),
      body: t('insights.efficiencyTrend.body', { name: trend.sectionName, reference }),
      navigationTarget: `/section/${trend.sectionId}`,
      timestamp: now,
      isNew: false,
      confidence: confidenceFrom('efficiency_trend', trend.effortCount),
      meta: {
        sourceTimestamp: now,
        comparisonKind: 'self',
        repetitionCount: trend.effortCount,
        placeName: trend.sectionName,
        sectionId: trend.sectionId,
        // The newest effort against the mean of its own series, taken where
        // the series is built rather than averaged again here.
        signalDelta: trend.signalDelta,
      },
      supportingData: {
        ...sparkline(
          trend.points.map((point) => ({ date: point.date, value: point.hrAtReferencePace })),
          t('insights.efficiencyTrend.seriesLabel', { quantity }),
          `/section/${trend.sectionId}`,
          {
            unit: 'bpm',
            mark:
              firstEffort && lastEffort
                ? { from: firstEffort.date, to: lastEffort.date }
                : undefined,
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
    });
  }

  return insights;
}
