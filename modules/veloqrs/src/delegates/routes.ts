/**
 * Route delegates.
 *
 * Wraps route group CRUD, performance queries, representative polylines, exclusion
 * management, and the batched Routes screen payload. Mutations emit notifications
 * on the 'groups' channel so route lists re-fetch after rename/exclude.
 */

import type {
  FfiFitTerrain,
  FfiFittingPlaces,
  FfiNearbyKind,
  FfiNearbyLineAsk,
  FfiNearbyPlace,
  FfiRouteDetailData,
  FfiRouteHistoryPage,
  FfiRoutePerformanceResult,
  FfiRetiredCounts,
  FfiRoutesScreenData,
  FfiRoutesScreenQuery,
  FfiSectionPerformanceData,
  FfiPlanOwner,
  GroupSummary,
  FfiRouteFollow,
  LiveRouteOverlap,
  RouteFollowerInterface,
} from '../generated/veloqrs';
import { FfiPerformanceSubject, VeloqError_Tags } from '../generated/veloqrs';
import { validateId, validateName } from '../conversions';
import type { DelegateHost } from './host';

const EMPTY_ROUTE_PERFORMANCE_RESULT: FfiRoutePerformanceResult = {
  performances: [],
  activityMetrics: [],
  attemptCount: 0,
  trendCurves: {},
  histograms: {},
};

export type GroupSortKey = 'count' | 'name';

/**
 * Filtered + sorted group summaries in a single FFI call. Activity-count
 * threshold and sort key are applied in Rust so `useGroupSummaries` /
 * `useRouteGroups` stop re-iterating in TS.
 */
export function getFilteredGroupSummaries(
  host: DelegateHost,
  minActivities: number,
  sortKey: GroupSortKey
): { totalCount: number; summaries: GroupSummary[] } {
  if (!host.ready) return { totalCount: 0, summaries: [] };
  return host.timed('getFilteredGroupSummaries', () =>
    host.engine.routes().getSummaries(minActivities, sortKey)
  );
}

/** The engine refuses a name another route is shown under with the `RouteNameTaken` variant. */
export function isRouteNameTakenError(error: unknown): boolean {
  return (error as { tag?: unknown } | null)?.tag === VeloqError_Tags.RouteNameTaken;
}

/** Throws the engine's refusal when another route is already shown under `name`. */
export function setRouteName(host: DelegateHost, routeId: string, name: string): void {
  validateId(routeId, 'route ID');
  validateName(name, 'route name');
  host.write('setRouteName', () => {
    host.engine.routes().setName(routeId, name);
    host.notify('groups');
  });
}

/**
 * A handle on one followed route. Built once, then `advanceRouteFollower` places each fix of
 * the ride on it. Undefined while the engine is not ready.
 */
export type RouteFollower = RouteFollowerInterface;

/** Throws the engine's refusal when the route is unknown or its track holds no line. */
export function followRoute(host: DelegateHost, routeId: string): RouteFollower | undefined {
  if (!host.ready) return undefined;
  validateId(routeId, 'route ID');
  return host.timed('followRoute', () => host.engine.routes().follow(routeId));
}

export function advanceRouteFollower(
  host: DelegateHost,
  routeFollower: RouteFollower,
  latitude: number,
  longitude: number
): FfiRouteFollow {
  return host.timed('advanceRouteFollower', () => routeFollower.advance(latitude, longitude));
}

export function liveRouteOverlaps(
  host: DelegateHost,
  groupIds: string[],
  coordinates: number[]
): Promise<LiveRouteOverlap[]> {
  if (!host.ready || groupIds.length === 0) return Promise.resolve([]);
  return host.engine.routes().liveOverlaps(groupIds, coordinates);
}

export function getRoutePerformances(
  host: DelegateHost,
  routeGroupId: string,
  currentActivityId: string,
  sportType?: string
): FfiRoutePerformanceResult {
  if (!host.ready) {
    return EMPTY_ROUTE_PERFORMANCE_RESULT;
  }
  validateId(routeGroupId, 'route group ID');
  if (currentActivityId !== '') {
    validateId(currentActivityId, 'activity ID');
  }
  return host.timed('getRoutePerformances', () =>
    host.engine.routes().getPerformances(routeGroupId, currentActivityId || undefined, sportType)
  );
}

export function excludeActivityFromRoute(
  host: DelegateHost,
  routeId: string,
  activityId: string
): void {
  host.write('excludeActivityFromRoute', () => {
    host.engine.routes().excludeActivity(routeId, activityId);
    host.notify('groups');
  });
}

export function includeActivityInRoute(
  host: DelegateHost,
  routeId: string,
  activityId: string
): void {
  host.write('includeActivityInRoute', () => {
    host.engine.routes().includeActivity(routeId, activityId);
    host.notify('groups');
  });
}

export function getRoutesScreenData(
  host: DelegateHost,
  query: FfiRoutesScreenQuery
): FfiRoutesScreenData | undefined {
  if (!host.ready) return undefined;
  // The first page is read while the screen mounts; every later page is read
  // from a scroll, so it is held to the frame budget.
  const place = query.groupOffset === 0 && query.sectionOffset === 0 ? 'mount' : 'gesture';
  return host.timed('getRoutesScreenData', () => host.engine.routes().getScreenData(query), place);
}

/**
 * How many sections the ledger retired and how many of those it archived, counted by the engine
 * without building the retired list. Read from a mount, for the entry points to the retired screen.
 */
