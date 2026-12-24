/**
 * Hook for camera, bounds, and zoom logic in RegionalMapView.
 * Pre-computes activity centers, calculates initial bounds, and positions the
 * camera once the map has settled.
 *
 * WORLD-SPANNING DATA: When activities span multiple continents, fitting the
 * bounds produces a useless world-zoom view and its animation fights user pan
 * gestures. Jump straight to the densest cluster at a sensible zoom instead.
 */

import { useMemo, useRef, useEffect, useState, useCallback } from 'react';
import { startCenterFor } from '../lib/markerCentre';
import type { ActivityBoundsItem } from '@/types';
import type { MapSurfaceRef } from '@/features/maps/components/MapSurface';
import { cameraMove } from '@/theme';
import type { MapEdgeInset } from '@/features/maps/lib/activityCamera';
import { openingFrame, type OpeningFrame } from '@/features/maps/lib/openingFrame';

interface UseRegionalMapCameraOptions {
  activities: ActivityBoundsItem[];
  surfaceRef: React.RefObject<MapSurfaceRef | null>;
  /** True when the map opened on a camera the athlete left, so no fit runs over it. */
  cameraRestored?: boolean;
  /** What the sheet leaves clear for the opening fit, or null until the map is measured. */
  overviewPadding: MapEdgeInset | null;
}

interface UseRegionalMapCameraResult {
  activityCenters: Record<string, [number, number]>;
  mapCenter: [number, number] | null;
  currentZoomRef: React.MutableRefObject<number>;
  currentCenterRef: React.MutableRefObject<[number, number] | null>;
  markUserInteracted: () => void;
}

