/**
 * Hook for RegionalMapView event handlers.
 * Extracts handler logic from the main component for better organization.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated } from 'react-native';
import { useLocateUser } from '@/features/maps/hooks/useLocateUser';
import { normaliseBounds } from '@/shared/geo/polyline';
import { isNorthUpFlat } from '@/features/maps/lib/northUpFlat';
import { planClusterZoom, stackedOn } from '@/features/maps/lib/clusterZoom';
import type { LngLat, LngLatBounds } from '@/features/maps/lib/coordinates';
import type { MapEdgeInset } from '@/features/maps/lib/activityCamera';
import { sectionIdsAtTap } from '@/features/maps/lib/sectionIdsAtTap';
import type { MapSelectionKind, MapTap } from '@/features/maps/lib/mapSelection';
import { UNDER_POINT_MIN_ZOOM } from '@/features/maps/lib/underPoint';
import { saveMapCameraState } from '@/features/maps/lib/storage/mapCameraState';
import type { ActivityBoundsItem } from '@/types';
import type { SelectedActivity } from '../components/regional/ActivityPopup';
import type {
  MapCameraState,
  MapFeatureHit,
  MapPressEvent,
  MapSurfaceRef,
} from '../components/MapSurface';
import {
  CLUSTER_SOURCE_ID,
  CLUSTER_CIRCLE_LAYER_ID,
  ROUTES_LINE_LAYER_ID,
  SECTIONS_LINE_LAYER_ID,
  SPIDER_POINT_LAYER_ID,
  UNCLUSTERED_POINT_LAYER_ID,
} from '../lib/regionalMapLayerSpecs';
import { REGION_SETTLE_DEBOUNCE_MS } from '@/features/maps/lib/mapBudgets';
import { navigateTo } from '@/shared/app/navigation';
import { cameraMove } from '@/theme';

/** The ease onto a cluster whose leaves never arrived. */
const CLUSTER_EXPAND_DURATION_MS = cameraMove.brisk;

/** Points no zoom will pull apart, fanned out: a cluster at max zoom, or stacked starts. */
export interface SpiderState {
  center: [number, number]; // [lng, lat]
  leaves: GeoJSON.Feature[]; // one activity feature each, carrying its id and colour
}

interface UseMapHandlersOptions {
  activities: ActivityBoundsItem[];
  /** The activity popup's state while the held selection is an activity, otherwise null. */
  selected: SelectedActivity | null;
  /** Applies a tap to the one selection the map holds. */
  select: (tap: MapTap) => void;
  /** Clears the held selection when it is of this kind, for a layer that is hidden. */
  dropSelection: (kind: MapSelectionKind) => void;
  /** Offers the sections under one tap, when it landed on more than one. */
  chooseSection: (ids: string[], tap: LngLat) => void;
  showActivities: boolean;
  setShowActivities: (value: boolean | ((prev: boolean) => boolean)) => void;
  showSections: boolean;
  setShowSections: (value: boolean | ((prev: boolean) => boolean)) => void;
  showRoutes: boolean;
  setShowRoutes: (value: boolean | ((prev: boolean) => boolean)) => void;
  currentZoomRef: React.MutableRefObject<number>;
  currentCenterRef: React.MutableRefObject<[number, number] | null>;
  onCameraSettled?: (center: [number, number], zoom: number, bounds?: LngLatBounds) => void;
  /** The map, flat or tilted over terrain: 3D is the same surface. */
  surfaceRef: React.RefObject<MapSurfaceRef | null>;
  bearingAnim: Animated.Value;
  currentZoomLevel: React.MutableRefObject<number>;
  markUserInteracted: () => void;
  setSpider: (state: SpiderState | null) => void;
  /** The heatmap is drawn, so a tap on it is a tap on the activities under it. */
  heatmapShown: boolean;
  /** Lists the activities under a tap on the heatmap. */
  lookUpUnderPoint: (latitude: number, longitude: number, zoom: number) => void;
  /** What the sheet and the popup leave clear, or null before the map is measured. */
  fitPadding: MapEdgeInset | null;
  /** What the sheet leaves clear for a fit that opens no popup, or null until measured. */
  overviewPadding: MapEdgeInset | null;
}

