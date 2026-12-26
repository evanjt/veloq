/**
 * Recent record candidates as the engine sends them, for the suites that draw
 * the card. Which records are said is the engine's, and its own tests hold
 * that; this makes one candidate per record given.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { Insight, SectionPR, TFunc } from '@/features/insights/types';
import { sectionPrInsight } from '@/features/insights/generators/sectionPR';

export function sectionPrCandidate(pr: SectionPR, now: number = Date.now()): FfiInsightCandidate {
  const faster = pr.deltaSeconds != null && pr.deltaSeconds > 0;
  return {
    category: 'section_pr',
    key: faster ? 'section_pr.faster' : 'section_pr.record',
    args: [
      { name: 'best_time', number: pr.bestTime },
      ...(faster && pr.deltaSeconds != null ? [{ name: 'delta', number: pr.deltaSeconds }] : []),
    ],
    sourceDate: pr.achievedDate ?? Math.floor(now / 1000) - pr.daysAgo * 86_400,
    sectionId: pr.sectionId,
    ...(pr.sportType != null ? { sportType: pr.sportType } : {}),
    priority: 1,
    confidence: pr.traversalCount > 0 ? Math.min(1, pr.traversalCount / 10) : 0,
    rows: [{ id: pr.sectionId, sportType: pr.sportType ?? '' }],
    history: [],
    changes: [],
  };
}

/** The card the app words for each record, in the order given. */
export function sectionPrCards(prs: readonly SectionPR[], now: number, t: TFunc): Insight[] {
  return prs.flatMap((pr) => {
    const card = sectionPrInsight(sectionPrCandidate(pr, now), {
      t,
      now,
      sectionTrends: [],
      recentPRs: prs,
    });
    return card ? [card] : [];
  });
}
