/**
 * A stale record candidate as the engine sends one, for the suites that draw
 * the card. One section makes a card about it and two or more one card over
 * all of them; which sections qualify is the engine's.
 */
import type { FfiInsightCandidate, StalePrOpportunity } from 'veloqrs';

import type { Insight, TFunc } from '@/features/insights/types';
import { stalePrInsight } from '@/features/insights/generators/stalePr';

export function stalePrCandidate(
  rows: readonly (Pick<StalePrOpportunity, 'sectionId' | 'traversalCount'> & {
    sportType?: string | undefined;
  })[],
  now: number = Date.now()
): FfiInsightCandidate {
  const thinnest = rows.length > 0 ? Math.min(...rows.map((row) => row.traversalCount)) : 0;
  const [first] = rows;
  const single = rows.length === 1 && first;
  return {
    category: 'stale_pr',
    key: single ? 'stale_pr.single' : 'stale_pr.group',
    args: single ? [] : [{ name: 'count', number: rows.length }],
    sourceDate: Math.floor(now / 1000),
    ...(single ? { sectionId: first.sectionId, sportType: first.sportType ?? '' } : {}),
    priority: 2,
    confidence: thinnest > 0 ? Math.min(1, thinnest / 10) : 0,
    repetitionCount: thinnest,
    rows: rows.map((row) => ({ id: row.sectionId, sportType: row.sportType ?? '' })),
    history: [],
    changes: [],
  };
}

/** The card the app words over those rows: none for no rows. */
export function stalePrCards(
  rows: readonly StalePrOpportunity[] | undefined,
  t: TFunc,
  now: number,
  isMetric = true
): Insight[] {
  if (!rows || rows.length === 0) return [];
  const card = stalePrInsight(stalePrCandidate(rows, now), {
    t,
    now,
    isMetric,
    sectionTrends: [],
    stalePrOpportunities: rows,
  });
  return card ? [card] : [];
}
