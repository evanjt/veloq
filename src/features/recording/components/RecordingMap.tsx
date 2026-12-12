import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  AttributionOverlay,
  boundsOfLngLat,
  circlePolygon,
  emptyGrowingLngLat,
  featureCollection,
  growLngLat,
  lineFeature,
  type LngLat,
  type MapSourceSpec,
  type MapStyleType,
  MAP_CONTROL_GAP,
  MapControlButton,
  type MapCameraState,
  type MapPressEvent,
  MapSurface,
  type MapSurfaceRef,
  useMapStyleToggle,
  useSurfaceAttribution,
  pointFeature,
  pointsBetweenSourceIndices,
} from '@/features/maps';
import { recordingMapLayers } from '../lib/recordingMapLayers';
import { routeTurnMarks, TURN_MARK_SIZE } from '../lib/routeTurnMarks';
import { useRecordingLiveStore } from '../stores/RecordingLiveStore';
import { cameraMove, darkColors, layout, mapPalette, spacing } from '@/theme';
import {
  NEARBY_ROUTE_HIT_LAYER,
  followedRouteLine,
  routeIdUnderPress,
  unfollowedRouteLines,
} from '../lib/nearbyRouteLines';
import type { NearbyRouteView } from '../lib/nearbyRouteView';
import { FollowedRouteChip } from './FollowedRouteChip';
import { LOCATE_GLYPH } from '@/features/maps';
import { isPositioned } from '@/shared/geo/routePreview';
import {
  FOLLOW_ZOOM,
  initialRecordingCamera,
  positionOf,
  type InitialRecordingCamera,
} from '../lib/initialRecordingCamera';

/**
 * The basemap the athlete cycled to while riding, or null for the theme's.
 *
 * Module-scoped rather than component state, because a recording is not a
 * screen visit: it runs for hours and the athlete leaves the tab and comes
 * back. A choice that died with the component would have to be made again with
 * gloves on, mid-ride. It is still not a preference: nothing is persisted, so a
 * fresh launch opens on the theme's style again. Recording deliberately has no
 * settings row of its own.
 *
 * The recording map does NOT read `preferences.defaultStyle`. That is the style
 * chosen for browsing a finished ride, and satellite has no street names, no
 * path casing and low contrast against a bright track in sunlight.
 */
let chosenStyle: MapStyleType | null = null;

/** Forget the ride's basemap choice. For tests; nothing in the app calls it. */
export function __resetRecordingMapStyle(): void {
  chosenStyle = null;
}

/** Room around the finished track in review mode, in pixels. */
const REVIEW_FIT_PADDING = {
  top: 40,
  right: 40,
  bottom: 60,
  left: 40,
} as const;

/**
 * The camera for `waiting`, where nothing places the map yet. The live screen
 * covers the map with its waiting strip until the first fix, so the placeholder
 * is not shown there.
 */
const WAITING_CAMERA = { center: [0, 0] as LngLat, zoom: 2 };

function cameraFor(start: InitialRecordingCamera) {
  switch (start.kind) {
    case 'review':
      return { bounds: start.bounds, padding: REVIEW_FIT_PADDING };
    case 'follow':
      return { center: start.center, zoom: start.zoom };
    default:
      return WAITING_CAMERA;
  }
}

const NO_ROUTES: readonly NearbyRouteView[] = [];
const INTERACTIVE_LAYERS = [NEARBY_ROUTE_HIT_LAYER];

const NO_LINE = { points: [] as LngLat[], indices: [] as number[] };

