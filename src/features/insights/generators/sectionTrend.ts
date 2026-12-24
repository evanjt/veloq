import type { Insight, InsightHistory, SupportingSection } from '../types';
import { makeInsight } from '../lib/insightBuilder';
import { sectionPairKey } from '../lib/sectionIdentity';
import {
  numberArg,
  type InsightCandidate,
  type LocaleKey,
  type WordingContext,
} from '../lib/insightCandidate';
import {
  verdictIcon,
  verdictRung,
  type TrendDirection,
  type TrendVerdict,
} from '@/shared/format/trend';

/** The locale keys the section trend card reads. */
export const SECTION_TREND_WORDS: readonly LocaleKey[] = [
  { key: 'insights.sectionTrendSummary' },
  { key: 'insights.line.sectionTrend' },
  { key: 'insights.sectionTrendFaster', plural: true },
  { key: 'insights.sectionTrendSlower', plural: true },
  { key: 'insights.methodology.sectionTrend' },
];

const DIRECTIONS: readonly string[] = ['up', 'down', 'flat'] satisfies TrendDirection[];
const VERDICTS: readonly string[] = [
  'improved',
  'declined',
  'flat',
  'moved',
] satisfies TrendVerdict[];

function directionOf(candidate: InsightCandidate): TrendDirection {
  const word = candidate.direction ?? 'flat';
  return DIRECTIONS.includes(word) ? (word as TrendDirection) : 'flat';
}

function verdictOf(candidate: InsightCandidate): TrendVerdict {
  const word = candidate.verdict ?? 'flat';
  return VERDICTS.includes(word) ? (word as TrendVerdict) : 'flat';
}

/**
 * The sections the card lists, in the engine's order, each as the bundle's
 * trend batch carries it for that sport. A row the batch no longer holds is
 * left out.
 */
function supportingSections(
  candidate: InsightCandidate,
  context: WordingContext
): SupportingSection[] {
  const byPair = new Map(
    context.sectionTrends.map((section) => [
      sectionPairKey(section.sectionId, section.sportType),
      section,
    ])
  );
  return candidate.rows.flatMap((row) => {
    const section = byPair.get(sectionPairKey(row.id, row.sportType));
    if (!section) return [];
    return [
      {
        sectionId: section.sectionId,
        sectionName: section.sectionName,
        bestTime: section.bestTimeSecs,
        trend: section.trend,
        traversalCount: section.traversalCount,
        sportType: section.sportType,
        daysSinceLast: section.daysSinceLast,
        ranking: section.ranking,
      },
    ];
  });
}

/** Each section's signed change as the engine measured it, in the order it drew them. */
function sectionChanges(candidate: InsightCandidate): InsightHistory | undefined {
  if (candidate.changes.length === 0) return undefined;
  return {
    kind: 'changes',
    bars: candidate.changes.map((change) => ({ key: change.key, value: change.value })),
  };
}

/** The one summary card over every section the engine found moving. */
export function sectionTrendInsight(
  candidate: InsightCandidate,
  context: WordingContext
): Insight | null {
  const { t, now } = context;
  const sections = supportingSections(candidate, context);
  if (sections.length === 0) return null;
  const history = sectionChanges(candidate);
  const counts = {
    faster: t('insights.sectionTrendFaster', { count: numberArg(candidate, 'faster') }),
    slower: t('insights.sectionTrendSlower', { count: numberArg(candidate, 'slower') }),
  };
  const verdict = verdictOf(candidate);

  return makeInsight({
    id: 'section_trend-summary',
    category: 'section_trend',
    priority: candidate.priority as Insight['priority'],
    icon: verdictIcon(verdict, directionOf(candidate)),
    iconTone: verdictRung(verdict),
    title: t('insights.sectionTrendSummary', counts),
    line: t('insights.line.sectionTrend', counts),
    timestamp: now,
    confidence: candidate.confidence ?? null,
    meta: {
      sourceTimestamp: candidate.sourceDate * 1000,
      comparisonKind: 'self',
      repetitionCount: candidate.repetitionCount,
    },
    supportingData: {
      sections,
      ...(history ? { history } : {}),
    },
    methodology: {
      description: t('insights.methodology.sectionTrend'),
    },
  });
}
