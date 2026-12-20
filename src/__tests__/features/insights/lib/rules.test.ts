import { FfiSportFamily, type FfiLayoutBlock } from 'veloqrs';
import type { Insight } from '@/types';
import { INSIGHTS_CONFIG } from '@/features/insights/lib/config';
import {
  applyMixAndCap,
  hiddenInsightBlocks,
  insightsEmptyState,
  layoutWithHidden,
  passesRecency,
  passesRepetition,
  scoreInsight,
  signalScore,
  specificityScore,
  temporalSelfScore,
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
    vaultIt('passes when sourceTimestamp is absent (opt-in gate)', () => {
      const insight = makeInsight();
      expect(passesRecency(insight, NOW).passed).toBe(true);
    });

    vaultIt('passes when event is fresh', () => {
      const insight = makeInsight({
        meta: { sourceTimestamp: NOW - 3 * DAY_MS },
      });
      expect(passesRecency(insight, NOW).passed).toBe(true);
    });

    vaultIt('rejects when event exceeds activeWindowDays', () => {
      const insight = makeInsight({
        category: 'section_trend',
        meta: { sourceTimestamp: NOW - 45 * DAY_MS }, // 28-day window default
      });
      const result = passesRecency(insight, NOW);
      expect(result.passed).toBe(false);
      expect(result.reason).toBe('recency_too_old');
    });

    vaultIt('section_pr uses its tighter 14-day window', () => {
      const old = makeInsight({
        category: 'section_pr',
        meta: { sourceTimestamp: NOW - 20 * DAY_MS },
      });
      expect(passesRecency(old, NOW).passed).toBe(false);
      const fresh = makeInsight({
        category: 'section_pr',
        meta: { sourceTimestamp: NOW - 3 * DAY_MS },
      });
      expect(passesRecency(fresh, NOW).passed).toBe(true);
    });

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

  describe('rules.passesRepetition (G3)', () => {
    vaultIt('passes when category has no repetition requirement', () => {
      const insight = makeInsight({
        category: 'hrv_trend',
        meta: { repetitionCount: 0 },
      });
      expect(passesRepetition(insight).passed).toBe(true);
    });

    vaultIt('accepts section_trend at or above min', () => {
      const insight = makeInsight({
        category: 'section_trend',
        meta: { repetitionCount: 3 },
      });
      expect(passesRepetition(insight).passed).toBe(true);
    });
  });

  describe('rules.specificityScore (R5)', () => {
    vaultIt('awards all3 bonus when the copy carries a number, a place and a past moment', () => {
      const insight = makeInsight({
        title: 'Sunday Climb 6s faster',
        meta: { placeName: 'Sunday Climb', sourceTimestamp: NOW - 3 * DAY_MS },
      });
      expect(specificityScore(insight)).toBe(10);
    });

    vaultIt('awards any2 bonus for partial specificity', () => {
      const insight = makeInsight({
        title: 'Sunday Climb 6s faster',
        meta: { placeName: 'Sunday Climb', sourceTimestamp: NOW },
      });
      expect(specificityScore(insight)).toBe(5);
    });

    it('returns 0 when the copy carries none of them', () => {
      const insight = makeInsight({ title: 'Keep going', meta: {} });
      expect(specificityScore(insight)).toBe(0);
    });

    vaultIt('returns 0 when meta missing', () => {
      expect(specificityScore(makeInsight())).toBe(0);
    });
  });

  describe('rules.signalScore (R6)', () => {
    vaultIt('peaks in the flow corridor', () => {
      const insight = makeInsight({ meta: { signalDelta: 1.0 } });
      expect(signalScore(insight)).toBe(10);
    });

    // A delta below the floor scores what an absence scores. Measuring an honest
    // small change may help or be neutral, never cost, as with confidence.
    it('scores below-floor noise as an absence does', () => {
      const insight = makeInsight({ meta: { signalDelta: 0.2 } });
      expect(signalScore(insight)).toBe(0);
      expect(signalScore(makeInsight())).toBe(signalScore(insight));
    });

    vaultIt('gives small credit above ceiling', () => {
      const insight = makeInsight({ meta: { signalDelta: 3.0 } });
      expect(signalScore(insight)).toBe(3);
    });

    vaultIt('returns 0 when delta missing', () => {
      expect(signalScore(makeInsight())).toBe(0);
    });
  });

  describe('rules.temporalSelfScore (R7)', () => {
    vaultIt('bonuses self-comparison', () => {
      const insight = makeInsight({ meta: { comparisonKind: 'self' } });
      expect(temporalSelfScore(insight)).toBe(5);
    });

    vaultIt('returns 0 for other comparisons', () => {
      const insight = makeInsight({ meta: { comparisonKind: 'other' } });
      expect(temporalSelfScore(insight)).toBe(0);
    });
  });

  describe('rules.scoreInsight', () => {
    vaultIt('combines base, category, specificity, temporal-self, signal', () => {
      const insight = makeInsight({
        category: 'section_pr',
        priority: 1,
        confidence: 1,
        title: 'Sunday Climb 6s faster',
        meta: {
          placeName: 'Sunday Climb',
          sourceTimestamp: NOW - 3 * DAY_MS,
          comparisonKind: 'self',
          signalDelta: 1.0,
        },
      });
      const { score, breakdown } = scoreInsight(insight);
      // base = (6 - 1) * 25 = 125, confidence = 1 * 30 = 30
      // category section_pr = 15
      // specificity all3 = 10
      // temporalSelf = 5
      // signal in corridor = 10
      // total = 195
      expect(breakdown.base).toBe(125);
      expect(breakdown.confidence).toBe(30);
      expect(breakdown.category).toBe(15);
      expect(breakdown.specificity).toBe(10);
      expect(breakdown.temporalSelf).toBe(5);
      expect(breakdown.signal).toBe(10);
      expect(score).toBe(195);
    });

    vaultIt('lets a typical computed spread carry an insight across one priority boundary', () => {
      const founded = scoreInsight(
        makeInsight({ category: 'efficiency_trend', priority: 2, confidence: 1 })
      );
      const bare = scoreInsight(makeInsight({ category: 'period_comparison', priority: 1 }));
      expect(founded.score).toBeGreaterThan(bare.score);
    });

    vaultIt('keeps priority deciding between insights whose computed terms match', () => {
      const higher = scoreInsight(makeInsight({ priority: 1, confidence: 0.5 }));
      const lower = scoreInsight(makeInsight({ priority: 2, confidence: 0.5 }));
      expect(higher.score - lower.score).toBe(25);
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

    vaultIt('enforces per-category cap', () => {
      const scored = [
        mk('a', 'section_trend', 100),
        mk('b', 'section_trend', 90),
        mk('c', 'section_trend', 80),
      ];
      const { kept, dropped } = applyMixAndCap(scored);
      // Default section_trend cap is INSIGHTS_CONFIG.surface.maxPerCategory = 2
      expect(kept).toHaveLength(2);
      expect(dropped).toHaveLength(1);
      expect(dropped[0].reason).toBe('category_cap');
    });

    vaultIt('uses section_pr override (3) instead of default cap (2)', () => {
      const scored = [
        mk('a', 'section_pr', 100),
        mk('b', 'section_pr', 90),
        mk('c', 'section_pr', 80),
        mk('d', 'section_pr', 70),
      ];
      const { kept, dropped } = applyMixAndCap(scored);
      expect(kept).toHaveLength(3);
      expect(dropped).toHaveLength(1);
    });

    vaultIt('enforces total surface cap when categories leave room', () => {
      // Use many distinct categories so maxPerCategory doesn't dominate.
      const categories = [
        'section_pr',
        'efficiency_trend',
        'stale_pr',
        'fitness_milestone',
        'hrv_trend',
        'section_trend',
        'strength_balance',
        'period_comparison',
        'strength_progression',
      ] as const;
      const scored = Array.from({ length: 20 }, (_, i) =>
        mk(`i${i}`, categories[i % categories.length], 100 - i)
      );
      const { kept, dropped } = applyMixAndCap(scored);
      expect(kept).toHaveLength(INSIGHTS_CONFIG.surface.maxTotal);
      expect(dropped.some((d) => d.reason === 'surface_cap' || d.reason === 'category_cap')).toBe(
        true
      );
    });

    vaultIt('per-category cap bounds the total when few categories exist', () => {
      // 3 categories × maxPerCategory=2 = 6 kept (below maxTotal=8).
      const scored = Array.from({ length: 20 }, (_, i) =>
        mk(
          `i${i}`,
          (['hrv_trend', 'fitness_milestone', 'period_comparison'] as const)[i % 3],
          100 - i
        )
      );
      const { kept } = applyMixAndCap(scored);
      expect(kept).toHaveLength(3 * INSIGHTS_CONFIG.surface.maxPerCategory);
    });

    vaultIt('sorts by score descending, ties broken by priority', () => {
      const scored = [
        mk('low', 'hrv_trend', 50),
        mk('high', 'fitness_milestone', 200),
        mk('mid', 'period_comparison', 100),
      ];
      const { kept } = applyMixAndCap(scored);
      expect(kept.map((i) => i.id)).toEqual(['high', 'mid', 'low']);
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

  describe('section trend recency (G1 applied to section_trend)', () => {
    vaultIt('drops sections with daysSinceLast outside activeWindowDays', () => {
      const stale = sectionTrend('stale', 90, 5, 1);
      const result = generateSectionTrendInsights([stale], new Set(), NOW, mockT);
      expect(result).toHaveLength(0);
    });

    vaultIt('keeps a recently-visited old section (event recency, not section age)', () => {
      const freshEffort = sectionTrend('recent', 1, 5, 1);
      const result = generateSectionTrendInsights([freshEffort], new Set(), NOW, mockT);
      expect(result).toHaveLength(1);
      expect(result[0].supportingData?.sections?.[0]?.sectionId).toBe('recent');
    });

    vaultIt('keeps section when daysSinceLast is unknown (not filtered out)', () => {
      const unknown = sectionTrend('unknown', undefined, 5, 1);
      const result = generateSectionTrendInsights([unknown], new Set(), NOW, mockT);
      expect(result).toHaveLength(1);
    });

    vaultIt('boundary: exactly at activeWindowDays passes, 1 day beyond rejects', () => {
      const boundary = INSIGHTS_CONFIG.activeWindowDays;
      const atBoundary = sectionTrend('at', boundary, 5, 1);
      const justBeyond = sectionTrend('beyond', boundary + 1, 5, 1);

      expect(generateSectionTrendInsights([atBoundary], new Set(), NOW, mockT)).toHaveLength(1);
      expect(generateSectionTrendInsights([justBeyond], new Set(), NOW, mockT)).toHaveLength(0);
    });

    vaultIt('attaches meta.sourceTimestamp matching daysSinceLast', () => {
      const section = sectionTrend('s1', 7, 5, 1);
      const [insight] = generateSectionTrendInsights([section], new Set(), NOW, mockT);
      expect(insight.meta?.sourceTimestamp).toBe(NOW - 7 * 86_400_000);
      expect(insight.meta?.comparisonKind).toBe('self');
      expect(insight.meta?.repetitionCount).toBe(5);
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

    vaultIt('keeps section measurements on the drill-down row', () => {
      const [insight] = generateSectionTrendInsights([ranked('s1', scores)], new Set(), NOW, mockT);
      expect(insight.supportingData?.sections?.[0]).toMatchObject({
        bestTime: 110,
        traversalCount: 5,
      });
    });

    vaultIt('does not present one row ranking as the summary ranking', () => {
      const [insight] = generateSectionTrendInsights([ranked('s1', scores)], new Set(), NOW, mockT);
      expect(insight.meta?.ranking).toBeUndefined();
    });

    vaultIt('carries the scores onto the supporting section', () => {
      const [insight] = generateSectionTrendInsights([ranked('s1', scores)], new Set(), NOW, mockT);
      expect(insight.supportingData?.sections?.[0].ranking).toEqual(scores);
    });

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

    vaultIt('omits the breakdown when the engine supplied no scores', () => {
      const [insight] = generateSectionTrendInsights(
        [sectionTrend('bare', 3, 5, 1)],
        new Set(),
        NOW,
        mockT
      );
      expect(insight.supportingData?.sections?.[0].ranking).toBeUndefined();
      expect(insight.meta?.ranking).toBeUndefined();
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

    vaultIt('keeps a section_pr event at exactly its own window and drops it a day later', () => {
      const max = cfg.recency.section_pr?.max as number;
      expect(passesRecency(aged('section_pr', max), NOW).passed).toBe(true);
      expect(passesRecency(aged('section_pr', max + 1), NOW).passed).toBe(false);
    });

    vaultIt('drops a stale_pr event a day under its minimum and keeps it at the minimum', () => {
      const min = cfg.recency.stale_pr?.min as number;
      const under = passesRecency(aged('stale_pr', min - 1), NOW);
      expect(under.passed).toBe(false);
      expect(under.reason).toBe('recency_too_recent');
      expect(passesRecency(aged('stale_pr', min), NOW).passed).toBe(true);
    });

    vaultIt('scores the signal corridor inclusively at both ends', () => {
      const { signalFloorDelta: floor, signalCeilingDelta: ceiling } = cfg.thresholds;
      const at = (signalDelta: number) => signalScore(makeInsight({ meta: { signalDelta } }));
      expect(at(floor)).toBe(10);
      expect(at(-floor)).toBe(10);
      expect(at(ceiling)).toBe(10);
      expect(at(floor - 0.01)).toBe(0);
      expect(at(ceiling + 0.01)).toBe(3);
    });

    vaultIt.each([
      ['efficiency_trend', cfg.repetition.efficiency_trend_min],
      ['stale_pr', cfg.repetition.stale_pr_min_lifetime],
    ] as const)('requires %s repetition of exactly the configured minimum', (category, min) => {
      const withCount = (repetitionCount: number) =>
        makeInsight({ category, meta: { repetitionCount } });
      expect(passesRepetition(withCount(min - 1)).passed).toBe(false);
      expect(passesRepetition(withCount(min - 1)).reason).toBe('repetition_below_min');
      expect(passesRepetition(withCount(min)).passed).toBe(true);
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

  vaultIt('scores an insight that names nothing at zero', () => {
    expect(specificityScore(insight({ title: 'Keep going' }))).toBe(0);
  });

  vaultIt('reads the subtitle and the body, not the title alone', () => {
    const inSubtitle = insight({
      title: 'Sunday Climb getting faster',
      subtitle: '6 seconds off',
      meta: PLACE,
    });
    const inBody = insight({
      title: 'Sunday Climb getting faster',
      body: '6 seconds off',
      meta: PLACE,
    });

    expect(specificityScore(inSubtitle)).toBe(any2);
    expect(specificityScore(inBody)).toBe(any2);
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
