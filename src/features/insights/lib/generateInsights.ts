import type {
  EfficiencyTrend,
  FfiDroppedInsight,
  FfiInsightScore,
  FfiRouteInsight,
  HrvTrend,
  StalePrOpportunity,
} from 'veloqrs';
import type { StrengthProgressionRecord, StrengthSummary } from '@/features/strength/light';

import type { WellnessSourceKind } from '@/features/wellness';
import { sectionPairKey } from './sectionIdentity';
import { wordCandidates } from './candidateWords';
import type { InsightCandidate } from './insightCandidate';
import type { SectionChangeInput } from '../generators/sectionChanged';
import type {
  Insight,
  PeriodComparison,
  PeriodStats,
  FtpTrend,
  PaceTrend,
  SectionPR,
  SectionRankingEntry,
  SectionTrendData,
  TFunc,
  WeeklyTotal,
} from '../types';

/**
 * The insights list, worded. The engine gates, scores, caps and merges the
 * candidates (`persistence/insights/rank.rs`) and sends the ones the list
 * shows in the order it shows them; this puts each into words and draws
 * nothing it was not sent.
 */

export interface InsightInputData {
  currentPeriod: PeriodStats | null;
  previousPeriod: PeriodStats | null;
  ftpTrend: FtpTrend | null;
  paceTrend: PaceTrend | null;
  swimPaceTrend?: PaceTrend | null;
  /** The athlete's unit preference; pace cards read per mile and per 100 yd when false. */
  isMetric?: boolean;
  recentPRs: SectionPR[];
  /** Every eligible section trend per sport, which a section card's sheet lists. */
  sectionTrends: SectionTrendData[];
  /**
   * The engine's ranking per (section, sport), joined onto each card that names
   * a pair. It carries the pairs the trend batch leaves out, such as a record's.
   */
  sectionRankings?: readonly SectionRankingEntry[];
  /** The insights the list shows, ranked by the engine, each with a message key and no words yet. */
  engineCandidates?: readonly InsightCandidate[] | undefined;
  /** Each shown candidate's score, one per candidate and in its order. */
  engineScores?: readonly FfiInsightScore[] | undefined;
  /** The candidates the engine left out, with why. */
  engineDropped?: readonly FfiDroppedInsight[] | undefined;
  /** The ledger's changes, named and with their lines, which a changed-section card draws. */
  sectionChanges?: SectionChangeInput[];
  /** Every route bucket with a recent record or a trend, which a route card lists. */
  routeInsights?: readonly FfiRouteInsight[] | undefined;
  /** The HRV verdict, as the engine read it over the bundle's window. */
  hrvTrend?: HrvTrend | null;
  /** The source that serves the library's wellness, which the HRV card names. */
  hrvSource?: WellnessSourceKind;
  /** Stale-PR opportunities, already excluding the sections `recentPRs` covers. */
  stalePrOpportunities?: StalePrOpportunity[];
  chronicPeriod?: PeriodStats | null;
  /**
   * The weekly totals, oldest first, as the engine cut them.
   */
  chronicWeeks?: WeeklyTotal[];
  /** This week against last, as the engine took it. */
  weekOverWeek?: PeriodComparison | null;
  /** Last week against the chronic weekly average, as the engine took it. */
  weekAgainstChronic?: PeriodComparison | null;
  /** Efficiency trends from the engine, already filtered and capped. */
  efficiencyTrends?: EfficiencyTrend[];
  /** Four-week strength rollup. Null when the athlete logs no strength work. */
  strengthMonthly?: StrengthSummary | null;
  /** Per-week strength rollups backing the progression candidates. */
  strengthWeekly?: StrengthSummary[];
  /** The engine's per-muscle ranking over those weeks. */
  strengthProgressions?: StrengthProgressionRecord[];
}

// ---------------------------------------------------------------------------
// The last list - exposed for the debug panel
// ---------------------------------------------------------------------------

/** A shown card with the score the engine gave it. */
interface ShownInsight {
  insight: Insight;
  score: FfiInsightScore | undefined;
}

interface InsightOutcome {
  /** What the screen draws, in its order. */
  shown: ShownInsight[];
  /** What the engine left out, and why. */
  dropped: readonly FfiDroppedInsight[];
}

/**
 * The last list worded, so the development panel shows every card the engine
 * kept and left out without asking it again. A module singleton: wording is
 * already memoised upstream.
 */
let _lastOutcome: InsightOutcome | null = null;

export function getLastInsightOutcome(): InsightOutcome | null {
  return _lastOutcome;
}

// ---------------------------------------------------------------------------
// Main function
// ---------------------------------------------------------------------------

export function generateInsights(data: InsightInputData, t: TFunc): Insight[] {
  const now = Date.now();
  const context = {
    t,
    now,
    isMetric: data.isMetric,
    recentPRs: data.recentPRs,
    hrvTrend: data.hrvTrend,
    hrvSource: data.hrvSource,
    periods:
      data.currentPeriod && data.previousPeriod
        ? {
            current: data.currentPeriod,
            previous: data.previousPeriod,
            weeks: data.chronicWeeks ?? [],
            weekOverWeek: data.weekOverWeek ?? null,
            weekAgainstChronic: data.weekAgainstChronic ?? null,
          }
        : undefined,
    fitness: {
      ftp: data.ftpTrend,
      runPace: data.paceTrend,
      swimPace: data.swimPaceTrend ?? null,
    },
    stalePrOpportunities: data.stalePrOpportunities,
    sectionTrends: data.sectionTrends,
    routeInsights: data.routeInsights,
    sectionChanges: data.sectionChanges,
    efficiencyTrends: data.efficiencyTrends,
    strength: data.strengthMonthly
      ? {
          monthly: data.strengthMonthly,
          weekly: data.strengthWeekly ?? [],
          progressions: data.strengthProgressions ?? [],
        }
      : undefined,
  };

  // Every card the engine kept, worded in the order it ranked them. A card
  // whose words fail is left out and the rest are still made.
  const scores = data.engineScores ?? [];
  const shown: ShownInsight[] = (data.engineCandidates ?? []).flatMap((candidate, index) =>
    wordCandidates([candidate], context).map((insight) => ({ insight, score: scores[index] }))
  );

  // The engine's read on the section behind a card, which its sheet draws as
  // the reasons it was chosen. A ranking is one sport's, so the join is on the
  // (section, sport) pair: the card's sport is the one its own supporting
  // section names.
  const rankingByPair = new Map(
    (data.sectionRankings ?? []).map((entry) => [
      sectionPairKey(entry.sectionId, entry.sportType),
      entry.ranking,
    ])
  );
  for (const { insight } of shown) {
    const id = insight.meta?.sectionId;
    if (!id || insight.meta?.ranking) continue;
    const sport = insight.supportingData?.sections?.find((s) => s.sectionId === id)?.sportType;
    const ranking = rankingByPair.get(sectionPairKey(id, sport));
    if (ranking && insight.meta) insight.meta.ranking = ranking;
  }

  _lastOutcome = { shown, dropped: data.engineDropped ?? [] };
  return shown.map(({ insight }) => insight);
}