export function useRegionalMapCamera({
  activities,
  surfaceRef,
  cameraRestored = false,
  overviewPadding,
}: UseRegionalMapCameraOptions): UseRegionalMapCameraResult {
  // Refs for zoom and centre, so a region change during a gesture does not re-render the
  // map screen: a render per frame of a pan costs frames the gesture needs.
  const currentZoomRef = useRef(10);
  const currentCenterRef = useRef<[number, number] | null>(null);

  // ===========================================
  // 120HZ OPTIMISATION: Pre-compute and cache activity start positions
  // ===========================================
  // The start point rides in on the map screen read, so this no longer depends
  // on the signatures load. It used to: every marker was uploaded once on its
  // bounds centre and again when the signatures arrived and moved it, which is
  // two N-point uploads and two Supercluster index builds per mount.
  const activityCenters = useMemo(() => {
    const centers: Record<string, [number, number]> = {};

    for (const activity of activities) {
      centers[activity.id] = startCenterFor(activity);
    }

    return centers;
  }, [activities]);

  const initialBoundsRef = useRef<OpeningFrame | null>(null);

  // Interaction tracking refs for auto-reposition logic
  const settledAfterInitialRef = useRef(false); // true after first handleRegionDidChange fires (sync check)
  const [hasCameraSettled, setHasCameraSettled] = useState(false); // same, as state to trigger fallback effect
  const programmaticMoveRef = useRef(false); // true while our own camera command is in progress
  // Prevent auto-reposition from firing more than once per camera session.
  // Without this, every 'activities' engine event (background sync, section processing) triggers
  // repositioning, keeping programmaticMoveRef=true indefinitely and blocking user interaction.
  const hasAutoRepositionedRef = useRef(cameraRestored);

  // The bounds, once, from the first activities this hook is given anything in.
  //
  // Keyed on whether there are any rather than on the list, so a background
  // sync landing while the map is open does not recompute them. Each pass
  // walks the whole library twice and bins every centre, and the answer
  // is only ever read while it is the first one: the camera should not jump
  // mid-sync either.
  const hasActivities = activities.length > 0;
  const initialBounds = useMemo(
    () => (hasActivities ? openingFrame(activities) : null),
    // `activities` is deliberately not a dep. See above.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- New activities do not move the initial camera.
    [hasActivities]
  );

  // The same value where a callback or an effect can read it, which is the only
  // place a ref may be read.
  useEffect(() => {
    initialBoundsRef.current = initialBounds;
  }, [initialBounds]);

  // Nothing reads a later centre: the three consumers (`currentCenterRef`, the
  // satellite attribution camera and the surface's `initialCenter`) each take
  // it once, while it is still the first one.
  const mapCenter = initialBounds?.center ?? null;

  // Initialise currentCenterRef from mapCenter (no re-render needed)
  useEffect(() => {
    if (mapCenter !== null && currentCenterRef.current === null) {
      currentCenterRef.current = mapCenter;
    }
  }, [mapCenter]);

  // A stable ref so markUserInteracted (a useCallback with no deps) can read
  // the current list. Adding `activities` as a dep would recreate the callback
  // on every render and destabilise handleRegionDidChange in useMapHandlers.
  const activitiesRef = useRef(activities);
  activitiesRef.current = activities;

  /** Apply the computed camera position - fit all activities with padding. */
  const applyPosition = useCallback(
    (data: OpeningFrame) => {
      if (!surfaceRef.current) return;
      // A fit that clears the sheet needs the map's size. Until it has one, the
      // camera stays put and the fallback effect below runs the fit once it arrives.
      if (!data.worldSpanning && !overviewPadding) return;

      hasAutoRepositionedRef.current = true;
      programmaticMoveRef.current = true;

      if (data.worldSpanning) {
        // Multi-continent data: jump instantly to the densest cluster. Fitting
        // world-spanning bounds produces an ocean view.
        surfaceRef.current.setCamera({ center: data.center, zoom: data.clusterZoom });
        programmaticMoveRef.current = false;
      } else if (overviewPadding) {
        surfaceRef.current.fitBounds(
          { sw: data.targetBounds.sw, ne: data.targetBounds.ne },
          overviewPadding,
          cameraMove.move
        );
        setTimeout(() => {
          programmaticMoveRef.current = false;
        }, 600);
      }
    },
    [surfaceRef, overviewPadding]
  );

  // Callback for handlers to signal when the region changes.
  // First call = initial camera settling. Immediately fires camera command to position at activity
  // region. Subsequent calls while programmaticMoveRef is false = genuine user pan/zoom (no-op).
  //
  // Camera command is fired here (not in a useEffect) to avoid a render-cycle delay between
  // the initial settle and repositioning. The surface must be mounted to have
  // reported a region change at all, so its ref is populated by now.
  const markUserInteracted = useCallback(() => {
    if (programmaticMoveRef.current) return;
    if (!settledAfterInitialRef.current) {
      settledAfterInitialRef.current = true;
      setHasCameraSettled(true);

      // A fit or camera command made before the first settle was asked for by the athlete's
      // route into the map, and the opening view must not fly away from it.
      if (surfaceRef.current?.cameraCommanded?.()) hasAutoRepositionedRef.current = true;

      if (!hasAutoRepositionedRef.current && activitiesRef.current.length > 0) {
        const data = initialBoundsRef.current;
        if (data) {
          applyPosition(data);
        }
      }
      return;
    }
  }, [applyPosition, surfaceRef]);

  // Fallback: auto-reposition if activities arrived AFTER the initial settle.
  // The common path fires the camera command synchronously in markUserInteracted above.
  // This effect only runs when hasCameraSettled becomes true AND activities were empty at settle time.
  useEffect(() => {
    if (!hasCameraSettled) return;
    if (hasAutoRepositionedRef.current) return;
    if (activities.length === 0) return;

    const data = initialBoundsRef.current;
    if (!data) return;

    applyPosition(data);
  }, [activities, hasCameraSettled, applyPosition]);

  return {
    activityCenters,
    mapCenter,
    currentZoomRef,
    currentCenterRef,
    markUserInteracted,
  };
}
