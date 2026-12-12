/**
 * Camera position management for ActivityMapView.
 *
 * Tracks the viewport, syncs the compass and finds the user. The track is
 * fitted once, by the surface's initial camera, and never again here.
 * Position lives in refs rather than state so a gesture does not re-render
 * the tree sixty times a second.
 *
 * The renderer keeps its own camera across a style swap, so there is no saved
 * position to restore and no remount to retry.
 */

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { Animated } from 'react-native';
import { type LatLng, type MapLibreBounds, getMapLibreBounds } from '@/shared/geo/polyline';
import type { MapCameraState, MapSurfaceRef } from '@/features/maps/components/MapSurface';
import type { LngLatBounds } from '@/features/maps/lib/coordinates';
import type { MapCameraSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { useCompassShown } from '@/features/maps/lib/mapControlColumnLayout';
import { useLocateUser } from './useLocateUser';

interface UseMapCameraParams {
  validCoordinates: LatLng[];
}

interface UseMapCameraResult {
  /** Ref to attach to the map surface */
  surfaceRef: React.RefObject<MapSurfaceRef | null>;
  /** Whether the 2D map has finished loading and is ready for camera commands */
  mapReady: boolean;
  /** Whether the surface reported it cannot draw a basemap at all */
  mapFailed: boolean;
  /** Computed bounds for the activity track */
  bounds: MapLibreBounds | null;
  /** Center of computed bounds ([lng, lat]) */
  boundsCenter: [number, number] | null;
  /** Current viewport center ref (updated on region change, no re-renders) */
  currentCenterRef: React.MutableRefObject<[number, number] | null>;
  /** Current viewport extent ref (updated on region change, null until one is reported) */
  currentBoundsRef: React.MutableRefObject<LngLatBounds | null>;
  /** Current viewport zoom ref (updated on region change, no re-renders) */
  currentZoomRef: React.MutableRefObject<number>;
  /**
   * Where the surface last settled, or null while it has never reported a
   * viewport. Read when the surface is being hidden, so the remount that
   * follows opens on the same view rather than fitting the track again.
   */
  settledCameraRef: React.MutableRefObject<MapCameraSpec | null>;
  /** Animated bearing value for compass arrow (degrees, negated) */
  bearingAnim: Animated.Value;
  /** Whether the camera is off north-up flat, so the compass is drawn */
  compassShown: boolean;
  /** Whether GPS location is currently loading */
  locationLoading: boolean;
  /** The last fix the locate button found, [lng, lat], for the dot */
  userLocation: [number, number] | null;
  /** Called once the surface reports it is ready */
  handleMapReady: () => void;
  /** Called when the surface reports it cannot render a basemap */
  handleMapFailed: () => void;
  /** Called when the surface is unmounted, so the next one starts not ready */
  resetSurface: () => void;
  /** Called continuously during a gesture (bearing sync for compass) */
  handleRegionIsChanging: (state: MapCameraState) => void;
  /** Called once a gesture settles (viewport tracking) */
  handleRegionDidChange: (state: MapCameraState) => void;
  /** Reset map orientation to north */
  resetOrientation: () => void;
  /** Get user location and fly camera there */
  handleGetLocation: () => Promise<void>;
}

export function useMapCamera({ validCoordinates }: UseMapCameraParams): UseMapCameraResult {
  const surfaceRef = useRef<MapSurfaceRef>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const { userLocation, locationLoading, locate } = useLocateUser();
  const bearingAnim = useRef(new Animated.Value(0)).current;
  const [compassShown, reportCamera] = useCompassShown();

  const bounds = useMemo(() => getMapLibreBounds(validCoordinates), [validCoordinates]);

  const boundsCenter = useMemo((): [number, number] | null => {
    if (!bounds) return null;
    return [(bounds.ne[0] + bounds.sw[0]) / 2, (bounds.ne[1] + bounds.sw[1]) / 2];
  }, [bounds]);

  const currentCenterRef = useRef<[number, number] | null>(boundsCenter);
  const currentZoomRef = useRef(14);
  const currentBoundsRef = useRef<LngLatBounds | null>(null);
  // Null until the surface reports a viewport, so a first mount still fits the
  // track and only a remount restores what the user was looking at.
  const settledCameraRef = useRef<MapCameraSpec | null>(null);

  // Update ref initial value if bounds becomes available after mount
  if (boundsCenter && !currentCenterRef.current) {
    currentCenterRef.current = boundsCenter;
  }

  useEffect(() => {
    return () => {
      bearingAnim.stopAnimation();
    };
  }, [bearingAnim]);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
    setMapFailed(false);
  }, []);

  // A surface that can never draw still has to be revealed, otherwise the
  // failure it is reporting is behind an invisible layer.
  const handleMapFailed = useCallback(() => {
    setMapFailed(true);
  }, []);

  // Readiness belongs to one mounted surface. A surface that is dropped takes
  // it along, otherwise its replacement is revealed before it has loaded.
  const resetSurface = useCallback(() => {
    setMapReady(false);
    setMapFailed(false);
  }, []);

  const handleRegionIsChanging = useCallback(
    (state: MapCameraState) => {
      bearingAnim.setValue(-state.bearing);
      reportCamera(state);
    },
    [bearingAnim, reportCamera]
  );

  const handleRegionDidChange = useCallback(
    (state: MapCameraState) => {
      reportCamera(state);
      currentCenterRef.current = state.center;
      currentZoomRef.current = state.zoom;
      currentBoundsRef.current = state.bounds;
      settledCameraRef.current = { center: state.center, zoom: state.zoom };
    },
    [reportCamera]
  );

  const resetOrientation = useCallback(() => {
    surfaceRef.current?.resetOrientation();
  }, []);

  const handleGetLocation = useCallback(() => locate(surfaceRef.current), [locate]);

  return {
    surfaceRef,
    mapReady,
    mapFailed,
    bounds,
    boundsCenter,
    currentCenterRef,
    currentBoundsRef,
    currentZoomRef,
    settledCameraRef,
    bearingAnim,
    compassShown,
    locationLoading,
    userLocation,
    handleMapReady,
    handleMapFailed,
    resetSurface,
    handleRegionIsChanging,
    handleRegionDidChange,
    resetOrientation,
    handleGetLocation,
  };
}
