/**
 * An HRV candidate as the engine sends one, for the suites that draw the
 * card. The verdict is the engine's, and its own tests hold which message
 * says it.
 */
import type { FfiInsightCandidate, HrvTrend } from 'veloqrs';

import type { Insight, TFunc } from '@/features/insights/types';
import { hrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import type { WellnessSourceKind } from '@/shared/format/sourceKind';

const KEYS: Readonly<Record<string, string>> = {
  trendingUp: 'hrv_trend.rising',
  stable: 'hrv_trend.steady',
  trendingDown: 'hrv_trend.falling',
};

/** An HRV trend as a suite writes one: the engine's fields it does not name are left out. */
export type HrvTrendShape = Pick<
  HrvTrend,
  'label' | 'avg' | 'latest' | 'dataPoints' | 'sparkline'
> &
  Partial<HrvTrend>;

export function hrvCandidate(trend: HrvTrendShape, now: number = Date.now()): FfiInsightCandidate {
  return {
    category: 'hrv_trend',
    key:
      trend.reason === 'lastTwoDays'
        ? 'hrv_trend.last_two_days'
        : (KEYS[trend.label] ?? 'hrv_trend.steady'),
    args: [
      { name: 'latest', number: trend.latest },
      { name: 'mean', number: trend.avg },
    ],
    sourceDate: Math.floor(now / 1000),
    priority: 2,
    confidence: trend.dataPoints > 0 ? Math.min(1, trend.dataPoints / 7) : 0,
    ...(trend.signalDelta != null ? { signalDelta: trend.signalDelta } : {}),
    rows: [],
    history: [],
    changes: [],
  };
}

/** The card the app words from that candidate: none for no trend. */
export function hrvCards(
  trend: HrvTrendShape | null | undefined,
  now: number,
  t: TFunc,
  library: WellnessSourceKind = null
): Insight[] {
  if (!trend) return [];
  const card = hrvTrendInsight(hrvCandidate(trend, now), {
    t,
    now,
    sectionTrends: [],
    // A trend that names no sources reads the library's, as the engine's does.
    hrvTrend: { reason: 'halves', ...trend } as HrvTrend,
    hrvSource: library,
  });
  return card ? [card] : [];
}
