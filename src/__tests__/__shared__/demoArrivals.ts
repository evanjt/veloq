/**
 * The demo start's two arrivals on one reference day, as the engine stores
 * them: each track of the first sync window with its start, its heights and
 * whether it lands late, reshaped as the staging lands it. Coordinates are
 * rounded to about a centimetre.
 */

import type { ActivitySportMapping } from 'veloqrs';

export interface StagedArrival {
  id: string;
  sport: string;
  /** Start, seconds since the epoch. */
  start: number;
  late: boolean;
  coords: [number, number][];
  /** One per coordinate, null where the track carries no height. */
  heights: (number | null)[];
}

/** Rounded to about a centimetre, which keeps the fixture small and the cut the same. */
const round = (x: number, per: number) => Math.round(x * per) / per;

/** The days a first sync window spans, ending on the reference day. */
const FIRST_WINDOW_DAYS = 90;

/**
 * A wall time read as UTC, the zone the stored fixture was written in. The demo dates its
 * activities in local wall time, so reading them in the run's own zone would move every start.
 */
const wallAsUtc = (local: string) => Date.parse(`${local}Z`);

/** Build the demo library as it stands at `now` and stage its first sync. */
export function stagedDemoArrivals(now: string): StagedArrival[] {
  let staged: StagedArrival[] = [];
  jest.useFakeTimers({ now: new Date(now), doNotFake: ['setTimeout', 'setInterval', 'nextTick'] });
  try {
    jest.isolateModules(() => {
      const { splitDemoArrivals } =
        require('@/features/routes/lib/demoLateArrivals') as typeof import('@/features/routes/lib/demoLateArrivals');
      const demo = require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');
      const { getRouteCoordinates } =
        require('@/shared/demo/routes/routes') as typeof import('@/shared/demo/routes/routes');
      const { activityStartEpoch } =
        require('@/shared/activity/streamWindow') as typeof import('@/shared/activity/streamWindow');
      const routeOf = (id: string) =>
        (demo.getActivity(id) as { _routeId?: string | null } | undefined)?._routeId ?? null;
      const from = new Date(wallAsUtc(now) - FIRST_WINDOW_DAYS * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const candidates = demo.fixtures.activities
        .filter((a) => a.start_date_local >= from && a.type !== 'WeightTraining')
        .filter((a) => (demo.getActivityMap(a.id, false)?.latlngs?.length ?? 0) >= 4)
        .map(
          (a) =>
            ({
              activityId: a.id,
              sportType: a.type ?? 'Ride',
              startDate: activityStartEpoch(a.start_date_local),
              startLocal: a.start_date_local,
            }) as unknown as ActivitySportMapping & { startLocal: string }
        );
      const split = splitDemoArrivals(candidates, routeOf, getRouteCoordinates);
      const late = new Set(split.late.map((c) => c.activityId));
      staged = candidates.map((c) => {
        const map = demo.getActivityMap(c.activityId, false)!;
        const latlngs = map.latlngs ?? [];
        const isLate = late.has(c.activityId);
        const coords = isLate ? split.reshape(c.activityId, latlngs) : latlngs;
        const kept = coords === latlngs;
        return {
          id: c.activityId,
          sport: c.sportType,
          start: Math.round(wallAsUtc(c.startLocal) / 1000),
          late: isLate,
          coords: coords.map(([lat, lng]) => [round(lat, 1e7), round(lng, 1e7)]),
          heights: coords.map((_, i) => {
            const h = kept ? map.heights?.[i] : undefined;
            return typeof h === 'number' && Number.isFinite(h) ? round(h, 10) : null;
          }),
        };
      });
    });
  } finally {
    jest.useRealTimers();
  }
  return staged;
}
