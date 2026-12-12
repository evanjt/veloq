import type {
  HistoryChange,
  Insight,
  InsightHistory,
  SectionTrendData,
  SupportingSection,
  TFunc,
} from '../types';
import { makeInsight } from '../lib/insightBuilder';
import { confidenceFrom, maxAgeDaysFor } from '../lib/config';
import { sectionPairKey } from '../lib/sectionIdentity';
import { verdictIcon, verdictRung } from '@/shared/format/trend';
import { TIME } from '@/shared/app/time';

function fallbackEligible(
  trends: SectionTrendData[],
  coveredPairs: Set<string>
): SectionTrendData[] {
  const maxAgeDays = maxAgeDaysFor('section_trend');
  return trends.filter((section) => {
    if (section.trend === 0) return false;
    if (coveredPairs.has(sectionPairKey(section.sectionId, section.sportType))) return false;
    return section.daysSinceLast == null || section.daysSinceLast <= maxAgeDays;
  });
}

/** Faster rows sort ahead of unchanged ones, and those ahead of slower ones. */
function verdictRank(section: SectionTrendData): number {
  if (section.trend > 0) return 0;
  return section.trend < 0 ? 2 : 1;
}

/**
 * The engine's signed relative change, or none when it compared nothing. The
 * engine gives a faster or slower row one, since its verdict is cut from the
 * same comparison.
 */
function gainOf(section: SectionTrendData): number | undefined {
  const change = section.ranking?.improvementChange;
  return change != null && Number.isFinite(change) ? change : undefined;
}

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Faster rows first, largest relative gain at the top. Unchanged rows follow,
 * ordered by name. Slower rows come last, smallest loss first. Within a faster
 * or slower group, a row with no change sorts after the measured ones and
 * keeps its place among the other unmeasured rows, so the generator's order
 * stands where the engine measured nothing. Equal changes break by name.
 */
function orderByRelativeChange(sections: SectionTrendData[]): SectionTrendData[] {
  return [...sections].sort((a, b) => {
    const rank = verdictRank(a) - verdictRank(b);
    if (rank !== 0) return rank;
    if (verdictRank(a) === 1) return compareNames(a.sectionName, b.sectionName);
    const gainA = gainOf(a);
    const gainB = gainOf(b);
    if (gainA === undefined || gainB === undefined) {
      if (gainA === undefined && gainB === undefined) return 0;
      return gainA === undefined ? 1 : -1;
    }
    if (gainA !== gainB) return gainB - gainA;
    return compareNames(a.sectionName, b.sectionName);
  });
}

function supportingSections(trends: SectionTrendData[]): SupportingSection[] {
  return orderByRelativeChange(trends).map((section) => ({
    sectionId: section.sectionId,
    sectionName: section.sectionName,
    bestTime: section.bestTimeSecs,
    trend: section.trend,
    traversalCount: section.traversalCount,
    sportType: section.sportType,
    daysSinceLast: section.daysSinceLast,
    ranking: section.ranking,
  }));
}

/**
 * Each section's signed change as the engine measured it, in relevance order.
 * The rows are listed by change instead. A section the engine compared nothing
 * on has no change and draws no bar, rather than a bar at zero.
 */
function sectionChanges(sections: SectionTrendData[]): InsightHistory | undefined {
  const bars: HistoryChange[] = [];
  for (const section of sections) {
    const change = section.ranking?.improvementChange;
    if (change != null && Number.isFinite(change)) {
      bars.push({ key: section.sectionId, value: change });
    }
  }
  return bars.length > 0 ? { kind: 'changes', bars } : undefined;
}

export interface SectionTrendCounts {
  faster: number;
  slower: number;
}

/** One summary whose rows retain every eligible section and sport. */
export function generateSectionTrendInsights(
  sectionTrends: SectionTrendData[],
  coveredPairs: Set<string>,
  now: number,
  t: TFunc,
  engineCounts?: SectionTrendCounts
): Insight[] {
  const sections = engineCounts
    ? [...sectionTrends]
    : fallbackEligible(sectionTrends, coveredPairs);
  sections.sort(
    (a, b) =>
      (b.ranking?.relevance ?? 0) - (a.ranking?.relevance ?? 0) ||
      b.traversalCount - a.traversalCount
  );
  const [best] = sections;
  if (!best) return [];
  const faster = engineCounts?.faster ?? sections.filter((section) => section.trend > 0).length;
  const slower = engineCounts?.slower ?? sections.filter((section) => section.trend < 0).length;
  const newestAge = sections.reduce(
    (age, section) => Math.min(age, section.daysSinceLast ?? 0),
    Infinity
  );
  const history = sectionChanges(sections);
  const counts = {
    faster: t('insights.sectionTrendFaster', { count: faster }),
    slower: t('insights.sectionTrendSlower', { count: slower }),
  };

  // A tie between faster and slower sections is no improvement.
  const direction = faster > slower ? 'up' : slower > faster ? 'down' : 'flat';
  const verdict = faster > slower ? 'improved' : slower > faster ? 'declined' : 'flat';

  return [
    makeInsight({
      id: 'section_trend-summary',
      category: 'section_trend',
      priority: 3,
      icon: verdictIcon(verdict, direction),
      iconTone: verdictRung(verdict),
      title: t('insights.sectionTrendSummary', counts),
      line: t('insights.line.sectionTrend', counts),
      timestamp: now,
      confidence: confidenceFrom('section_trend', best.traversalCount),
      meta: {
        sourceTimestamp: now - newestAge * TIME.DAY,
        comparisonKind: 'self',
        repetitionCount: best.traversalCount,
      },
      supportingData: {
        sections: supportingSections(sections),
        ...(history ? { history } : {}),
      },
      methodology: {
        description: t('insights.methodology.sectionTrend'),
      },
    }),
  ];
}
