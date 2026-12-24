/**
 * A section trend candidate as the engine sends one, for the suites that draw
 * the card. It lists the sections in the order they are given: which sections
 * qualify and their order are the engine's, and its own tests hold them.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { Insight, SectionTrendData, TFunc } from '@/features/insights/types';
import { sectionTrendInsight } from '@/features/insights/generators/sectionTrend';

interface Options {
  /** The read's count of faster sections, counted from `sections` when absent. */
  faster?: number;
  /** The read's count of slower sections, counted from `sections` when absent. */
  slower?: number;
  /** Epoch ms the card is dated from. */
  now?: number;
}

export function sectionTrendCandidate(
  sections: readonly SectionTrendData[],
  options: Options = {}
): FfiInsightCandidate {
  const faster = options.faster ?? sections.filter((section) => section.trend > 0).length;
  const slower = options.slower ?? sections.filter((section) => section.trend < 0).length;
  const [lead] = sections;
  const newestAge = sections.reduce(
    (age, section) => Math.min(age, section.daysSinceLast ?? 0),
    Number.POSITIVE_INFINITY
  );
  const now = options.now ?? Date.now();
  const direction = faster > slower ? 'up' : slower > faster ? 'down' : 'flat';
  const verdict = faster > slower ? 'improved' : slower > faster ? 'declined' : 'flat';
  return {
    category: 'section_trend',
    key: 'section_trend.summary',
    args: [
      { name: 'faster', number: faster },
      { name: 'slower', number: slower },
    ],
    sourceDate: Math.floor(now / 1000) - (Number.isFinite(newestAge) ? newestAge : 0) * 86_400,
    priority: 3,
    confidence: lead ? Math.min(1, lead.traversalCount / 10) : 0,
    ...(lead ? { repetitionCount: lead.traversalCount } : {}),
    direction,
    verdict,
    rows: sections.map((section) => ({
      id: section.sectionId,
      sportType: section.sportType ?? '',
    })),
    history: [],
    changes: sections.flatMap((section) => {
      const change = section.ranking?.improvementChange;
      return change != null && Number.isFinite(change)
        ? [{ key: section.sectionId, value: change }]
        : [];
    }),
  };
}

/** The card the app words from that candidate, over the same sections. */
export function sectionTrendCard(
  sections: readonly SectionTrendData[],
  now: number,
  t: TFunc,
  options: Omit<Options, 'now'> = {}
): Insight {
  const card = sectionTrendInsight(sectionTrendCandidate(sections, { ...options, now }), {
    t,
    now,
    sectionTrends: sections,
  });
  if (!card) throw new Error('no section trend card');
  return card;
}
