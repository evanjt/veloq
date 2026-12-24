/**
 * An insight as the engine decided it, before it has words.
 *
 * The engine sends each candidate with a message key and its arguments, and no
 * sentence. What qualifies, its order and its figures are the engine's; this
 * side only reads them back.
 */
import type { FfiInsightCandidate, FfiRouteInsight } from 'veloqrs';

import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';

import type { SectionChangeInput } from '../generators/sectionChanged';
import type { SectionTrendData, SupportingTrend, TFunc } from '../types';

export type InsightCandidate = FfiInsightCandidate;

/** What a card is worded from besides its candidate. */
export interface WordingContext {
  t: TFunc;
  /** Generation time, epoch ms. */
  now: number;
  /** The section trend rows the bundle carries, which a section card's sheet lists. */
  sectionTrends: readonly SectionTrendData[];
  /**
   * The route rows the bundle carries, which a route card lists. None when
   * route matching is off, so no route card is worded.
   */
  routeInsights?: readonly FfiRouteInsight[] | undefined;
  /**
   * The ledger's changes the bundle carries, named and with their lines. None
   * while the library holds no sections, so no changed-section card is worded.
   */
  sectionChanges?: readonly SectionChangeInput[] | undefined;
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
  return optionalNumberArg(candidate, name) ?? 0;
}

/** A candidate's numeric argument, or nothing when it carries none by that name. */
export function optionalNumberArg(candidate: InsightCandidate, name: string): number | undefined {
  const value = candidate.args.find((arg) => arg.name === name)?.number;
  return value != null && Number.isFinite(value) ? value : undefined;
}

/** A candidate's text argument, or an empty string when it carries none by that name. */
export function textArg(candidate: InsightCandidate, name: string): string {
  return candidate.args.find((arg) => arg.name === name)?.text ?? '';
}

const DIRECTIONS: readonly string[] = ['up', 'down', 'flat'] satisfies TrendDirection[];
const VERDICTS: readonly string[] = [
  'improved',
  'declined',
  'flat',
  'moved',
] satisfies TrendVerdict[];

/**
 * The move a candidate reports, or none when it reports none or one this side
 * has no drawing for.
 */
export function candidateTrend(candidate: InsightCandidate): SupportingTrend | undefined {
  const { direction, verdict } = candidate;
  if (direction == null || verdict == null) return undefined;
  if (!DIRECTIONS.includes(direction) || !VERDICTS.includes(verdict)) return undefined;
  return { direction: direction as TrendDirection, verdict: verdict as TrendVerdict };
}
