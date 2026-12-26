/**
 * Heart rate at matched pace candidates as the engine sends them, for the
 * suites that draw the card. Which trends are said is the engine's, and its
 * own tests hold that; this makes one candidate per trend given.
 */
import type { EfficiencyTrend, FfiInsightCandidate } from 'veloqrs';

import type { Insight, TFunc } from '@/features/insights/types';
import { efficiencyTrendInsight } from '@/features/insights/generators/efficiencyTrend';

export function efficiencyCandidate(
  trend: EfficiencyTrend,
  now: number = Date.now()
): FfiInsightCandidate {
  return {
    category: 'efficiency_trend',
    key: 'efficiency_trend.moved',
    args: [{ name: 'hr_change', number: trend.hrChangeBpm }],
    sourceDate: Math.floor(now / 1000),
    sectionId: trend.sectionId,
    sportType: trend.sportType,
    priority: 1,
    confidence: trend.effortCount > 0 ? Math.min(1, trend.effortCount / 10) : 0,
    repetitionCount: trend.effortCount,
    ...(trend.signalDelta != null ? { signalDelta: trend.signalDelta } : {}),
    direction: trend.hrChangeBpm < 0 ? 'down' : trend.hrChangeBpm > 0 ? 'up' : 'flat',
    verdict: 'moved',
    rows: [{ id: trend.sectionId, sportType: trend.sportType }],
    history: [],
    changes: [],
  };
}

/** The card the app words for each trend, in the order given. */
export function efficiencyCards(
  trends: readonly EfficiencyTrend[],
  now: number,
  t: TFunc,
  isMetric = true
): Insight[] {
  return trends.flatMap((trend) => {
    const card = efficiencyTrendInsight(efficiencyCandidate(trend, now), {
      t,
      now,
      isMetric,
      sectionTrends: [],
      efficiencyTrends: trends,
    });
    return card ? [card] : [];
  });
}
