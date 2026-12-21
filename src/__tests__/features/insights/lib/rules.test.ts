import { FfiSportFamily, type FfiLayoutBlock } from 'veloqrs';
import type { Insight } from '@/types';
import { INSIGHTS_CONFIG } from '@/features/insights/lib/config';
import {
  applyMixAndCap,
  hiddenInsightBlocks,
  insightsEmptyState,
  layoutWithHidden,
  passesRecency,
  signalScore,
  specificityScore,
} from '@/features/insights/lib/rules';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import type {
  SectionRankingScores,
  SectionTrendData,
  Insight as InsightInsightSpecificity,
} from '@/features/insights/types';

const DAY_MS = 86_400_000;

const NOW = 1_700_000_000_000;

const mockT = (key: string, params?: Record<string, string | number>): string => {
  if (!params) return key;
  const paramStr = Object.entries(params)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ');
  return `${key} {${paramStr}}`;
};

function sectionTrend(
  id: string,
  daysSinceLast: number | undefined,
  traversalCount = 5,
  trendDir: -1 | 0 | 1 = 1
): SectionTrendData {
  return {
    sectionId: id,
    sectionName: `Section ${id}`,
    trend: trendDir,
    medianRecentSecs: 120,
    bestTimeSecs: 110,
    traversalCount,
    daysSinceLast,
  };
}

function makeInsight(overrides: Partial<Insight> = {}): Insight {
  return {
    id: 'test',
    category: 'section_trend',
    priority: 2,
    title: 'Test insight',
    line: 'Test insight',
    icon: 'trending-up',
    iconTone: 'neutral',
    timestamp: NOW,
    isNew: false,
    ...overrides,
  };
}

const { all3, any2 } = INSIGHTS_CONFIG.scoring.specificityBonus;

function insight(fields: Partial<InsightInsightSpecificity>): InsightInsightSpecificity {
  return {
    id: 'i',
    category: 'section_trend',
    priority: 2,
    title: '',
    icon: 'x',
    iconTone: 'neutral',
    timestamp: 0,
    isNew: false,
    confidence: null,
    ...fields,
  } as InsightInsightSpecificity;
}

const PLACE = { placeName: 'Sunday Climb' };