export function getRetiredCounts(host: DelegateHost): FfiRetiredCounts | undefined {
  if (!host.ready) return undefined;
  return host.timed('getRetiredCounts', () => host.engine.routes().getRetiredCounts(), 'mount');
}

/**
 * Choose the route's representative on a Rust thread, since every member is
 * measured again against the new representative's track. Resolves false when
 * the engine refuses the choice, including while another is running.
 */
export async function setRouteRepresentative(
  host: DelegateHost,
  routeId: string,
  activityId: string
): Promise<boolean> {
  if (!host.ready) return false;
  validateId(routeId, 'route ID');
  validateId(activityId, 'activity ID');
  try {
    await host.timedAsync('setRouteRepresentative', () =>
      host.engine.routes().setRepresentative(routeId, activityId)
    );
    host.notify('groups');
    return true;
  } catch (e) {
    console.error('[Engine] setRouteRepresentative failed:', routeId, activityId, e);
    return false;
  }
}

/** Restore the representative grouping chose, on a Rust thread. */
export async function resetRouteRepresentative(
  host: DelegateHost,
  routeId: string
): Promise<boolean> {
  if (!host.ready) return false;
  validateId(routeId, 'route ID');
  try {
    await host.timedAsync('resetRouteRepresentative', () =>
      host.engine.routes().setRepresentative(routeId, undefined)
    );
    host.notify('groups');
    return true;
  } catch (e) {
    console.error('[Engine] resetRouteRepresentative failed:', routeId, e);
    return false;
  }
}

/**
 * Everything the route detail screen paints with that one sport and one range
 * do not change: engine counts, the route and its shown name, the
 * representative polyline and headline, exclusions and per-activity
 * signatures. It carries nothing of any other route.
 */
export type RouteDetailData = FfiRouteDetailData;

export function getRouteDetailData(
  host: DelegateHost,
  groupId: string
): RouteDetailData | undefined {
  if (!host.ready || !groupId) return undefined;
  return host.timed('getRouteDetailData', () => host.engine.routes().getDetailData(groupId));
}

/**
 * A page of a route's history, newest first, read from the lines before `before`. The history
 * outlives the route, so a route that merged away still reads its own.
 */
export type RouteHistoryPage = FfiRouteHistoryPage;

export function getRouteHistory(
  host: DelegateHost,
  routeId: string,
  before: number | undefined,
  limit: number
): RouteHistoryPage | undefined {
  if (!host.ready || !routeId) return undefined;
  return host.timed('getRouteHistory', () =>
    host.engine.routes().getHistory(routeId, before, limit)
  );
}

/**
 * The routes and sections of the sport that start near a point, of the `kinds` asked for, nearest
 * start first, each with its best and latest time, passes, elevation gain and a thinned line with
 * elevation. The limit counts only the kinds asked for. The followed route comes back too,
 * wherever it starts, with `offered` false beyond the radius.
 */
export type NearbyPlace = FfiNearbyPlace;

export function getNearbyPlaces(
  host: DelegateHost,
  latitude: number,
  longitude: number,
  sport: string,
  kinds: FfiNearbyKind[],
  followedRouteId?: string
): NearbyPlace[] {
  if (!host.ready) return [];
  return host.timed('getNearbyPlaces', () =>
    host.engine.routes().getNearbyPlaces(latitude, longitude, sport, kinds, followedRouteId, {
      maxPoints: 0,
      packed: false,
    })
  );
}

/**
 * The routes and sections that fit one planned session, best fit first, each with why it fits.
 * Without a point the engine looks around where the athlete most often starts the sport.
 */
export function getFittingPlaces(
  host: DelegateHost,
  owner: FfiPlanOwner,
  key: string,
  latitude: number | undefined,
  longitude: number | undefined,
  terrain: FfiFitTerrain,
  lineAsk: FfiNearbyLineAsk
): FfiFittingPlaces | undefined {
  if (!host.ready) return undefined;
  return host.timed('getFittingPlaces', () =>
    host.engine.routes().getFittingPlaces(owner, key, latitude, longitude, terrain, lineAsk)
  );
}

/**
 * The route detail reads that answer one sport and one range, in the section
 * performance read's shape: chart, calendar, ranged bests, trend, histogram,
 * correlations, sport counts and excluded attempts. The delta curves come only
 * once held, and `curvesPending` says when they are owed.
 */
export function getRouteDetailPerformance(
  host: DelegateHost,
  groupId: string,
  timeRangeDays: number,
  sportFilter?: string,
  highlightActivityId?: string
): FfiSectionPerformanceData | undefined {
  if (!host.ready || !groupId) return undefined;
  return host.timed('getRouteDetailPerformance', () =>
    host.engine
      .routes()
      .getDetailPerformance(groupId, timeRangeDays, sportFilter, highlightActivityId)
  );
}

/**
 * The same read with the delta curves computed, on a Rust thread. Rejects with
 * the engine's message when the read fails.
 */
export async function loadRouteDetailPerformance(
  host: DelegateHost,
  groupId: string,
  timeRangeDays: number,
  sportFilter?: string,
  highlightActivityId?: string
): Promise<FfiSectionPerformanceData | undefined> {
  if (!host.ready || !groupId) return undefined;
  return host.timedAsync('loadRouteDetailPerformance', () =>
    host.engine
      .sections()
      .loadDetailPerformance(
        FfiPerformanceSubject.Route,
        groupId,
        timeRangeDays,
        sportFilter,
        highlightActivityId
      )
  );
}