interface RecordingMapProps {
  coordinates: [number, number][]; // [lat, lng] from recording streams
  /**
   * How many of `coordinates` to draw. A live recording passes the store's own
   * array, which grows in place, with the length its render saw.
   */
  coordinateCount?: number | undefined;
  currentLocation: { latitude: number; longitude: number } | null;
  /**
   * The fix the entry screen held when Start was tapped. It opens the camera
   * until the live position lands; a live position always wins over it.
   */
  entryFix?: { latitude: number; longitude: number } | null | undefined;
  /**
   * The current fix's accuracy in metres, drawn as a ring on the ground around
   * the position. The entry screen passes it while the fix is acquiring.
   */
  accuracy?: number | null | undefined;
  fitBounds?: boolean | undefined; // When true, fit camera to route bounds instead of following position
  trimStart?: number | undefined; // Index for trim start (used with fitBounds)
  trimEnd?: number | undefined; // Index for trim end (used with fitBounds)
  /** Saved routes near the fix, drawn faintly; a tap on one follows it. */
  nearbyRoutes?: readonly NearbyRouteView[] | undefined;
  /** The route being followed, drawn under the live trace and named on a chip. */
  followedRoute?: NearbyRouteView | null | undefined;
  onFollowRoute?: ((routeId: string) => void) | undefined;
  onStopFollowing?: (() => void) | undefined;
  /** Opens the route picker; the layers button only renders when provided */
  onOpenRoutePicker?: (() => void) | undefined;
  /** Height over the map's foot that something else covers, which the credit sits above. */
  coveredBottom?: number | undefined;
  /**
   * Pan, zoom and rotate on a map inside a scroll view are off, so the drag scrolls the page. The
   * map is then a preview only.
   */
  interactive?: boolean | undefined;
  style?: ViewStyle | undefined;
}