describe('insightRules', () => {
  // fixed epoch for deterministic tests

  describe('rules.passesRecency (G1)', () => {
    it('stale_pr rejects events that are too recent', () => {
      const tooFresh = makeInsight({
        category: 'stale_pr',
        meta: { sourceTimestamp: NOW - 5 * DAY_MS },
      });
      const result = passesRecency(tooFresh, NOW);
      expect(result.passed).toBe(false);
      expect(result.reason).toBe('recency_too_recent');
    });

    it('stale_pr accepts events inside its min-max window', () => {
      const goodStaleness = makeInsight({
        category: 'stale_pr',
        meta: { sourceTimestamp: NOW - 90 * DAY_MS },
      });
      expect(passesRecency(goodStaleness, NOW).passed).toBe(true);
    });
  });

  describe('rules.specificityScore (R5)', () => {
    it('returns 0 when the copy carries none of them', () => {
      const insight = makeInsight({ title: 'Keep going', meta: {} });
      expect(specificityScore(insight)).toBe(0);
    });
  });

  describe('rules.signalScore (R6)', () => {
    // A delta below the floor scores what an absence scores. Measuring an honest
    // small change may help or be neutral, never cost, as with confidence.
    it('scores below-floor noise as an absence does', () => {
      const insight = makeInsight({ meta: { signalDelta: 0.2 } });
      expect(signalScore(insight)).toBe(0);
      expect(signalScore(makeInsight())).toBe(signalScore(insight));
    });
  });

  describe('rules.applyMixAndCap (D9, D10)', () => {
    const mk = (id: string, category: Insight['category'], score: number) => ({
      insight: makeInsight({ id, category }),
      score,
      breakdown: {
        base: 0,
        confidence: 0,
        ranking: 0,
        category: 0,
        specificity: 0,
        temporalSelf: 0,
        signal: 0,
      },
    });

    it('reserves a category slot for an improvement without favouring neutral cards over a decline', () => {
      const decline = mk('decline', 'efficiency_trend', 100);
      decline.insight.supportingData = { trend: { direction: 'down', verdict: 'declined' } };
      const improvement = mk('improvement', 'efficiency_trend', 10);
      improvement.insight.supportingData = { trend: { direction: 'up', verdict: 'improved' } };
      const neutral = mk('neutral', 'efficiency_trend', 90);

      const withImprovement = applyMixAndCap([decline, neutral, improvement]);
      expect(withImprovement.kept.map((insight) => insight.id)).toEqual(['neutral', 'improvement']);
      expect(withImprovement.dropped[0].reason).toBe('category_cap');

      const withoutImprovement = applyMixAndCap([decline, neutral]);
      expect(withoutImprovement.kept.map((insight) => insight.id)).toEqual(['decline', 'neutral']);

      const lowerDecline = mk('lower-decline', 'efficiency_trend', 80);
      lowerDecline.insight.supportingData = { trend: { direction: 'down', verdict: 'declined' } };
      const twoDeclines = applyMixAndCap([decline, lowerDecline, improvement]);
      expect(twoDeclines.kept.map((insight) => insight.id)).toEqual(['decline', 'improvement']);
    });
  });

  describe('section trend summary tone', () => {
    const sections = [sectionTrend('s1', 3, 5, 1), sectionTrend('s2', 3, 5, -1)];
    const summary = (faster: number, slower: number) =>
      generateSectionTrendInsights(sections, new Set(), NOW, mockT, { faster, slower })[0];

    it('draws a tie as neutral with a minus icon', () => {
      expect(summary(3, 3)).toMatchObject({ icon: 'minus', iconTone: 'neutral' });
    });

    it('draws more faster than slower as positive', () => {
      expect(summary(4, 3)).toMatchObject({ icon: 'trending-up', iconTone: 'positive' });
    });

    it('draws more slower than faster as negative', () => {
      expect(summary(3, 4)).toMatchObject({ icon: 'trending-down', iconTone: 'negative' });
    });
  });

  describe('Ranking breakdown on section_trend insights', () => {
    const scores = {
      relevance: 0.82,
      recency: 0.7,
      improvement: 0.55,
      anomaly: 0.2,
      engagement: 0.4,
    };

    function ranked(
      id: string,
      ranking: SectionRankingScores,
      traversalCount = 5
    ): SectionTrendData {
      return { ...sectionTrend(id, 3, traversalCount, 1), ranking };
    }

    it('orders equal-trend candidates by relevance, not traversal count', () => {
      const weak = ranked('weak', { ...scores, relevance: 0.2 }, 50);
      const strong = ranked('strong', { ...scores, relevance: 0.9 }, 5);

      const result = generateSectionTrendInsights([weak, strong], new Set(), NOW, mockT);
      expect(result[0].supportingData?.sections?.map((s) => s.sectionId)).toEqual([
        'strong',
        'weak',
      ]);
    });

    it('falls back to traversal count when neither candidate is ranked', () => {
      const few = sectionTrend('few', 3, 5, 1);
      const many = sectionTrend('many', 3, 50, 1);

      const result = generateSectionTrendInsights([few, many], new Set(), NOW, mockT);
      expect(result[0].supportingData?.sections?.map((s) => s.sectionId)).toEqual(['many', 'few']);
    });
  });

  describe('section trend summary', () => {
    it('keeps every eligible section and sport in one card after the two-card surface cap', () => {
      const trends = Array.from({ length: 7 }, (_, index) => ({
        ...sectionTrend(`hill-${index}`, 2, 6, index < 5 ? 1 : -1),
        sportType: index === 1 ? 'Run' : 'Ride',
      }));
      const result = generateSectionTrendInsights(trends, new Set(), NOW, mockT);

      expect(result).toHaveLength(1);
      expect(result[0].supportingData?.sections).toHaveLength(7);
      expect(result[0].title).toContain('count: 5');
      expect(result[0].title).toContain('count: 2');
    });

    it('filters age and covered pairs before placing rows in the summary', () => {
      const candidates = [
        sectionTrend('fresh', 2, 6, 1),
        sectionTrend('stale', INSIGHTS_CONFIG.activeWindowDays + 1, 6, -1),
        sectionTrend('covered', 2, 6, -1),
      ];
      const result = generateSectionTrendInsights(candidates, new Set(['covered']), NOW, mockT);
      expect(result[0].supportingData?.sections?.map((section) => section.sectionId)).toEqual([
        'fresh',
      ]);
    });
  });

  describe('rule gate boundaries', () => {
    const cfg = INSIGHTS_CONFIG;
    const aged = (category: Insight['category'], days: number) =>
      makeInsight({ category, meta: { sourceTimestamp: NOW - days * DAY_MS } });

    it('keeps a section_trend event at exactly the window and drops it a day later', () => {
      const max = cfg.activeWindowDays;
      expect(passesRecency(aged('section_trend', max), NOW).passed).toBe(true);
      const over = passesRecency(aged('section_trend', max + 1), NOW);
      expect(over.passed).toBe(false);
      expect(over.reason).toBe('recency_too_old');
    });
  });
});

