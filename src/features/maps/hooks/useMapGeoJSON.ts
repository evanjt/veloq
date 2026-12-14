/**
 * Hook for building all GeoJSON data for the regional map.
 * Builders cover activity markers, the selected activity's route, and user location. The
 * section overlay is built where the map read is held, in `sectionLineCollection`.
 *
 * Invariant: every builder returns a FeatureCollection, never null, so each
 * source spec stays in the list. With no data it returns the one shared
 * EMPTY_FEATURE_COLLECTION, which the surface patcher compares by identity and
 * skips unsent. Visibility is controlled via layer opacity, not feature presence.
 */

import { useMemo } from 'react';

import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import type { ActivityBoundsItem } from '@/types';
import { getActivityCategory, sportMarkColour } from '../lib/activityCategories';
import type { SelectedActivity } from '../components/regional/ActivityPopup';
import { EMPTY_FEATURE_COLLECTION } from '../lib/coordinates';
import { buildUserLocationCollection } from '../lib/userLocationLayer';
import type { MapGeoJSONData } from '../lib/htmlBuilders';

const MARKER_SIZE = 24;

const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

/**
 * How far an activity sits behind now, in years, capped at one. Both arguments are
 * wall-clock seconds, so the gap is the athlete's elapsed time and carries no device offset.
 */
export function recencyAge(activityWallSeconds: number, nowWallSeconds: number): number {
  return Math.min((nowWallSeconds - activityWallSeconds) / SECONDS_PER_YEAR, 1);
}

interface UseMapGeoJSONOptions {
  allActivities: ActivityBoundsItem[];
  activityCenters: Record<string, [number, number]>;
  userLocation: [number, number] | null;
  selected: SelectedActivity | null;
  /** The engine's URL for the selected activity's stored track, from `useStoredTrackUrl`. */
  selectedTrackUrl?: string | null | undefined;
  /** The app theme, which the map key beside the markers draws in too. */
  isDark: boolean;
}

interface UseMapGeoJSONResult {
  markersGeoJSON: GeoJSON.FeatureCollection;
  userLocationGeoJSON: GeoJSON.FeatureCollection;
  /** The selected activity's line, or the engine's URL for it. */
  routeGeoJSON: MapGeoJSONData;
  routeHasData: boolean;
}

export function useMapGeoJSON({
  allActivities,
  activityCenters,
  userLocation,
  selected,
  selectedTrackUrl,
  isDark,
}: UseMapGeoJSONOptions): UseMapGeoJSONResult {
  // ===========================================
  // 1. ACTIVITY MARKERS - Point features, tapped through the page's hit test
  // ===========================================
  // NOTE: Does NOT include isSelected - the page styles the selection from selectedActivityId.
  // An activity with an undefined or non-finite centre is left out: a NaN position
  // in a source makes the renderer draw nothing for it, or fail.
  // The points come from allActivities, the list the map read returned after its window,
  // sport, distance band and name filters. That whole list goes to the cluster source, so
  // its index holds every activity the read returned, at each zoom level.
  const markersGeoJSON = useMemo(() => {
    let skippedCount = 0;
    // One clock read for the whole set, so every marker ages against the same
    // wall-clock second rather than against its own.
    const nowWall = localWallClockToEpochSeconds(new Date(Date.now()));
    const features = allActivities
      .map((activity) => {
        // The centre computed once for the list.
        const center = activityCenters[activity.id];
        if (!center) return null;
        if (!Number.isFinite(center[0]) || !Number.isFinite(center[1])) {
          skippedCount++;
          if (__DEV__) {
            console.warn(
              `[useMapGeoJSON] INVALID MARKER: activity=${activity.id} center=${JSON.stringify(center)}`
            );
          }
          return null;
        }
        // Recency: 0 = today, 1 = 1+ year old (for opacity fade on unclustered points)
        const age = recencyAge(activity.date, nowWall);

        return {
          type: 'Feature' as const,
          // No top-level `id` - string IDs break MapLibre Supercluster clustering.
          // Use properties.id for tap handlers and selection expressions.
          properties: {
            id: activity.id,
            type: activity.type,
            color: sportMarkColour(getActivityCategory(activity.type), isDark),
            size: MARKER_SIZE,
            age: Math.round(age * 100) / 100, // 2 decimal places
          },
          geometry: {
            type: 'Point' as const,
            coordinates: center,
          },
        };
      })
      .filter(Boolean);

    if (__DEV__ && skippedCount > 0) {
      console.warn(
        `[useMapGeoJSON] markersGeoJSON: skipped ${skippedCount}/${allActivities.length} activities with invalid centers`
      );
    }

    return {
      type: 'FeatureCollection' as const,
      features: features as GeoJSON.Feature[],
    };
  }, [allActivities, activityCenters, isDark]);

  // ===========================================
  // 7. USER LOCATION - Rendered as a circle layer
  // ===========================================
  // Never null: with no fix, the shared empty collection keeps the source unsent
  const userLocationGeoJSON = useMemo(
    () => buildUserLocationCollection(userLocation),
    [userLocation]
  );

  // ===========================================
  // 8. SELECTED ACTIVITY ROUTE - the stored track, which the page fetches from the engine
  // ===========================================
  // Never null: with no route, the shared empty collection keeps the source unsent
  const routeGeoJSON: MapGeoJSONData = selected
    ? (selectedTrackUrl ?? EMPTY_FEATURE_COLLECTION)
    : EMPTY_FEATURE_COLLECTION;

  // The empty collection is the only non-URL value, so a URL is the whole of "has data"
  const routeHasData = typeof routeGeoJSON === 'string';

  return {
    markersGeoJSON,
    userLocationGeoJSON,
    routeGeoJSON,
    routeHasData,
  };
}
