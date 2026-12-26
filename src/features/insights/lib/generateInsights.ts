import type { EfficiencyTrend, FfiRouteInsight, HrvTrend, StalePrOpportunity } from 'veloqrs';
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
import { INSIGHTS_CONFIG } from './config';
import {
  applyMixAndCap,
  passesRecency,
  scoreInsight,
  type DropRecord,
  type GateReason,
  type ScoredInsight,
} from './rules';

// Re-export for tests and consumers

/**
 * Insight pipeline: word the engine's candidates → hard gate (G1) → score
 * (R5–R8) → diversity cap (D9–D10). Every rule is a pure function in
 * `rules.ts`, and every threshold of the ranking is in `config.ts`.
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
  /** The insights the engine decided, each with a message key and no words yet. */
  engineCandidates?: readonly InsightCandidate[] | undefined;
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
  /**
   * The categories the athlete has hidden on the Insights tab, by layout block id, which is the
   * category's id. A hidden category's candidates are gated before scoring and the surface cap, so
   * they take no slot. Absent hides nothing.
   */
  hiddenCategories?: ReadonlySet<string>;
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
// Pipeline outcome - exposed for the debug panel
// ---------------------------------------------------------------------------

interface PipelineOutcome {
  kept: Insight[];
  rejected: { insight: Insight; reason: GateReason }[];
  scored: ScoredInsight[];
  capDropped: DropRecord[];
  /**
   * What the screen actually renders, in the order it renders it.
   * `kept` is the pipeline's output, and consolidation runs after it: it drops
   * on the section story cap and the duplicate-section rule, and reorders what
   * is left. Null until consolidation has run for this generation.
   */
  consolidated: Insight[] | null;
  consolidationDropped: ConsolidationDrop[];
}

export interface ConsolidationDrop {
  insight: Insight;
  reason: string;
}

/**
 * Last pipeline outcome - captured so the dev debug panel can render the full
 * candidate list (kept, rejected, cap-dropped) without re-running generation.
 * Intentionally a module singleton: generation is already memoised upstream.
 */
let _lastOutcome: PipelineOutcome | null = null;

export function getLastInsightOutcome(): PipelineOutcome | null {
  return _lastOutcome;
}

/**
 * Record what consolidation did to the pipeline's output. Called by
 * `consolidateInsights`, which runs downstream of generation, so the debug
 * panel sees the list the screen shows rather than the one the pipeline
 * handed on.
 */
export function recordConsolidation(kept: Insight[], dropped: ConsolidationDrop[]): void {
  if (!_lastOutcome) return;
  _lastOutcome = { ..._lastOutcome, consolidated: kept, consolidationDropped: dropped };
}

function logInsightGeneration(outcome: PipelineOutcome): void {
  if (!INSIGHTS_CONFIG.debug.logCandidates) return;

  const total = outcome.scored.length + outcome.rejected.length;
  // eslint-disable-next-line no-console
  console.log('\n[INSIGHTS] ═══════════════════════════════════════');
  // eslint-disable-next-line no-console
  console.log(
    `[INSIGHTS] ${total} candidates → ${outcome.kept.length} kept, ${outcome.rejected.length} gated, ${outcome.capDropped.length} capped`
  );

  for (const r of outcome.rejected) {
    // eslint-disable-next-line no-console
    console.log(`[INSIGHTS] [GATED ] ${r.insight.category}/${r.insight.id} - ${r.reason}`);
  }
  for (const s of outcome.scored) {
    const capped = outcome.capDropped.find((d) => d.insight.id === s.insight.id);
    const status = capped ? 'CAPPED' : '  KEPT';
    const reason = capped ? ` (${capped.reason})` : '';
    // eslint-disable-next-line no-console
    console.log(
      `[INSIGHTS] [${status}] ${s.insight.category}/${s.insight.id} - score=${s.score.toFixed(0)} (base=${s.breakdown.base.toFixed(0)} conf=${s.breakdown.confidence.toFixed(0)} rank=${s.breakdown.ranking.toFixed(0)} cat=${s.breakdown.category} spec=${s.breakdown.specificity} self=${s.breakdown.temporalSelf} sig=${s.breakdown.signal})${reason}`
    );
  }
  // eslint-disable-next-line no-console
  console.log('[INSIGHTS] ═══════════════════════════════════════\n');
}

// ---------------------------------------------------------------------------
// Main function
// ---------------------------------------------------------------------------

export function generateInsights(data: InsightInputData, t: TFunc): Insight[] {
  const now = Date.now();

  // 1. Every card the engine decided, worded in the order it sent them, which
  //    is the order the ranking breaks a tie of scores in. A card whose words
  //    fail is left out and the rest are still made.
  const candidates: Insight[] = wordCandidates(data.engineCandidates ?? [], {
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
  });

  // 2. Hard gate (G1) - reject before scoring
  const rejected: { insight: Insight; reason: GateReason }[] = [];
  const passed: Insight[] = [];

  const hidden = data.hiddenCategories ?? new Set<string>();
  for (const insight of candidates) {
    if (hidden.has(insight.category)) {
      rejected.push({ insight, reason: 'hidden_category' });
      continue;
    }
    const gates = [passesRecency(insight, now)];
    const failed = gates.find((g) => !g.passed);
    if (failed && failed.reason) {
      rejected.push({ insight, reason: failed.reason });
    } else {
      passed.push(insight);
    }
  }

  // R9 wants the engine's read on the section behind each insight, and the
  // ranked read the bundle carries is where it is. Joined here rather than
  // threaded through five generators: the other four know a section id and
  // nothing else. A ranking is one sport's, so the join is on the (section,
  // sport) pair: the card's sport is the one its own supporting section names.
  const rankingByPair = new Map(
    (data.sectionRankings ?? []).map((entry) => [
      sectionPairKey(entry.sectionId, entry.sportType),
      entry.ranking,
    ])
  );
  for (const insight of passed) {
    const id = insight.meta?.sectionId;
    if (!id || insight.meta?.ranking) continue;
    const sport = insight.supportingData?.sections?.find((s) => s.sectionId === id)?.sportType;
    const ranking = rankingByPair.get(sectionPairKey(id, sport));
    if (ranking && insight.meta) insight.meta.ranking = ranking;
  }

  // 3. Score (R5–R9 inside scoreInsight)
  const scored = passed.map((i) => scoreInsight(i));

  // 4. Diversity + surface cap (D9, D10)
  const { kept, dropped: capDropped } = applyMixAndCap(scored);

  const outcome: PipelineOutcome = {
    kept,
    rejected,
    scored,
    capDropped,
    consolidated: null,
    consolidationDropped: [],
  };
  _lastOutcome = outcome;
  logInsightGeneration(outcome);

  return kept;
}
