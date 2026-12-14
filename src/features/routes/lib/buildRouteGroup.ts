import { decodeCoords, type RouteDetailData, type RouteGroup as EngineRouteGroup } from 'veloqrs';
import type { RouteGroup } from '@/types';
import { toActivityType } from '../types';
import type { LatLngShort } from '@/shared/geo/distance';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

/**
 * The app's route group for an engine group. Unnamed stays unnamed: the number
 * belongs to whoever writes it durably, which is the engine, and it numbers on
 * an ordering no list here shares.
 */
export function toRouteGroup(engineGroup: EngineRouteGroup): RouteGroup {
  return {
    id: engineGroup.groupId,
    name: engineGroup.customName ?? '',
    type: toActivityType(undefined),
    activityIds: engineGroup.activityIds,
    activityCount: engineGroup.activityIds.length,
  };
}

export function buildRouteGroupBase(engineGroup: EngineRouteGroup | null | undefined) {
  if (!engineGroup) return null;
  return {
    ...toRouteGroup(engineGroup),
    signature: null as { points: LatLngShort[]; distance: number } | null,
  };
}

export function buildFinalRouteGroup(
  routeGroupBase: ReturnType<typeof buildRouteGroupBase>,
  representativePoints: LatLngShort[] | null | undefined,
  routeStatsDistance: number
) {
  if (!routeGroupBase) return null;
  return {
    ...routeGroupBase,
    signature: representativePoints
      ? {
          points: representativePoints,
          distance: routeStatsDistance,
        }
      : null,
  };
}

/** The representative's points, decoded from the detail read, or null with none to draw. */
export function representativePointsOf(
  detail: Pick<RouteDetailData, 'encodedRepresentative'> | null | undefined
): LatLngShort[] | null {
  if (!detail?.encodedRepresentative) return null;
  const decoded = decodeCoords(detail.encodedRepresentative);
  if (decoded.length === 0) return null;
  return shortCoordsFromNative(decoded);
}
