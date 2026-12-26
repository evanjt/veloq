/**
 * A candidate for every row a bundle carries, in the order the engine sends
 * them, for the suites that run the whole pipeline over a hand-written bundle.
 * Which rows qualify is the engine's, and its own tests hold that: a row
 * given here is a row the engine said. A bundle's own candidates, such as a
 * section trend or a route, keep their place among the rest.
 */
import type {
  FfiInsightCandidate,
  InsightsData,
  PeriodComparison as EnginePeriodComparison,
  PeriodStats,
} from 'veloqrs';

import type { InsightInputData } from '@/features/insights/lib/generateInsights';
import { LOAD_METRIC } from '@/features/insights/lib/engineEnums';
import type { PeriodComparison } from '@/features/insights/types';
import type { TrendDirection, TrendVerdict } from '@/shared/format/trend';
import {
  normaliseStrengthProgression,
  normaliseStrengthSummary,
} from '@/features/strength/lib/analysis';

import { efficiencyCandidate } from './efficiencyCandidate';
import { fitnessMilestoneCandidates } from './fitnessMilestoneCandidate';
import { hrvCandidate } from './hrvCandidate';
import { periodComparisonCandidate } from './periodComparisonCandidate';
import { sectionPrCandidate } from './sectionPrCandidate';
import { stalePrCandidate } from './stalePrCandidate';
import { strengthCandidates } from './strengthCandidate';

function periodCandidate(input: InsightInputData, now: number): FfiInsightCandidate[] {
  const { currentPeriod: current, previousPeriod: previous } = input;
  if (!current || !previous) return [];
  if (current.count === 0) {
    const comparison = input.weekAgainstChronic;
    if (!comparison || previous.count === 0) return [];
    const chronic = input.chronicPeriod?.count ?? 0;
    return [
      periodComparisonCandidate(
        'period_comparison.average',
        comparison,
        previous.count + chronic,
        now
      ),
    ];
  }
  const comparison = input.weekOverWeek;
  if (!comparison) return [];
  return [
    periodComparisonCandidate(
      'period_comparison.week',
      comparison,
      current.count + previous.count,
      now
    ),
  ];
}

export function decidedCandidates(
  input: InsightInputData,
  now: number = Date.now()
): FfiInsightCandidate[] {
  const stale = input.stalePrOpportunities ?? [];
  return [
    ...input.recentPRs.slice(0, 3).map((pr) => sectionPrCandidate(pr, now)),
    ...(input.hrvTrend ? [hrvCandidate(input.hrvTrend, now)] : []),
    ...periodCandidate(input, now),
    ...fitnessMilestoneCandidates(input.ftpTrend, input.paceTrend, input.swimPaceTrend, now),
    ...(stale.length > 0 ? [stalePrCandidate(stale, now)] : []),
    ...(input.engineCandidates ?? []),
    ...(input.efficiencyTrends ?? []).slice(0, 2).map((trend) => efficiencyCandidate(trend, now)),
    ...(input.strengthMonthly && (input.strengthWeekly?.length ?? 0) > 0
      ? strengthCandidates(input.strengthMonthly, input.strengthProgressions ?? [], now)
      : []),
  ];
}

function comparison(raw: EnginePeriodComparison | undefined): PeriodComparison | null {
  if (!raw) return null;
  return {
    metric: raw.metric === LOAD_METRIC.tss ? 'tss' : 'duration',
    current: raw.current,
    previous: raw.previous,
    ratio: raw.ratio,
    comparedStart: raw.comparedStart,
    direction: raw.direction as TrendDirection,
    verdict: raw.verdict as TrendVerdict,
  };
}

function period(stats: PeriodStats | null): InsightInputData['currentPeriod'] {
  // A bundle the engine could not fill is the pipeline's to reject, not this one's.
  if (!stats) return null;
  return {
    count: stats.count,
    totalDuration: Number(stats.totalDuration),
    totalDistance: stats.totalDistance,
    totalTss: stats.totalTss,
  };
}

/** A hand-written engine bundle with the candidates the engine sends for its rows. */
export function withDecidedCandidates(
  bundle: InsightsData,
  now: number = Date.now()
): InsightsData {
  const strength = bundle.hasStrengthData ? bundle.strengthSeries : undefined;
  return {
    ...bundle,
    candidates: decidedCandidates(
      {
        currentPeriod: period(bundle.currentWeek),
        previousPeriod: period(bundle.previousWeek),
        chronicPeriod: period(bundle.chronicWeekAverage),
        weekOverWeek: comparison(bundle.weekOverWeek),
        weekAgainstChronic: comparison(bundle.weekAgainstChronic),
        ftpTrend: bundle.ftpTrend ?? null,
        paceTrend: bundle.runPaceTrend ?? null,
        swimPaceTrend: bundle.swimPaceTrend ?? null,
        recentPRs: (bundle.recentPrs ?? []).map((pr) => ({
          ...pr,
          sportType: pr.sportType ?? undefined,
        })) as InsightInputData['recentPRs'],
        sectionTrends: [],
        hrvTrend: bundle.hrvTrend ?? null,
        stalePrOpportunities: bundle.stalePrOpportunities ?? [],
        efficiencyTrends: bundle.efficiencyTrends ?? [],
        engineCandidates: bundle.candidates ?? [],
        ...(strength
          ? {
              strengthMonthly: normaliseStrengthSummary(strength.monthly),
              strengthWeekly: strength.weekly.map(normaliseStrengthSummary),
              strengthProgressions: strength.progressions.map(normaliseStrengthProgression),
            }
          : {}),
      },
      now
    ),
  };
}
