import { useQuery } from '@tanstack/react-query';
import { bodyNamed, useEngineBody, type EngineBodyWait } from '@/shared/native/engineBodies';
import { queryKeys } from '@/shared/query/queryKeys';
import { fitness, sync, type BestEffortsData } from 'veloqrs';

/** The sports the Best Efforts read carries, by the engine's name for each. */
export type BestEffortsSport = 'Ride' | 'Run' | 'Swim';

/**
 * One sport's curve: whether the read has it, and the wait for it when not.
 * A curve never fetched and a fetched curve with no efforts both have no
 * values, and only the first is worth a Retry.
 */
export interface BestEffortsCurve extends EngineBodyWait {
  fetched: boolean;
}

/**
 * The Best Efforts screen read over the last `days` days, or all time at 0.
 *
 * The engine picks every best out of the stored curves and climb rows, so
 * this only asks for a curve the read reports as never fetched, and only for
 * the sports in `shown`: a curve nobody looks at is not worth a download.
 */
export function useBestEfforts(days: number, shown: readonly BestEffortsSport[]) {
  const queryKey = queryKeys.charts.bestEfforts.byDays(days);

  const query = useQuery<BestEffortsData | null>({
    queryKey,
    queryFn: () => fitness.getBestEffortsData(days) ?? null,
    // SQLite is the source, so a sync decides freshness, not a clock.
    staleTime: Infinity,
  });

  const fetched = (sport: BestEffortsSport) =>
    query.data?.sports.find((s) => s.sport === sport)?.fetched ?? false;
  // A sport the library never held has no curve worth a download.
  const held = (sport: BestEffortsSport) =>
    query.data?.sports.find((s) => s.sport === sport)?.held ?? false;
  const asks = (sport: BestEffortsSport) =>
    shown.includes(sport) && query.data !== undefined && held(sport);

  // One wait per curve, so each is asked for and announced on its own.
  const ride = useEngineBody(
    fetched('Ride'),
    () => sync.syncPowerCurve('Ride', days),
    queryKey,
    asks('Ride'),
    bodyNamed(['power_curve'])
  );
  const run = useEngineBody(
    fetched('Run'),
    () => sync.syncPaceCurve('Run', days, false),
    queryKey,
    asks('Run'),
    bodyNamed(['pace_curve'])
  );
  const swim = useEngineBody(
    fetched('Swim'),
    () => sync.syncPaceCurve('Swim', days, false),
    queryKey,
    asks('Swim'),
    bodyNamed(['pace_curve'])
  );

  const curves: Record<BestEffortsSport, BestEffortsCurve> = {
    Ride: { ...ride, fetched: fetched('Ride') },
    Run: { ...run, fetched: fetched('Run') },
    Swim: { ...swim, fetched: fetched('Swim') },
  };

  return { ...query, curves };
}