describe('insightSpecificity', () => {
  /**
   * Scenario: proximal specificity is worth ten points and eleven of fifteen emit
   * sites asserted it as a constant triple. An assertion is a claim about copy,
   * and the copy can stop honouring it: a locale that drops the number, or a
   * title rewritten to lose the section name, leaves the claim standing.
   *
   * Expected behaviour: the number and the place are read off the strings the
   * athlete actually sees, so copy that loses them loses the points with them.
   */

  // Two signals is where the score first moves: one alone is worth nothing.

  it('reads the number off the rendered copy, not off an assertion', () => {
    const withNumber = insight({ title: 'Sunday Climb 6 seconds faster', meta: PLACE });
    const withoutNumber = insight({ title: 'Sunday Climb getting faster', meta: PLACE });

    expect(specificityScore(withNumber)).toBe(any2);
    expect(specificityScore(withoutNumber)).toBe(0);
  });

  it('credits a place only when the place survives into the copy', () => {
    const named = insight({ title: 'Sunday Climb 6s faster', meta: PLACE });
    const dropped = insight({ title: 'A section is 6s faster', meta: PLACE });

    expect(specificityScore(named)).toBe(any2);
    expect(specificityScore(dropped)).toBe(0);
  });

  it('credits a date only when the insight is about a moment other than now', () => {
    const now = 1_700_000_000_000;
    const past = insight({
      title: 'Sunday Climb 6s faster',
      timestamp: now,
      meta: { placeName: 'Sunday Climb', sourceTimestamp: now - 3 * 86_400_000 },
    });
    const rightNow = insight({
      title: 'Sunday Climb 6s faster',
      timestamp: now,
      meta: { placeName: 'Sunday Climb', sourceTimestamp: now },
    });

    expect(specificityScore(past)).toBe(all3);
    expect(specificityScore(rightNow)).toBe(any2);
  });

  it('reads the row sentence the list draws, where a figure can live alone', () => {
    const now = 1_700_000_000_000;
    const rowOnly = insight({
      title: 'Cycling eFTP up',
      subtitle: 'Daily estimate from your power curve',
      line: 'Cycling eFTP +12 W to 252 W, from 240 W',
      timestamp: now,
      meta: { sourceTimestamp: now - 86_400_000 },
    });

    expect(specificityScore(rowOnly)).toBe(any2);
  });
});

/** Scenario: the athlete hides insight categories and the list ends up empty. Expected behaviour: the empty state names hidden categories, else keeps the training hint. */
const block = (id: string, shown = true): FfiLayoutBlock => ({
  id,
  shown,
  anchor: false,
  sportFamilies: [],
});

/** A category whose sport families are each on or off, as the layout read carries them. */
const withFamilies = (id: string, families: [FfiSportFamily, boolean][]): FfiLayoutBlock => ({
  ...block(id),
  sportFamilies: families.map(([family, on]) => ({ family, on })),
});

describe('insightsEmptyState', () => {
  it('names hidden categories when none is shown and there are no insights', () => {
    const blocks = [block('route', false), block('section_pr', false)];
    expect(insightsEmptyState(blocks, 0)).toEqual({ kind: 'hidden', count: 2 });
  });

  it('keeps the training hint when nothing is hidden', () => {
    expect(insightsEmptyState([block('route'), block('section_pr')], 0)).toEqual({
      kind: 'training',
    });
    expect(insightsEmptyState([], 0)).toEqual({ kind: 'training' });
  });

  it('is not empty when an insight shows', () => {
    expect(insightsEmptyState([block('route', false)], 1)).toEqual({ kind: 'insights' });
  });

  it('names a category whose every sport family is off as hidden', () => {
    const blocks = [
      withFamilies('section_trend', [
        [FfiSportFamily.Ride, false],
        [FfiSportFamily.Run, false],
      ]),
    ];
    expect(insightsEmptyState(blocks, 0)).toEqual({ kind: 'hidden', count: 1 });
  });
});

describe('hiddenInsightBlocks', () => {
  it('counts the hidden categories', () => {
    expect(hiddenInsightBlocks([block('a', false), block('b'), block('c', false)])).toBe(2);
  });

  it('counts a category only when every sport family it holds is off', () => {
    const blocks = [
      withFamilies('section_trend', [
        [FfiSportFamily.Ride, false],
        [FfiSportFamily.Run, false],
      ]),
      withFamilies('route', [
        [FfiSportFamily.Ride, false],
        [FfiSportFamily.Run, true],
      ]),
      withFamilies('stale_pr', []),
      block('c'),
    ];
    expect(hiddenInsightBlocks(blocks)).toBe(1);
  });
});

describe('layoutWithHidden', () => {
  it('hides one category and leaves the rest as they were', () => {
    const blocks = [block('a'), block('b', false), block('c')];
    expect(layoutWithHidden(blocks, 'c')).toEqual([
      { id: 'a', shown: true },
      { id: 'b', shown: false },
      { id: 'c', shown: false },
    ]);
  });
});
