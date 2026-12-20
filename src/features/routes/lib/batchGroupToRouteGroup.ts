import { decodeCoords } from 'veloqrs';
import type { GroupWithPolyline } from 'veloqrs';

import type { RouteGroup } from '@/types';
import { toActivityType } from '@/features/routes/types';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

/**
 * Convert batch GroupWithPolyline to RouteGroup with pre-loaded representative points.
 * The engine strides the row line to the thumbnail, so the row reads nothing more.
 */
export function batchGroupToRouteGroup(group: GroupWithPolyline): RouteGroup {
  // Decode delta+varint encoded polyline to RoutePoint[]
  const representativePoints = shortCoordsFromNative(decodeCoords(group.encodedPolyline));
  return {
    id: group.groupId,
    // Unnamed stays unnamed. The number is the engine's to mint, and it
    // does not mint it in this list's order, so one invented here changes
    // under the athlete. `RouteRow` renders its own localised default.
    name: group.customName ?? '',
    type: toActivityType(undefined),
    activityCount: group.activityCount,
    activityIds: [],
    signature: null,
    representativePoints,
    distance: group.distanceMeters > 0 ? group.distanceMeters : undefined,
    sportTypes: group.sportTypes,
    nearbyDistance: group.nearbyDistanceMeters,
    usualTimeS: group.usualTimeS,
  };
}
