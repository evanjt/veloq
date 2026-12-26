/**
 * A changed-section candidate as the engine sends one, for the suites that
 * draw the card. Which changes are said, one per section and newest first, is
 * the engine's, and its own tests hold that; this makes one card per change
 * given.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { Insight, TFunc } from '@/features/insights/types';
import {
  sectionChangedInsight,
  type SectionChangeInput,
} from '@/features/insights/generators/sectionChanged';

export function sectionChangedCandidate(change: SectionChangeInput): FfiInsightCandidate {
  return {
    category: 'section_changed',
    key:
      change.subject === 'route'
        ? `section_changed.route_${change.kind}`
        : `section_changed.${change.kind === 'superseded' ? 'replaced' : change.kind}`,
    args: [{ name: 'name', text: change.sectionName }],
    sourceDate: change.at / 1000,
    ...(change.subject === 'route'
      ? { routeId: change.sectionId }
      : { sectionId: change.sectionId }),
    priority: 3,
    rows: [],
    history: [],
    changes: [],
  };
}

/** The card the app words for each change, in the order given. */
export function sectionChangedCards(
  changes: readonly SectionChangeInput[],
  now: number,
  t: TFunc
): Insight[] {
  return changes.flatMap((change) => {
    const card = sectionChangedInsight(sectionChangedCandidate(change), {
      t,
      now,
      sectionTrends: [],
      sectionChanges: [change],
    });
    return card ? [card] : [];
  });
}