function RecordingMapInner({
  coordinates,
  coordinateCount,
  currentLocation,
  entryFix,
  accuracy,
  fitBounds,
  trimStart,
  trimEnd,
  nearbyRoutes,
  followedRoute,
  onFollowRoute,
  onStopFollowing,
  onOpenRoutePicker,
  coveredBottom,
  interactive = true,
  style,
}: RecordingMapProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  // Re-render on a cycle: the choice itself lives above the component so it
  // survives the athlete leaving the tab, and this is only what redraws.
  const [, bumpStyle] = useState(0);
  const themeStyle: MapStyleType = isDark ? 'dark' : 'light';
  const chooseStyle = useCallback((next: MapStyleType) => {
    chosenStyle = next;
    bumpStyle((n) => n + 1);
  }, []);
  const { drawn: mapStyle, cycle: cycleStyle } = useMapStyleToggle(
    chosenStyle ?? themeStyle,
    chooseStyle
  );
  const surfaceRef = useRef<MapSurfaceRef>(null);
  // Released only when another screen covers this one, never while it is in
  // front, however long the recording runs.
  const screenFocused = useIsFocused();
  // Camera follows the current position until the user pans; the recenter
  // button restores following.
  const [isFollowing, setIsFollowing] = useState(true);

  const { attributionRef, initialAttribution, trackAttribution } = useSurfaceAttribution(mapStyle);

  // Only a gesture breaks the follow, and only on the live map. A camera move
  // we asked for does not.
  const handleRegionDidChange = useCallback(
    (state: MapCameraState, isUserInteraction: boolean) => {
      trackAttribution(state);
      if (isUserInteraction && !fitBounds) setIsFollowing(false);
    },
    [trackAttribution, fitBounds]
  );

  // Recording streams arrive as [lat, lng]; the map wants [lng, lat]. Each
  // point is flipped once, on the fix that brought it, rather than the whole
  // track on every fix. The points array grows in place, so the memo hands out
  // a new wrapper per length for everything keyed on it.
  const count = coordinateCount ?? coordinates.length;
  const [growth] = useState(emptyGrowingLngLat);
  // Samples with no position are left out, so a point's place in the line is not
  // its place in the track, and the trim below goes through `indices`.
  const line = useMemo(() => {
    if (count < 2) return NO_LINE;
    const points = growLngLat(growth, coordinates, count);
    return { points, indices: growth.indices };
  }, [growth, coordinates, count]);

  // Build route GeoJSON - when trimming, split into active and excluded portions.
  // The pair is carried together rather than as a flag beside two loose ends,
  // so the slices below cannot be reached with either end missing.
  const trim = useMemo(() => {
    if (!fitBounds || trimStart == null || trimEnd == null) return null;
    if (trimStart <= 0 && trimEnd >= count - 1) return null;
    return { start: trimStart, end: trimEnd };
  }, [fitBounds, trimStart, trimEnd, count]);

  const activeRoute = useMemo(() => {
    const { points } = line;
    if (points.length < 2) return featureCollection([]);
    const active = trim ? pointsBetweenSourceIndices(line, trim.start, trim.end) : points;
    return featureCollection([lineFeature(active)]);
  }, [line, trim]);

  const excludedRoute = useMemo(() => {
    if (!trim || line.points.length < 2) return featureCollection([]);
    return featureCollection([
      trim.start > 0 ? lineFeature(pointsBetweenSourceIndices(line, 0, trim.start)) : null,
      trim.end < count - 1
        ? lineFeature(pointsBetweenSourceIndices(line, trim.end, count - 1))
        : null,
    ]);
  }, [line, trim, count]);

  // The sources stay mounted with empty collections when there is nothing to draw.
  const nearbyLines = useMemo(
    () => unfollowedRouteLines(nearbyRoutes ?? NO_ROUTES, followedRoute?.id ?? null),
    [nearbyRoutes, followedRoute]
  );
  const overlayRoute = useMemo(
    () => followedRouteLine(followedRoute ? [followedRoute] : NO_ROUTES, followedRoute?.id ?? null),
    [followedRoute]
  );
  // The engine's turns on the followed line, and the next one ahead of the ride, matched by its
  // along distance. Empty while nothing is followed and on the review map.
  const routeTurns = useRecordingLiveStore((s) => s.routeTurns);
  const nextTurnAlongM = useRecordingLiveStore((s) => s.guidance?.nextTurn?.alongM ?? null);
  const turnMarks = useMemo(
    () => routeTurnMarks(followedRoute && !fitBounds ? routeTurns : [], nextTurnAlongM),
    [followedRoute, fitBounds, routeTurns, nextTurnAlongM]
  );
  const handlePress = useCallback(
    (event: MapPressEvent) => {
      const routeId = routeIdUnderPress(event.feature);
      if (routeId) onFollowRoute?.(routeId);
    },
    [onFollowRoute]
  );

  const position = useMemo(() => {
    if (!currentLocation) return featureCollection([]);
    const { latitude, longitude } = currentLocation;
    if (!isPositioned(latitude, longitude)) return featureCollection([]);
    return featureCollection([pointFeature([longitude, latitude])]);
  }, [currentLocation]);

  // Kept as a source with an empty collection when there is no ring, so the
  // layer stays mounted and only its data changes.
  const accuracyRing = useMemo(() => {
    if (!currentLocation || accuracy == null) return featureCollection([]);
    const { latitude, longitude } = currentLocation;
    if (!isPositioned(latitude, longitude)) return featureCollection([]);
    return featureCollection([circlePolygon([longitude, latitude], accuracy)]);
  }, [currentLocation, accuracy]);

  // Memoised so a fix at the same coordinates is the same array, which the
  // camera effect below depends on.
  const followTarget = useMemo(() => positionOf(currentLocation), [currentLocation]);

  const reviewBounds = useMemo(
    () => (fitBounds ? boundsOfLngLat(line.points) : null),
    [fitBounds, line]
  );

  // Live mode: keep the camera on the current position until the user pans.
  useEffect(() => {
    if (fitBounds || !isFollowing || !followTarget) return;
    surfaceRef.current?.setCamera({ center: followTarget, zoom: FOLLOW_ZOOM }, cameraMove.move);
  }, [fitBounds, isFollowing, followTarget]);

  // Review mode: frame the whole track once it is known.
  useEffect(() => {
    if (!fitBounds || !reviewBounds) return;
    surfaceRef.current?.fitBounds(reviewBounds, REVIEW_FIT_PADDING);
  }, [fitBounds, reviewBounds]);

  const sources = useMemo<Record<string, MapSourceSpec>>(
    () => ({
      'nearby-routes': { kind: 'geojson', data: nearbyLines },
      'route-overlay': { kind: 'geojson', data: overlayRoute },
      'route-turns': { kind: 'geojson', data: turnMarks },
      'excluded-route': { kind: 'geojson', data: excludedRoute },
      // The live line only ever gains points at its end, so the surface ships
      // the fix rather than the ride. A trim moves the ends and falls back to
      // the whole line on its own.
      'recording-route': { kind: 'geojson', data: activeRoute, growing: true },
      'current-accuracy': { kind: 'geojson', data: accuracyRing },
      'current-position': { kind: 'geojson', data: position },
    }),
    [nearbyLines, overlayRoute, turnMarks, excludedRoute, activeRoute, accuracyRing, position]
  );

  const layers = useMemo(
    () => recordingMapLayers(mapPalette(mapStyle), isDark, TURN_MARK_SIZE),
    [mapStyle, isDark]
  );

  const initialCamera = useMemo(
    () =>
      cameraFor(
        initialRecordingCamera({
          reviewBounds,
          followTarget,
          entryFix: positionOf(entryFix),
        })
      ),
    // Only the first value matters: later moves go through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Later camera moves use the ref.
    []
  );

  return (
    <View style={[styles.container, style]}>
      <MapSurface
        ref={surfaceRef}
        mapStyle={mapStyle}
        initialCamera={initialCamera}
        sources={sources}
        layers={layers}
        released={!screenFocused}
        interactiveLayers={INTERACTIVE_LAYERS}
        onPress={handlePress}
        onRegionDidChange={handleRegionDidChange}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        rotateEnabled={interactive}
      />
      <AttributionOverlay
        ref={attributionRef}
        initialAttribution={initialAttribution}
        bottomInset={coveredBottom}
      />

      {followedRoute && onStopFollowing ? (
        <View style={styles.followed} pointerEvents="box-none">
          <FollowedRouteChip route={followedRoute} onStop={onStopFollowing} />
        </View>
      ) : null}

      {/* Map controls (live mode only) */}
      {!fitBounds && (
        <View style={styles.controls}>
          {onOpenRoutePicker ? (
            <MapControlButton
              testID="recording-map-route-overlay"
              selected={!!followedRoute}
              onPress={onOpenRoutePicker}
              accessibilityLabel={t('recording.routeOverlay.title')}
            >
              <MapControlButton.Glyph name="map-marker-path" />
            </MapControlButton>
          ) : null}
          <MapControlButton
            testID="recording-map-style"
            onPress={cycleStyle}
            accessibilityLabel={t('maps.toggleStyle')}
          >
            <MapControlButton.Glyph name="layers" />
          </MapControlButton>
          {!isFollowing && (
            <MapControlButton
              testID="recording-map-recenter"
              onPress={() => setIsFollowing(true)}
              accessibilityLabel={t('maps.goToLocation')}
            >
              <MapControlButton.Glyph name={LOCATE_GLYPH} />
            </MapControlButton>
          )}
        </View>
      )}
    </View>
  );
}

export const RecordingMap = React.memo(RecordingMapInner);

/**
 * The width from the map's right edge that the control column takes, with the
 * margin beside it. An overlay drawn at the top of the map stops short of this,
 * so it never draws under a control.
 */
export const MAP_OVERLAY_RIGHT_INSET = layout.minTapTarget + spacing.md;

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: darkColors.surfacePage,
  },
  // Left of the map controls, which take the right edge.
  followed: {
    position: 'absolute',
    left: spacing.sm,
    right: MAP_OVERLAY_RIGHT_INSET,
    top: spacing.sm,
  },
  controls: {
    position: 'absolute',
    right: spacing.sm,
    top: spacing.sm,
    gap: MAP_CONTROL_GAP,
  },
});
