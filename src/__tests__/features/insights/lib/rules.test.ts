import { FfiSportFamily, type FfiLayoutBlock } from 'veloqrs';
import {
  hiddenInsightBlocks,
  insightsEmptyState,
  layoutWithHidden,
} from '@/features/insights/lib/rules';
import { sectionTrendCard } from '@/__tests__/__shared__/sectionTrendCandidate';
import type { SectionTrendData } from '@/features/insights/types';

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

// The gates, the score, the caps and the merge are the engine's, and their
// cases are in `persistence/insights/rank_tests.rs`.

describe('section trend summary tone', () => {
  const sections = [sectionTrend('s1', 3, 5, 1), sectionTrend('s2', 3, 5, -1)];
  const summary = (faster: number, slower: number) =>
    sectionTrendCard(sections, NOW, mockT, { faster, slower });

  it('draws a tie as neutral with a minus icon', () => {
    expect(summary(3, 3)).toMatchObject({ icon: 'minus', iconTone: 'neutral' });
  });

  it('draws more faster than slower as positive', () => {
    expect(summary(4, 3)).toMatchObject({ icon: 'trending-up', iconTone: 'positive' });
  });

  it('draws more slower than faster as negative', () => {
    expect(summary(3, 4)).toMatchObject({ icon: 'trending-down', iconTone: 'negative' });
  });

  it("words the read's counts, not the rows it lists", () => {
    expect(summary(5, 2).title).toContain('count: 5');
    expect(summary(5, 2).title).toContain('count: 2');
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
