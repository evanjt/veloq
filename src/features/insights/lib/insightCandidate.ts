/**
 * An insight as the engine decided it, before it has words.
 *
 * The engine sends each candidate with a message key and its arguments, and no
 * sentence. What qualifies, its order and its figures are the engine's; this
 * side only reads them back.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { SectionTrendData, TFunc } from '../types';

export type InsightCandidate = FfiInsightCandidate;

/** What a card is worded from besides its candidate. */
export interface WordingContext {
  t: TFunc;
  /** Generation time, epoch ms. */
  now: number;
  /** The section trend rows the bundle carries, which a section card's sheet lists. */
  sectionTrends: readonly SectionTrendData[];
}

/**
 * A locale key a message's words use. A plural key is read with a count, so the
 * bundles hold it under its plural forms rather than under the key itself.
 */
export interface LocaleKey {
  key: string;
  plural?: boolean;
}

/** A candidate's numeric argument, or zero when it carries none by that name. */
export function numberArg(candidate: InsightCandidate, name: string): number {
  return candidate.args.find((arg) => arg.name === name)?.number ?? 0;
}