interface UseMapHandlersResult {
  handleMarkerTap: (activity: ActivityBoundsItem) => void;
  handleClosePopup: () => void;
  handleViewDetails: () => void;
  handleZoomToActivity: () => void;
  /** Open the popup for an activity and bring its bounds on screen. */
  /** Opens the activity and fits it; false when the fit could not run yet. */
  handleFocusActivity: (activity: ActivityBoundsItem) => boolean;
  /** Single tap entry point. The page has already resolved which layer was hit. */
  handleSurfacePress: (event: MapPressEvent) => void;
  /** A tap on bare ground, which closes every popup and any fan-out. */
  handleEmptyPress: () => void;
  handleRegionIsChanging: (state: MapCameraState) => void;
  handleRegionDidChange: (state: MapCameraState) => void;
  handleGetLocation: () => Promise<void>;
  userLocation: [number, number] | null;
  locationLoading: boolean;
  toggleActivities: () => void;
  toggleSections: () => void;
  toggleRoutes: () => void;
  resetOrientation: () => void;
  handleFitAll: () => void;
  /** Whether the reported camera is turned or tilted, so the compass has something to show. */
  compassShown: boolean;
}

function asPointFeature(hit: MapFeatureHit): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: hit.properties,
    geometry: hit.geometry as GeoJSON.Geometry,
  };
}

