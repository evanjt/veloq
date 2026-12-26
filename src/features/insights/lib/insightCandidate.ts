/**
 * An insight as the engine decided it, before it has words.
 *
 * The engine sends each candidate with a message key and its arguments, and no
 * sentence. What qualifies, its order and its figures are the engine's; this
 * side only reads them back.
 */
import type {
  EfficiencyTrend,
  FfiRouteInsight,
  FfiInsightCandidate,
  HrvTrend,
  StalePrOpportunity,
} from 'veloqrs';

import type { StrengthProgressionRecord, StrengthSummary } from '@/features/strength/light';
import type { WellnessSourceKind } from '@/shared/format/sourceKind';
import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';

import type { SectionChangeInput } from '../generators/sectionChanged';
import type {
  FtpTrend,
  PaceTrend,
  PeriodComparison,
  PeriodStats,
  SectionPR,
  SectionTrendData,
  SupportingTrend,
  TFunc,
  WeeklyTotal,
} from '../types';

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
  /** The athlete's unit preference; paces read per mile and per 100 yd when false. */
  isMetric?: boolean | undefined;
  /** The recent records, each with its decoded line. None while sections are off. */
  recentPRs?: readonly SectionPR[] | undefined;
  /** The HRV verdict. None while no source serves wellness, so no HRV card is worded. */
  hrvTrend?: HrvTrend | null | undefined;
  /** The source that serves the library's wellness, which the HRV card names. */
  hrvSource?: WellnessSourceKind | undefined;
  /** The weeks the volume card compares and draws. */
  periods?: PeriodsContext | undefined;
  /** The eFTP, running and swimming steps a milestone card states. */
  fitness?: FitnessContext | undefined;
  /** The records a fitness gain makes worth another go. */
  stalePrOpportunities?: readonly StalePrOpportunity[] | undefined;
  /** The heart rate trends at a matched pace. None while sections are off. */
  efficiencyTrends?: readonly EfficiencyTrend[] | undefined;
  /** The month and weeks of strength work. None with no strength work. */
  strength?: StrengthContext | undefined;
}

/** The weeks behind a volume card, as the bundle carries them. */
export interface PeriodsContext {
  current: PeriodStats;
  previous: PeriodStats;
  /** The weekly totals, oldest first, which the card draws as bars. */
  weeks: readonly WeeklyTotal[];
  weekOverWeek: PeriodComparison | null;
  weekAgainstChronic: PeriodComparison | null;
}

/** The fitness steps a milestone card states. */
interface FitnessContext {
  ftp: FtpTrend | null;
  runPace: PaceTrend | null;
  swimPace: PaceTrend | null;
}

/** The strength rollups the strength cards draw. */
interface StrengthContext {
  monthly: StrengthSummary;
  weekly: readonly StrengthSummary[];
  progressions: readonly StrengthProgressionRecord[];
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
