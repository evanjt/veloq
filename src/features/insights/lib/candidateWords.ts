/**
 * The words for every insight the engine decides.
 *
 * This table is the one place a message key becomes a card: its words, its
 * icon and the sheet it opens. A key the table does not hold makes no card,
 * since a card worded from nothing would show its key.
 */
import type { Insight } from '../types';
import { EFFICIENCY_TREND_WORDS, efficiencyTrendInsight } from '../generators/efficiencyTrend';
import { FITNESS_MILESTONE_WORDS, fitnessMilestoneInsight } from '../generators/fitnessMilestone';
import { HRV_TREND_WORDS, hrvTrendInsight } from '../generators/hrvTrend';
import { PERIOD_COMPARISON_WORDS, periodComparisonInsight } from '../generators/periodComparison';
import { ROUTE_WORDS, routeInsight } from '../generators/routeInsights';
import { SECTION_PR_WORDS, sectionPrInsight } from '../generators/sectionPR';
import { STALE_PR_WORDS, stalePrInsight } from '../generators/stalePr';
import { STRENGTH_WORDS, strengthInsight } from '../generators/strength';
import { SECTION_CHANGED_WORDS, sectionChangedInsight } from '../generators/sectionChanged';
import { SECTION_TREND_WORDS, sectionTrendInsight } from '../generators/sectionTrend';
import type { InsightCandidate, LocaleKey, WordingContext } from './insightCandidate';

interface MessageWords {
  /** Every locale key the words read, which every locale must resolve. */
  localeKeys: readonly LocaleKey[];
  /** The card, or none when the bundle no longer holds what it lists. */
  word: (candidate: InsightCandidate, context: WordingContext) => Insight | null;
}

/** Words by the engine's message key. */
export const MESSAGE_WORDS: Readonly<Record<string, MessageWords>> = {
  'section_pr.record': { localeKeys: SECTION_PR_WORDS, word: sectionPrInsight },
  'section_pr.faster': { localeKeys: SECTION_PR_WORDS, word: sectionPrInsight },
  'hrv_trend.rising': { localeKeys: HRV_TREND_WORDS, word: hrvTrendInsight },
  'hrv_trend.steady': { localeKeys: HRV_TREND_WORDS, word: hrvTrendInsight },
  'hrv_trend.falling': { localeKeys: HRV_TREND_WORDS, word: hrvTrendInsight },
  'hrv_trend.last_two_days': { localeKeys: HRV_TREND_WORDS, word: hrvTrendInsight },
  'period_comparison.week': { localeKeys: PERIOD_COMPARISON_WORDS, word: periodComparisonInsight },
  'period_comparison.average': {
    localeKeys: PERIOD_COMPARISON_WORDS,
    word: periodComparisonInsight,
  },
  'fitness_milestone.eftp_up': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'fitness_milestone.eftp_down': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'fitness_milestone.run_up': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'fitness_milestone.run_down': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'fitness_milestone.swim_up': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'fitness_milestone.swim_down': {
    localeKeys: FITNESS_MILESTONE_WORDS,
    word: fitnessMilestoneInsight,
  },
  'stale_pr.single': { localeKeys: STALE_PR_WORDS, word: stalePrInsight },
  'stale_pr.group': { localeKeys: STALE_PR_WORDS, word: stalePrInsight },
  'section_trend.summary': { localeKeys: SECTION_TREND_WORDS, word: sectionTrendInsight },
  'route.record': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.faster': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.slower': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.group': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'section_changed.recut': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.split': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.restored': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.reverted': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'efficiency_trend.moved': { localeKeys: EFFICIENCY_TREND_WORDS, word: efficiencyTrendInsight },
  'strength.snapshot': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
  'strength_balance.watch': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
  'strength_balance.imbalanced': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
  'strength_balance.one_sided': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
  'strength_progression.up': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
  'strength_progression.down': { localeKeys: STRENGTH_WORDS, word: strengthInsight },
};

/**
 * The cards the engine's candidates make, in the order it sent them. A card
 * whose words throw is left out, and the rest are still made.
 */
export function wordCandidates(
  candidates: readonly InsightCandidate[],
  context: WordingContext
): Insight[] {
  const insights: Insight[] = [];
  for (const candidate of candidates) {
    const words = MESSAGE_WORDS[candidate.key];
    if (!words) {
      console.warn(`[insights] no words for the engine's message ${candidate.key}`);
      continue;
    }
    try {
      const insight = words.word(candidate, context);
      if (insight) insights.push(insight);
    } catch (err) {
      console.error(`[insights] wording ${candidate.key} failed; its card is omitted:`, err);
    }
  }
  return insights;
}
