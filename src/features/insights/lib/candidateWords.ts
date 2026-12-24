/**
 * The words for every insight the engine decides.
 *
 * This table is the one place a message key becomes a card: its words, its
 * icon and the sheet it opens. A key the table does not hold makes no card,
 * since a card worded from nothing would show its key.
 */
import type { Insight } from '../types';
import { ROUTE_WORDS, routeInsight } from '../generators/routeInsights';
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
  'section_trend.summary': { localeKeys: SECTION_TREND_WORDS, word: sectionTrendInsight },
  'route.record': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.faster': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.slower': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'route.group': { localeKeys: ROUTE_WORDS, word: routeInsight },
  'section_changed.recut': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.split': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.restored': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
  'section_changed.reverted': { localeKeys: SECTION_CHANGED_WORDS, word: sectionChangedInsight },
};

/** The cards the engine's candidates make, in the order it sent them. */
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
    const insight = words.word(candidate, context);
    if (insight) insights.push(insight);
  }
  return insights;
}
