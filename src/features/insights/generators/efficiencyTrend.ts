import type { EfficiencyTrend } from 'veloqrs';

import { EFFICIENCY_DIRECTION } from '../lib/engineEnums';

import type { DataPoint, Insight } from '../types';
import { INSIGHTS_CONFIG, confidenceFrom, maxPerCategoryFor } from '../lib/config';
import { sparkline } from '../lib/sparkline';
import { formatSigned } from '@/shared/format';
import { verdictRung } from '@/shared/format/trend';
import { printedValue } from '../lib/printedValue';

/**
 * The slope to three significant figures, which is what the regression over a
 * handful of efforts supports, and never in exponent notation: below a
 * thousandth of a unit a day it reads as no change.
 */
function formatSlope(slope: number): string {
  if (!Number.isFinite(slope) || Math.abs(slope) < 0.001) return '0';
  return String(Number(slope.toPrecision(3)));
}

/**
 * Aerobic Efficiency Trend Insights
 *
 * Detects changes in aerobic efficiency on frequently visited sections by
 * analysing heart rate per unit of speed over time. A lower ratio means less
 * cardiac cost at the same speed.
 *
 * Evidence base:
 * Coyle, E. F. et al. (1991). Time course of loss of adaptations after
 *   stopping prolonged intense endurance training. J Appl Physiol, 71(4).
 * Jones, A. M. & Carter, H. (2000). The effect of endurance training on
 *   parameters of aerobic fitness. Sports Med, 29(6), 373–386.
 *
 * Data source: the engine's insights bundle, which computes linear regression
 * of that ratio over matched efforts and returns only the sections that
 * cleared a directional, effort-count and HR-change threshold. Sections
 * without sufficient HR data never reach here.
 */

// Translation function type
type TFunc = (key: string, params?: Record<string, string | number>) => string;

/**
 * Generate aerobic efficiency trend insights from the engine's trends.
 */
export function generateEfficiencyTrendInsights(
  trends: EfficiencyTrend[],
  now: number,
  t: TFunc
): Insight[] {
  if (trends.length === 0) return [];

  const cap = maxPerCategoryFor('efficiency_trend');
  const minEfforts = INSIGHTS_CONFIG.repetition.efficiency_trend_min;
  const insights: Insight[] = [];
  const quantity = t('insights.efficiencyTrend.quantity');
  const unit = t('units.bpmSecondsPerKm');
  // The slope is the ratio's change per day of the window.
  const slopeUnit = `${unit}/d`;

  const ordered = [...trends].sort(
    (a, b) =>
      Number(a.direction !== EFFICIENCY_DIRECTION.improving) -
      Number(b.direction !== EFFICIENCY_DIRECTION.improving)
  );
  for (const trend of ordered) {
    if (insights.length >= cap) break;

    const declining = trend.direction === EFFICIENCY_DIRECTION.worsening;
    const floor = declining
      ? INSIGHTS_CONFIG.repetition.efficiency_trend_declining_min
      : minEfforts;
    if (trend.direction === EFFICIENCY_DIRECTION.flat || trend.effortCount < floor) continue;

    const hrChange = formatSigned(trend.hrChangeBpm, 0);
    const firstEffort = trend.points[0];
    const lastEffort = trend.points[trend.points.length - 1];
    const heartRateChange: DataPoint = {
      key: 'hrChange',
      label: t('insights.data.hrChange'),
      value: hrChange,
      unit: 'bpm',
      context: declining ? 'neutral' : 'good',
    };

    insights.push({
      id: `efficiency_trend-${trend.sectionId}-${trend.sportType}`,
      category: 'efficiency_trend',
      priority: 1,
      icon: 'heart-pulse',
      iconTone: declining ? verdictRung('declined') : 'positive',
      title: t(
        declining ? 'insights.efficiencyTrend.changeTitle' : 'insights.efficiencyTrend.title',
        {
          name: trend.sectionName,
          hrChange,
        }
      ),
      // The heart rate change is the sheet's hero, so the subtitle carries the
      // effort count it was modelled over.
      subtitle: t(
        declining ? 'insights.efficiencyTrend.changeSubtitle' : 'insights.efficiencyTrend.subtitle',
        { count: trend.effortCount }
      ),
      line: t('insights.line.efficiency', {
        change: printedValue(heartRateChange),
        name: trend.sectionName,
      }),
      body: t(declining ? 'insights.efficiencyTrend.changeBody' : 'insights.efficiencyTrend.body', {
        name: trend.sectionName,
      }),
      navigationTarget: `/section/${trend.sectionId}`,
      timestamp: now,
      isNew: false,
      confidence: confidenceFrom('efficiency_trend', trend.effortCount),
      // Heart rate times pace has not been shown to follow heart rate at a
      // matched pace, so the card is experimental until a method that does is.
      experimental: true,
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
          trend.points.map((point) => ({ date: point.date, value: point.hrPaceRatio })),
          t('insights.efficiencyTrend.seriesLabel', { quantity }),
          `/section/${trend.sectionId}`,
          {
            unit,
            mark:
              firstEffort && lastEffort
                ? { from: firstEffort.date, to: lastEffort.date }
                : undefined,
            format: (ratio) => `${Math.round(ratio)} ${unit}`,
          }
        ),
        // The ratio is heart rate times pace, so its slope and the engine's
        // direction describe the same movement.
        trend: {
          direction: trend.trendSlope < 0 ? 'down' : trend.trendSlope > 0 ? 'up' : 'flat',
          verdict: declining ? 'declined' : 'improved',
        },
        hero: heartRateChange,
        dataPoints: [
          heartRateChange,
          {
            key: 'effortCount',
            label: t('insights.data.efforts'),
            value: trend.effortCount,
          },
          {
            label: t('insights.data.trendSlope'),
            value: formatSlope(trend.trendSlope),
            unit: slopeUnit,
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
        formula: t('insights.methodology.efficiencyFormula', { quantity, unit }),
      },
    });
  }

  return insights;
}
