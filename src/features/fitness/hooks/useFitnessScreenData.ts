import {
  useWellness,
  useWellnessCoverage,
  timeRangeToDays,
  type TimeRange,
} from '@/features/wellness';
import { usePaceCurve } from '@/features/stats';
import { type PrimarySport } from '@/features/fitness/stores';
import { useZoneDistribution } from './useZoneDistribution';
import { useFitnessScreenRead } from './useFitnessScreenRead';
import { useRangeCoverage } from '@/shared/native/useRangeCoverage';
import type { FitnessPlace } from '@/shared/app/fitnessEntry';
import { useValueWhileActive } from './useValueWhileActive';

const EVERY_SPORT: readonly string[] = [];

interface UseFitnessScreenDataArgs {
  timeRange: TimeRange;
  /** The sport the curve pages draw. */
  sportMode: PrimarySport;
  /** The sport families the Trends page sums, none meaning every sport. */
  trendsFamilies?: readonly string[] | undefined;
  /** The page in front. Zone, coverage and curve reads run only for the pages that show them. */
  place: FitnessPlace;
}

/**
 * Consolidates every query the FitnessScreen depends on behind a single hook.
 *
 * This intentionally preserves the original call order and the individual
 * hook options so that query keys, stale times, and `enabled` flags stay
 * byte-identical to the pre-refactor screen.
 */
export function useFitnessScreenData({
  timeRange,
  sportMode,
  trendsFamilies = EVERY_SPORT,
  place,
}: UseFitnessScreenDataArgs) {
  const days = timeRangeToDays(timeRange);

  const {
    data: wellness,
    isLoading,
    isFetching,
    isPlaceholderData: wellnessHeld,
    isError,
    error,
    refetch,
  } = useWellness(timeRange);
  const wellnessCoverage = useWellnessCoverage(timeRange);

  // The zone cards are the Trends page's, and their census, the decoupling card's period, is
  // read on Trends and Performance, as are the threshold pace curves. Those pages stay
  // mounted once visited, so each read follows the range only while its page
  // is in front and a range picked elsewhere costs none of them.
  const trendsDays = useValueWhileActive(days, place === 'trends');
  const curveDays = useValueWhileActive(days, place === 'trends' || place === 'performance');
  const periodDays = curveDays;
  const zoneFamilies = trendsDays === undefined ? undefined : trendsFamilies;
  const powerZones = useZoneDistribution({
    type: 'power',
    families: zoneFamilies,
    days: trendsDays ?? days,
  });
  const hrZones = useZoneDistribution({
    type: 'hr',
    families: zoneFamilies,
    days: trendsDays ?? days,
  });
  // The census over the period the zone cards are captioned with, which is
  // also the period the decoupling ride is picked from.
  const periodCoverage = useRangeCoverage(periodDays ?? days, periodDays !== undefined);

  // Only the sport in view renders a threshold from these, so only that one is
  // worth a download and a `curve_bodies` row. Both were on by default, which
  // cost a cyclist up to ten curves a session, one per time range, each with a
  // pace snapshot write behind it.
  const { fetchedAt: runCurveFetchedAt } = usePaceCurve({
    sport: 'Run',
    days: curveDays ?? days,
    enabled: curveDays !== undefined && sportMode === 'Running',
  });
  const { fetchedAt: swimCurveFetchedAt } = usePaceCurve({
    sport: 'Swim',
    days: curveDays ?? days,
    enabled: curveDays !== undefined && sportMode === 'Swimming',
  });

  const {
    blocks,
    eftpTrend,
    eftpCoverage,
    eftpChanges,
    thresholdPaces,
    librarySport,
    sportFamilies,
    fitnessDays,
    fatigueDays,
    cyclingFtp,
    runningLthr,
    decouplingBySpan,
    loadDots,
    servedRides,
    newBestEffortsDays,
    training,
  } = useFitnessScreenRead([runCurveFetchedAt, swimCurveFetchedAt]);

  return {
    blocks,
    wellness,
    wellnessCoverage,
    wellnessHeld,
    loadDots,
    servedRides,
    newBestEffortsDays,
    powerZones,
    hrZones,
    periodCoverage,
    eftpTrend,
    eftpCoverage,
    eftpChanges,
    // The pace the engine chose for the span the curve pages are on.
    thresholdPace: thresholdPaces.get(curveDays ?? days)?.run ?? undefined,
    librarySport,
    sportFamilies,
    fitnessDays,
    fatigueDays,
    currentFTP: cyclingFtp,
    runLthr: runningLthr,
    // The value intervals.icu stored on the ride, which is what its activity
    // screen prints, so the card and that screen cannot disagree.
    decouplingSource: decouplingBySpan.get(days) ?? null,
    // The calendar's, the weekly card's and the year comparison's part.
    training,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
  };
}