export function useMapHandlers({
  activities,
  selected,
  select,
  dropSelection,
  chooseSection,
  setShowActivities,
  setShowSections,
  setShowRoutes,
  currentZoomRef,
  currentCenterRef,
  onCameraSettled,
  surfaceRef,
  bearingAnim,
  currentZoomLevel,
  markUserInteracted,
  setSpider,
  heatmapShown,
  lookUpUnderPoint,
  fitPadding,
  overviewPadding,
}: UseMapHandlersOptions): UseMapHandlersResult {
  // Ref to access current selected without adding it as callback dependency
  // This keeps callbacks stable for React.memo optimisation
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  // Debounce timers for region change handlers
  const zoomCenterDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Track previous center/zoom to skip redundant ref updates and threshold checks
  const prevCenterRef = useRef<[number, number] | null>(null);
  const prevZoomRef = useRef<number>(-1);

  // Cleanup debounce timers on unmount
  useEffect(() => {
    return () => {
      if (zoomCenterDebounceRef.current) clearTimeout(zoomCenterDebounceRef.current);
    };
  }, []);

  // Handle marker tap - no auto-zoom to prevent jarring camera movements.
  // Every activity this map lists is a catalogue row, which the engine writes
  // together with its track, so the line is drawn from the engine's URL and the
  // tap reads nothing.
  const handleMarkerTap = useCallback(
    (activity: ActivityBoundsItem) => {
      // One selection at a time: the activity's replaces whatever was held.
      select({ kind: 'activity', activity });
    },
    [select]
  );

  // Close popup
  const handleClosePopup = useCallback(() => {
    select({ kind: 'empty' });
  }, [select]);

  // Navigate to activity detail - uses ref for stable callback
  const handleViewDetails = useCallback(() => {
    const current = selectedRef.current;
    if (current) {
      navigateTo(`/activity/${current.activity.id}`);
      select({ kind: 'empty' });
    }
  }, [select]);

  const fitToActivity = useCallback(
    (activity: ActivityBoundsItem): boolean => {
      const surface = surfaceRef.current;
      if (!fitPadding || !surface) return false;
      const normalised = normaliseBounds(activity.bounds);
      surface.fitBounds(
        {
          sw: [normalised.minLng, normalised.minLat],
          ne: [normalised.maxLng, normalised.maxLat],
        },
        fitPadding,
        cameraMove.move
      );
      return true;
    },
    [surfaceRef, fitPadding]
  );

  // Zoom to selected activity bounds - uses ref for stable callback
  const handleZoomToActivity = useCallback(() => {
    const current = selectedRef.current;
    if (current) fitToActivity(current.activity);
  }, [fitToActivity]);

  const handleFocusActivity = useCallback(
    (activity: ActivityBoundsItem): boolean => {
      handleMarkerTap(activity);
      return fitToActivity(activity);
    },
    [handleMarkerTap, fitToActivity]
  );

  const handleEmptyPress = useCallback(() => {
    select({ kind: 'empty' });
    setSpider(null);
  }, [select, setSpider]);

  // One tap handler for the whole surface. The page resolves which layer the
  // finger landed on, so there is no platform-specific hit test left here.
  const handleSurfacePress = useCallback(
    async (event: MapPressEvent) => {
      const feature = event.feature;

      if (!feature) {
        handleEmptyPress();
        // The heatmap has no features of its own. From the zoom the map draws
        // per-activity detail at, the tap asks which activities lie under it.
        const zoom = currentZoomRef.current;
        if (heatmapShown && zoom >= UNDER_POINT_MIN_ZOOM) {
          const [longitude, latitude] = event.coordinate;
          lookUpUnderPoint(latitude, longitude, zoom);
        }
        return;
      }

      if (feature.layerId === SECTIONS_LINE_LAYER_ID) {
        const ids = sectionIdsAtTap(event.features?.length ? event.features : [feature]);
        // The tap replaces the held selection. Several sections under it wait for the
        // chooser, and the one chosen there becomes the selection.
        const [onlyId] = ids;
        if (ids.length === 1 && onlyId !== undefined) {
          select({ kind: 'section', sectionId: onlyId });
        } else if (ids.length > 1) {
          select({ kind: 'empty' });
          chooseSection(ids, event.coordinate);
        }
        return;
      }

      if (feature.layerId === ROUTES_LINE_LAYER_ID) {
        const routeId = feature.properties?.id;
        if (typeof routeId !== 'string' || routeId.length === 0) return;
        // The route's popup sits where the activity's and the section's do,
        // so it takes their place.
        setSpider(null);
        select({ kind: 'route', routeId });
        return;
      }

      if (feature.layerId === SPIDER_POINT_LAYER_ID) {
        const activityId = feature.properties?.id;
        const activity = activities.find((a) => a.id === activityId);
        if (activity) {
          setSpider(null);
          handleMarkerTap(activity);
        }
        return;
      }

      if (feature.layerId === CLUSTER_CIRCLE_LAYER_ID) {
        // Fit the camera to the cluster's leaves. That gives a tighter, more
        // predictable zoom than the next supercluster split point.
        const clusterId = Number(feature.properties?.cluster_id);
        if (!Number.isFinite(clusterId)) return;
        const coords = (feature.geometry as GeoJSON.Point | null)?.coordinates as
          [number, number] | undefined;
        if (!coords) return;

        const pointCount = Number(feature.properties?.point_count ?? 0);
        // Cap at 100 leaves - plenty for bounds computation, cheap to transfer.
        const limit = Math.max(1, Math.min(pointCount || 100, 100));
        const leaves =
          (await surfaceRef.current?.getClusterLeaves(CLUSTER_SOURCE_ID, clusterId, limit, 0)) ??
          [];

        const plan = planClusterZoom(leaves, coords, pointCount || leaves.length);
        if (plan.kind === 'fitBounds') {
          if (!overviewPadding) return;
          surfaceRef.current?.fitBounds(
            { sw: plan.bounds.sw, ne: plan.bounds.ne },
            overviewPadding,
            plan.durationMs
          );
        } else if (plan.kind === 'stacked') {
          // Leaves are stacked on top of each other - fan out into a spider
          // pattern so each underlying activity is tappable.
          setSpider({ center: coords, leaves });
        } else {
          // No leaves came back, and the page says nothing about why. Ask
          // supercluster where this cluster splits and go there, so the tap is
          // never a tap that did nothing. A split zoom it cannot give either
          // leaves the camera centred on the cluster, which still moves.
          const splitZoom = await surfaceRef.current?.getClusterExpansionZoom(
            CLUSTER_SOURCE_ID,
            clusterId
          );
          surfaceRef.current?.setCamera(
            {
              center: coords,
              zoom: Number.isFinite(splitZoom) ? (splitZoom as number) : undefined,
            },
            CLUSTER_EXPAND_DURATION_MS
          );
        }
        return;
      }

      if (feature.layerId === UNCLUSTERED_POINT_LAYER_ID) {
        // Starts no zoom will pull apart, thirty rides from one garage, fan out.
        const hits = event.features && event.features.length > 0 ? event.features : [feature];
        const stacked = stackedOn(hits.map(asPointFeature));
        const [first] = stacked;
        if (first && stacked.length > 1) {
          setSpider({
            center: (first.geometry as GeoJSON.Point).coordinates as [number, number],
            leaves: stacked,
          });
          return;
        }
      }

      if (feature.layerId === UNCLUSTERED_POINT_LAYER_ID) {
        const activityId = feature.properties?.id;
        const activity = activities.find((a) => a.id === activityId);
        if (activity) handleMarkerTap(activity);
      }
    },
    [
      activities,
      handleEmptyPress,
      handleMarkerTap,
      select,
      chooseSection,
      setSpider,
      surfaceRef,
      currentZoomRef,
      heatmapShown,
      lookUpUnderPoint,
      overviewPadding,
    ]
  );

  // Ref for spider dismissal during gestures (avoids adding setSpider to hot path deps)
  const setSpiderRef = useRef(setSpider);
  setSpiderRef.current = setSpider;
  const spiderDismissedRef = useRef(false);

  // Handle map region change to update compass (real-time during gesture)
  // The compass rotates per frame from bearingAnim. Its visibility is state that changes only when
  // the camera crosses north-up flat, so the per-frame path stays on the animated value.
  const [compassShown, setCompassShown] = useState(false);

  const handleRegionIsChanging = useCallback(
    (state: MapCameraState) => {
      bearingAnim.setValue(-state.bearing);
      setCompassShown(!isNorthUpFlat(state.bearing, state.pitch));
      currentZoomLevel.current = state.zoom;
      // Dismiss spider on first gesture frame (avoid repeated calls)
      if (!spiderDismissedRef.current) {
        spiderDismissedRef.current = true;
        setSpiderRef.current(null);
        // Reset flag after gesture settles
        setTimeout(() => {
          spiderDismissedRef.current = false;
        }, 500);
      }
    },
    [bearingAnim, currentZoomLevel]
  );

  // Handle region change end - track zoom level and center.
  // Zoom and center are debounced because they drive attribution recalculation,
  // which is expensive for satellite.
  const handleRegionDidChange = useCallback(
    (state: MapCameraState) => {
      const { zoom, center, bounds } = state;

      // Update immediately for handlers that read it synchronously
      currentZoomLevel.current = zoom;
      setCompassShown(!isNorthUpFlat(state.bearing, state.pitch));

      if (zoomCenterDebounceRef.current) clearTimeout(zoomCenterDebounceRef.current);
      zoomCenterDebounceRef.current = setTimeout(() => {
        if (Math.abs(zoom - prevZoomRef.current) > 0.01) {
          prevZoomRef.current = zoom;
          currentZoomRef.current = zoom;
        }
        const prev = prevCenterRef.current;
        if (!prev || Math.abs(prev[0] - center[0]) > 1e-6 || Math.abs(prev[1] - center[1]) > 1e-6) {
          prevCenterRef.current = center;
          currentCenterRef.current = center;
        }

        // Persist camera position for restore on next visit (fire-and-forget)
        if (zoom > 0) {
          saveMapCameraState(center, zoom);
          onCameraSettled?.(center, zoom, bounds);
        }
      }, REGION_SETTLE_DEBOUNCE_MS);

      markUserInteracted();
    },
    [currentZoomLevel, currentZoomRef, currentCenterRef, onCameraSettled, markUserInteracted]
  );

  // One-time jump to user location (shows dot, no tracking)
  const { userLocation, locationLoading, locate } = useLocateUser();
  const handleGetLocation = useCallback(() => locate(surfaceRef.current), [locate, surfaceRef]);

  // Toggle activities visibility - clear selection when hiding
  const toggleActivities = useCallback(() => {
    setShowActivities((current) => {
      if (current) dropSelection('activity');
      return !current;
    });
  }, [setShowActivities, dropSelection]);

  // Toggle sections visibility - clear selection when hiding
  const toggleSections = useCallback(() => {
    setShowSections((current) => {
      if (current) dropSelection('section');
      return !current;
    });
  }, [setShowSections, dropSelection]);

  // Toggle routes visibility - clear selection when hiding
  const toggleRoutes = useCallback(() => {
    setShowRoutes((current) => {
      if (current) dropSelection('route');
      return !current;
    });
  }, [setShowRoutes, dropSelection]);

  // Reset bearing to north and pitch to straight down
  const resetOrientation = useCallback(() => {
    surfaceRef.current?.resetOrientation();
  }, [surfaceRef]);

  // Fit all activities in view - recalculates bounds from all current activities
  const handleFitAll = useCallback(() => {
    if (activities.length === 0 || !overviewPadding) return;

    // Calculate bounds from all activities
    // bounds format: [[minLat, minLng], [maxLat, maxLng]]
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const activity of activities) {
      const bounds = activity.bounds;
      if (bounds && Array.isArray(bounds) && bounds.length === 2) {
        const [min, max] = bounds;
        if (Array.isArray(min) && Array.isArray(max) && min.length >= 2 && max.length >= 2) {
          minLat = Math.min(minLat, min[0]);
          minLng = Math.min(minLng, min[1]);
          maxLat = Math.max(maxLat, max[0]);
          maxLng = Math.max(maxLng, max[1]);
        }
      }
    }

    // Validate bounds
    if (!Number.isFinite(minLat) || !Number.isFinite(maxLat)) return;

    surfaceRef.current?.fitBounds(
      { sw: [minLng, minLat], ne: [maxLng, maxLat] },
      overviewPadding,
      cameraMove.move
    );
  }, [activities, surfaceRef, overviewPadding]);

  return {
    handleMarkerTap,
    handleClosePopup,
    handleViewDetails,
    handleZoomToActivity,
    handleFocusActivity,
    handleSurfacePress,
    handleEmptyPress,
    handleRegionIsChanging,
    handleRegionDidChange,
    handleGetLocation,
    userLocation,
    locationLoading,
    toggleActivities,
    toggleSections,
    toggleRoutes,
    resetOrientation,
    handleFitAll,
    compassShown,
  };
}
