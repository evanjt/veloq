/**
 * Map visualization delegates.
 *
 * Spatial queries and bounding-box/viewport helpers backed by the Rust R-tree
 * index. Times in a filter are Unix seconds.
 */

import type {
  MapActivityComplete,
  FfiActivitiesUnderPoint,
  FfiMapContextLayers,
  FfiMapFilter,
  FfiMapScreenData,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';

/**
 * Everything the map tab paints with in one round-trip: the engine total, the
 * sport types the filter chips offer, and the activities inside the window.
 *
 * `heatmapFollowsFilter` is whether the filter also narrows the heatmap and a tap
 * under it. `heldRouteLines` and `heldSections` are the stamps of the layers the
 * caller already holds. A layer still current under its stamp comes back without
 * its lines.
 */
export function getMapScreenData(
  host: DelegateHost,
  filter: FfiMapFilter,
  routeLines: boolean,
  sections: boolean,
  heatmapFollowsFilter: boolean,
  heldRouteLines?: number,
  heldSections?: number
): FfiMapScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getMapScreenData', () =>
    host.engine
      .maps()
      .getScreenData(
        filter,
        routeLines,
        sections,
        heatmapFollowsFilter,
        heldRouteLines,
        heldSections
      )
  );
}

/**
 * The library's sections and routes alone, for a detail map that draws them under its subject:
 * the two layers `getMapScreenData` carries, without the activities.
 *
 * `heldSections` and `heldRoutes` are the stamps of the layers the caller already holds. A layer
 * still current under its stamp comes back without its lines.
 */
export function getMapContextLayers(
  host: DelegateHost,
  heldSections?: number,
  heldRoutes?: number
): FfiMapContextLayers | undefined {
  if (!host.ready) return undefined;
  return host.timed('getMapContextLayers', () =>
    host.engine.maps().getContextLayers(heldSections, heldRoutes)
  );
}

/**
 * One activity the map draws, by id, for a tap, a link or a search choice. Undefined while the
 * id is unknown or has no stored track.
 */
export function getMapActivity(
  host: DelegateHost,
  activityId: string
): MapActivityComplete | undefined {
  if (!host.ready) return undefined;
  return host.timed('getMapActivity', () => host.engine.maps().getActivity(activityId));
}

export function getAllMapSignatures(host: DelegateHost): {
  activityId: string;
  encodedCoords: ArrayBuffer;
  centerLat: number;
  centerLng: number;
}[] {
  if (!host.ready) return [];
  return host.timed('getAllMapSignatures', () => host.engine.maps().getAllSignatures());
}

/**
 * The activities whose tracks pass under a point on the heatmap, grouped by
 * route and capped, newest first. Resolves with no groups when the heatmap is
 * off or the engine is not ready.
 */
export async function getActivitiesUnderPoint(
  host: DelegateHost,
  latitude: number,
  longitude: number,
  zoom: number
): Promise<FfiActivitiesUnderPoint> {
  if (!host.ready) return { total: 0, truncated: false, traceCap: 0, groups: [], activities: [] };
  return host.timedAsync('getActivitiesUnderPoint', () =>
    host.engine.maps().activitiesUnderPoint(latitude, longitude, zoom)
  );
}
