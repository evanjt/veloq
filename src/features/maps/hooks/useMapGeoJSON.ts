/**
 * Hook for the GeoJSON the regional map builds on the phone: the selected
 * activity's route and the user's location. The activity marks are the
 * engine's, asked for by URL, and the section overlay is built where the map
 * read is held, in `sectionLineCollection`.
 *
 * Invariant: every builder returns a FeatureCollection or a URL, never null, so
 * each source spec stays in the list. With no data it returns the one shared
 * EMPTY_FEATURE_COLLECTION, which the surface patcher compares by identity and
 * skips unsent. Visibility is controlled via layer opacity, not feature presence.
 */

import { useMemo } from 'react';

import type { SelectedActivity } from '../components/regional/ActivityPopup';
import { EMPTY_FEATURE_COLLECTION } from '../lib/coordinates';
import { buildUserLocationCollection } from '../lib/userLocationLayer';
import type { MapGeoJSONData } from '../lib/htmlBuilders';

interface UseMapGeoJSONOptions {
  userLocation: [number, number] | null;
  selected: SelectedActivity | null;
  /** The engine's URL for the selected activity's stored track, from `useStoredTrackUrl`. */
  selectedTrackUrl?: string | null | undefined;
}

interface UseMapGeoJSONResult {
  userLocationGeoJSON: GeoJSON.FeatureCollection;
  /** The selected activity's line, or the engine's URL for it. */
  routeGeoJSON: MapGeoJSONData;
  routeHasData: boolean;
}

export function useMapGeoJSON({
  userLocation,
  selected,
  selectedTrackUrl,
}: UseMapGeoJSONOptions): UseMapGeoJSONResult {
  // ===========================================
  // USER LOCATION - Rendered as a circle layer
  // ===========================================
  // Never null: with no fix, the shared empty collection keeps the source unsent
  const userLocationGeoJSON = useMemo(
    () => buildUserLocationCollection(userLocation),
    [userLocation]
  );

  // ===========================================
  // SELECTED ACTIVITY ROUTE - the stored track, which the page fetches from the engine
  // ===========================================
  // Never null: with no route, the shared empty collection keeps the source unsent
  const routeGeoJSON: MapGeoJSONData = selected
    ? (selectedTrackUrl ?? EMPTY_FEATURE_COLLECTION)
    : EMPTY_FEATURE_COLLECTION;

  // The empty collection is the only non-URL value, so a URL is the whole of "has data"
  const routeHasData = typeof routeGeoJSON === 'string';

  return {
    userLocationGeoJSON,
    routeGeoJSON,
    routeHasData,
  };
}
