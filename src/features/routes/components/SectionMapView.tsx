/**
 * Hero map view for section detail page.
 * Displays the section polyline (medoid trace) prominently.
 *
 * Performance optimisation: Pre-loads all activity traces as a FeatureCollection
 * and uses filter expressions to show/hide them. This avoids expensive shape
 * geometry updates when the user scrubs through different activities.
 *
 * When interactive={true} (section detail hero), renders a full control stack
 * matching ActivityMapView: style toggle, 3D terrain, compass, GPS, fullscreen.
 *
 * Wrapped in React.memo to prevent re-renders during scrubbing when props are stable.
 */

import React, { useMemo, useRef, useState, useCallback, useEffect, memo } from 'react';
import { View, StatusBar, Animated, Platform, useWindowDimensions } from 'react-native';
import { FullscreenSurface } from '@/shared/ui/FullscreenSurface';
import { useTranslation } from 'react-i18next';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import {
  cameraMove,
  colorWithOpacity,
  iconSize,
  layout,
  mapPalette,
  opacity,
  spacing,
  type MapPalette,
  sectionPaletteIndex,
} from '@/theme';
import { useMapPreferences } from '@/features/settings';
import { useTheme } from '@/shared/app';
import { useMapHeldFocus, useMapSheetHost } from '@/shared/app/MapSheetHost';
import {
  useSettleCamera,
  focusFitInset,
  BaseMapView,
  boundsOfLngLat,
  featureCollection,
  getStyleIcon,
  statusBarStyleForMap,
  lngLatFromShort,
  lngLatFromShortPoint,
  type LineDirection,
  ENDPOINT_AND_DIRECTION_IMAGES,
  type MapCameraSpec,
  type MapCameraState,
  type MapSideCover,
  type MapPressEvent,
  type MapSurfaceRef,
  AttributionOverlay,
  SlottedMapSurface,
  useInMapSurfaceSlot,
  pointFeature,
  TRIM_UPDATE_THROTTLE_MS,
  useMapFullscreen,
  useMapStyleToggle,
  useSurfaceAttribution,
  useTerrainFallback,
  EMPTY_FEATURE_COLLECTION,
  buildUserLocationCollection,
  useLocateUser,
  mapControlColumnLayout,
  MapControlButton,
  MapLayersButton,
  MapLayersMenu,
  layersMenuPlacement,
  useDetailLayers,
  useLayersMenu,
  withContextLayers,
  visibleMapInset,
  HIGHLIGHT_THROTTLE_MS,
  buildSubjectTerrain,
  useSharedTerrain3D,
} from '@/features/maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressTarget } from '@/shared/ui/PressTarget';
import { useSheetWindow } from '@/shared/app/TopSafeAreaContext';
import { useThrottledValue } from '@/shared/ui/useThrottledValue';
import { ExpandMark } from '@/shared/ui/ExpandMark';
import { Icon } from '@/shared/ui/Icon';
import type { FrequentSection, RoutePoint, ActivityType } from '@/types';
import { toActivityType } from '@/features/routes/types';
import { onlySport } from '@/shared/activity/sportSet';
import { useSectionMapLayers } from './useSectionMapLayers';
import {
  cutLineByProgress,
  deltaLineBands,
  lineBandExpression,
  LOCATE_GLYPH,
  noDataRanges,
} from '@/features/maps';
import type { SectionDeltaLine } from '../lib/deltaLayout';
import { scrubMarkerCollection, scrubMarkerPoint } from '../lib/scrubMarker';
import { DetailMapLegend, hasLegendLayers } from './DetailMapLegend';
import {
  buildSectionLayers,
  buildSectionSources,
  drawnSectionDirection,
  sectionMapSpecs,
} from './sectionMapLayerSpecs';
import { useStableBy } from '@/shared/app/useStableBy';
import {
  SECTION_MAP_BOUNDS_SPAN_SHARE,
  SECTION_MAP_FIT_PADDING,
  SECTION_MAP_MAX_ZOOM,
  sectionCameraSpec,
} from '@/features/routes/lib/sectionMapCamera';
import { effortAtTap, SECTION_EFFORT_HIT_LAYER_ID } from '../lib/effortAtTap';
import { styles } from './sectionMapView.styles';

interface SectionMapViewProps {
  section: FrequentSection;
  /** Whether a regional orthophoto covers the ground shown; a smart style draws satellite only when it does. */
  imagerySharp?: boolean | undefined;
  /**
   * The sport the screen is reading the section in. Without one the map takes
   * the section's only sport, and for ground several sports have taken, the
   * athlete's default style and the neutral line colour.
   */
  sportType?: string | undefined;
  height?: number | undefined;
  /** Enable map interaction (zoom, pan). Default false for preview, true for detail. */
  interactive?: boolean | undefined;
  /** Enable tap to fullscreen */
  enableFullscreen?: boolean | undefined;
  /** Optional full activity track to show as a shadow behind the section */
  shadowTrack?: [number, number][] | undefined;
  /** Points, as longitude and latitude, the map fits when `seq` moves: a picked subject shown on the map. */
  focusFrame?: { seq: number; points: [number, number][] } | undefined;
  /** Activity ID to highlight (show prominently) */
  highlightedActivityId?: string | null | undefined;
  /** Specific lap points to highlight (takes precedence over highlightedActivityId) */
  highlightedLapPoints?: RoutePoint[] | undefined;
  /** When the highlighted attempt was ridden, which the map key names it by. */
  highlightedActivityDate?: Date | undefined;
  /** The activity the page was opened from, the only one the key calls "This activity". */
  pageActivityId?: string | undefined;
  /**
   * Pre-loaded activity traces for fast scrubbing.
   * When provided, all traces are rendered in a single FeatureCollection
   * and a filter expression is used to show only the highlighted one.
   * This avoids expensive shape geometry updates during scrubbing.
   */
  allActivityTraces?: Record<string, RoutePoint[]> | undefined;
  /** Trim range for bounds editing - when set, shows full polyline faded + trimmed portion highlighted */
  trimRange?: { start: number; end: number } | null | undefined;
  /** Extension track for expanding section bounds - shown as faded line beyond the section */
  extensionTrack?: RoutePoint[] | null | undefined;
  /**
   * Bottom edge of whatever covers the map's top, inset and header included.
   * The map draws edge to edge, so the legend and the controls start below it.
   */
  headerBottom?: number | undefined;
  /**
   * The height over the map's foot that something else covers: its sheet at the stop it rests
   * at, or a map tool's bar. The section is fitted above it and the controls stop short of it,
   * and a change refits the section.
   */
  coveredBottom?: number | undefined;
  /** Width over the map's sides that a regular-width side panel covers. The section is fitted beside it. */
  coveredLeft?: number | undefined;
  coveredRight?: number | undefined;
  /** Corner radius of the rounded sheet top under `coveredBottom`, which the credit keeps clear of. */
  coveredBottomRadius?: number | undefined;
  /** The attempt the chart's delta plot shows. While set, the section line is coloured by it. */
  deltaLine?: SectionDeltaLine | null | undefined;
  /**
   * The direction the performance panel is on, drawn as chevrons along the
   * section line. Null where the section is ridden one way only.
   */
  shownDirection?: LineDirection | null | undefined;
  /** Metres along the section the delta chart is scrubbed to, drawn as a marker. Null when idle. */
  scrubDistanceM?: number | null | undefined;
  /**
   * What a tap on a preview map does in place of fullscreen, such as opening
   * the section's screen. Ignored when the map is interactive.
   */
  onPress?: (() => void) | undefined;
  /** Opens the library section or route a tap landed on, returning whether it named one. */
  onContextPress?: ((event: MapPressEvent) => boolean) | undefined;
  /** Says what `onPress` does, for a screen reader. */
  pressLabel?: string | undefined;
  /** A tap on an effort's drawn trace, named by its activity. Without it traces are not hit-tested. */
  onEffortPress?: ((activityId: string) => void) | undefined;
  /** How many times a card has asked the map to fit its selection. */
  focusSeq?: number | undefined;
  /** The camera that fits the selection clear of `cover`, flown to when `focusSeq` moves. */
  focusCameraFor?: ((cover: MapSideCover) => MapCameraSpec | null) | undefined;
}

// Stable identities, so the closed-modal memos below return the same empty set
// every render rather than a new one the surface would re-stringify.
const EMPTY_SOURCES: ReturnType<typeof buildSectionSources> = {};
const EMPTY_LAYERS: ReturnType<typeof buildSectionLayers> = [];

export const SectionMapView = memo(function SectionMapView({
  section,
  imagerySharp,
  sportType,
  height = 200,
  interactive = false,
  enableFullscreen = false,
  shadowTrack,
  focusFrame,
  highlightedActivityId = null,
  highlightedLapPoints,
  highlightedActivityDate,
  scrubDistanceM = null,
  pageActivityId,
  allActivityTraces,
  trimRange = null,
  extensionTrack = null,
  headerBottom = 0,
  coveredBottom = 0,
  coveredLeft = 0,
  coveredRight = 0,
  coveredBottomRadius = 0,
  deltaLine = null,
  shownDirection = null,
  onPress,
  onContextPress,
  pressLabel,
  onEffortPress,
  focusSeq = 0,
  focusCameraFor,
}: SectionMapViewProps) {
  const { t } = useTranslation();
  const { isFullscreen, openFullscreen, closeFullscreen } = useMapFullscreen({
    enableFullscreen,
  });
  const { getStyleForActivity, preferences } = useMapPreferences();

  // The first row of the map that is not under the status bar or the header.
  // Everything floated over the map's top corners starts here.
  const fullscreenInsets = useSafeAreaInsets();
  const overlayTop = headerBottom + spacing.sm;

  // The engine sends the sport as a string, so it is read against the one
  // activity vocabulary the app keeps. A sport nothing recognises is `Other`,
  // which has a style and a colour of its own; calling it a road ride hands
  // back the wrong one of the athlete's own choices.
  const sport = sportType ?? onlySport(section.sportTypes);
  const validSportType: ActivityType | undefined = sport ? toActivityType(sport) : undefined;

  const preferredStyle = validSportType
    ? getStyleForActivity(validSportType)
    : preferences.defaultStyle;
  const [currentMapStyle, setCurrentMapStyle] = useState(preferredStyle);
  const {
    drawn: drawnMapStyle,
    next: nextMapStyle,
    cycle: toggleMapStyle,
  } = useMapStyleToggle(currentMapStyle, setCurrentMapStyle, imagerySharp);
  // Controls and legends over the map follow the app theme, not the base drawn under them.
  const { isDark } = useTheme();
  const activityColor = sportMarkColour(validSportType ?? 'Other', isDark);
  const palette = mapPalette(drawnMapStyle);
  // The slot the section's list row and its line on the activity map carry.
  const sectionColour = palette.layer.sections[sectionPaletteIndex(section.id)];
  const surfaceRef = useRef<MapSurfaceRef>(null);
  const [mapReady, setMapReady] = useState(false);
  const handleMapReady = useCallback(() => setMapReady(true), []);
  const inSlot = useInMapSurfaceSlot();
  // Interactive-mode state
  const { is3D: is3DMode, setIs3D: setIs3DMode } = useSharedTerrain3D(false);
  const detailLayers = useDetailLayers('section', drawnMapStyle, isDark, {
    sectionId: section.id,
    terrain: is3DMode,
  });
  const layersMenu = useLayersMenu(detailLayers.rows.length > 0);
  const { attributionRef, initialAttribution, trackAttribution } = useSurfaceAttribution(
    drawnMapStyle,
    { is3D: is3DMode }
  );
  const handleRegionDidChange = useCallback(
    (state: MapCameraState) => {
      trackAttribution(state);
    },
    [trackAttribution]
  );
  const { userLocation, locationLoading, locate } = useLocateUser();
  // A screen covered by another keeps its WebViews but releases their maps,
  // which hold the GL context and every tile texture in it. A map in a host
  // stays held under its own sheet.
  const sheetKey = useMapSheetHost()?.key;
  const screenFocused = useMapHeldFocus();
  const bearingAnim = useRef(new Animated.Value(0)).current;

  // Memoised so the empty fallback is one array rather than a fresh one each
  // render, which recomputed every projection below it.
  const polyline = section.polyline;
  const displayPoints = useMemo(() => polyline || [], [polyline]);
  const sectionCoords = useMemo(() => lngLatFromShort(displayPoints), [displayPoints]);
  // The section's line in the order the shown attempt rode it.
  const scrubLine = useMemo(
    () => (deltaLine?.direction === 'reverse' ? [...displayPoints].reverse() : displayPoints),
    [displayPoints, deltaLine?.direction]
  );
  const scrubPoint = useMemo(
    () =>
      scrubMarkerPoint({
        distanceM: scrubDistanceM,
        lengthM: deltaLine?.sectionLengthM ?? section.distanceMeters,
        lapPoints: highlightedLapPoints,
        linePoints: scrubLine,
      }),
    [
      scrubDistanceM,
      deltaLine?.sectionLengthM,
      section.distanceMeters,
      highlightedLapPoints,
      scrubLine,
    ]
  );
  // The marker moves at chart frame rate, so it reaches the surface once a frame.
  const scrubGeoJSON = useThrottledValue(
    useMemo(() => scrubMarkerCollection(scrubPoint), [scrubPoint]),
    HIGHLIGHT_THROTTLE_MS
  );

  // Expand mode fits the whole context window, not just the section portion, so
  // the user can see what there is to expand into.
  const extensionCoords = useMemo(
    () => (extensionTrack ? lngLatFromShort(extensionTrack) : []),
    [extensionTrack]
  );
  const hasRoute = sectionCoords.length > 0;
  // Fullscreen button is part of control stack when interactive
  const isTrimming = !!trimRange;
  // Style, compass and location always show; 3D needs a line, full screen is off while trimming.
  const controlCount =
    3 +
    (detailLayers.rows.length > 0 ? 1 : 0) +
    (hasRoute ? 1 : 0) +
    (enableFullscreen && !isTrimming ? 1 : 0);
  const {
    maxHeight: controlsMaxHeight,
    width: controlsWidth,
    footprint: controlsFootprint,
  } = mapControlColumnLayout(controlCount, height - coveredBottom, overlayTop);
  // The section is fitted to what the header, the sheet or tool below and, when it is drawn, the
  // control column leave visible.
  const { width: mapWidth } = useWindowDimensions();
  const fitPadding = useMemo(
    () =>
      visibleMapInset({
        width: mapWidth,
        height,
        coveredTop: overlayTop,
        coveredLeft,
        coveredRight: coveredRight + (interactive ? controlsFootprint : 0),
        coveredBottom,
        margin: SECTION_MAP_FIT_PADDING,
      }),
    [
      mapWidth,
      height,
      overlayTop,
      interactive,
      controlsFootprint,
      coveredBottom,
      coveredLeft,
      coveredRight,
    ]
  );

  // Stop in-flight animations on unmount
  useEffect(() => {
    return () => {
      bearingAnim.stopAnimation();
    };
  }, [bearingAnim]);

  // Frame each section once and again on entering or leaving expand mode. A change in what covers the
  // map, as the sheet settles at another stop or a tool's bar replaces it, moves the camera through
  // `useSettleCamera`.
  // Keying the refit on the geometry took the camera back on every `sections`
  // event, because the detail bundle hands down a fresh `polyline` array of the
  // same points, so panning the map was undone by the next sync. Extending
  // further inside expand mode is the athlete moving the handle rather than a
  // mode change, so it leaves the viewport alone too.
  const { markMoved, markFramed } = useSettleCamera(fitPadding, surfaceRef, mapReady);
  const handleRegionChanging = useCallback(() => markMoved(), [markMoved]);
  const isExpanding = extensionCoords.length > 0;
  const frameKey = `${section.id}|${isExpanding}`;
  // A slot moves its shared camera to each subject it takes, or back to where one was left, so
  // there only a later key refits the section.
  const framedSection = useRef<string | null>(inSlot ? frameKey : null);
  useEffect(() => {
    if (framedSection.current === frameKey) return;
    const nextBounds = boundsOfLngLat(
      isExpanding ? extensionCoords : sectionCoords,
      SECTION_MAP_BOUNDS_SPAN_SHARE
    );
    if (!nextBounds) return;
    framedSection.current = frameKey;
    surfaceRef.current?.fitBounds(nextBounds, fitPadding, cameraMove.move);
    markFramed();
  }, [frameKey, extensionCoords, sectionCoords, isExpanding, fitPadding, markFramed]);

  // A picked subject is fitted once per request, to what the sheet leaves visible at Peek, where
  // `focusOnMap` puts it, and the settle that follows keeps the fit through the move.
  const sheetWindow = useSheetWindow();
  const focusedSeq = useRef(focusFrame?.seq ?? 0);
  const focusCover = {
    top: overlayTop,
    left: coveredLeft,
    right: coveredRight + (interactive ? controlsFootprint : 0),
  };
  useEffect(() => {
    if (!focusFrame || focusFrame.seq === focusedSeq.current) return;
    const frame = boundsOfLngLat(focusFrame.points, SECTION_MAP_BOUNDS_SPAN_SHARE);
    if (!frame) return;
    focusedSeq.current = focusFrame.seq;
    const inset = focusFitInset(Platform.OS, Platform.Version, sheetWindow, focusCover);
    surfaceRef.current?.fitBounds(frame, inset, cameraMove.move);
    markFramed();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the cover is read as it is when the request lands
  }, [focusFrame]);

  // A card's request to show an effort flies to it once per request, clear of the key and the
  // control column. A card mounted afresh with a request already made leaves the camera alone.
  const focusCamera = useMemo(
    () => focusCameraFor?.({ top: headerBottom, left: coveredLeft, right: coveredRight }) ?? null,
    [focusCameraFor, headerBottom, coveredLeft, coveredRight]
  );
  const focusCameraRef = useRef(focusCamera);
  focusCameraRef.current = focusCamera;
  const handledFocusSeqRef = useRef(focusSeq);
  useEffect(() => {
    if (focusSeq === handledFocusSeqRef.current) return;
    handledFocusSeqRef.current = focusSeq;
    if (!focusCameraRef.current) return;
    markMoved();
    surfaceRef.current?.setCamera(focusCameraRef.current, cameraMove.move);
  }, [focusSeq, markMoved]);

  const handleSurfacePress = useCallback(
    (event: MapPressEvent) => {
      const effort = onEffortPress
        ? effortAtTap(event.features ?? [], SECTION_EFFORT_HIT_LAYER_ID)
        : null;
      if (effort !== null) {
        onEffortPress?.(effort);
        return;
      }
      onContextPress?.(event);
    },
    [onEffortPress, onContextPress]
  );

  // A surface with no elevation tiles for the terrain reports it and the map lies flat again.
  const handleTerrainFailed = useCallback(() => setIs3DMode(false), [setIs3DMode]);
  const { onTerrainUnavailable, terrainNotice } = useTerrainFallback(handleTerrainFailed);

  // Handle bearing changes from either renderer (for compass sync)
  const handleBearingChange = useCallback(
    (bearing: number) => {
      bearingAnim.setValue(-bearing);
    },
    [bearingAnim]
  );

  // Toggle 3D mode
  const toggle3D = useCallback(() => {
    setIs3DMode((current) => !current);
  }, [setIs3DMode]);

  // Reset orientation (bearing and pitch in 3D)
  const resetOrientation = useCallback(() => {
    surfaceRef.current?.resetOrientation();
  }, []);

  const handleGetLocation = useCallback(() => locate(surfaceRef.current), [locate]);

  const sectionLayerData = useSectionMapLayers({
    section,
    displayPoints,
    shadowTrack,
    highlightedActivityId,
    highlightedLapPoints,
    allActivityTraces,
    trimRange,
    extensionTrack,
  });

  const deltaBands = useMemo(
    () =>
      deltaLine
        ? deltaLineBands(
            deltaLine.percents,
            deltaLine.splitStepM,
            deltaLine.sectionLengthM,
            deltaLine.direction
          )
        : null,
    [deltaLine]
  );
  const deltaGapsGeoJSON = useMemo(
    () => cutLineByProgress(sectionCoords, noDataRanges(deltaBands)),
    [sectionCoords, deltaBands]
  );
  // The fullscreen map draws the section as its route line, in the same ramp.
  const fullscreenGradient = useCallback(
    (fullscreenPalette: MapPalette) =>
      deltaBands ? lineBandExpression(deltaBands, fullscreenPalette) : null,
    [deltaBands]
  );

  const legendLayers = {
    showActivity:
      sectionLayerData.highlightedTraceGeoJSON !== EMPTY_FEATURE_COLLECTION ||
      sectionLayerData.highlightedTraceFilter !== undefined,
    showEarlierVersion: sectionLayerData.shadowGeoJSON !== EMPTY_FEATURE_COLLECTION,
    attemptColour: sectionColour,
    showDelta: deltaBands !== null,
    showDeltaGaps: deltaGapsGeoJSON.features.length > 0,
    // Both maps draw the chevrons, so both keys name them.
    direction: drawnSectionDirection(shownDirection, trimRange),
  };
  const pickedAttempt = {
    activityId: highlightedActivityId,
    date: highlightedActivityDate,
    pageActivityId,
  };
  // Adjust opacity when something is highlighted or trimming
  const sectionContext = !!(highlightedActivityId || highlightedLapPoints || trimRange);

  // Use trimmed positions for markers when trimming
  // In expand mode, indices are relative to the extension track, not the section polyline
  const markerSource = trimRange && extensionTrack?.length ? extensionTrack : displayPoints;
  const startPoint = trimRange ? markerSource[trimRange.start] : displayPoints[0];
  const endPoint = trimRange
    ? markerSource[trimRange.end]
    : displayPoints[displayPoints.length - 1];

  const endpoints = useMemo(() => {
    const start = lngLatFromShortPoint(startPoint);
    const end = lngLatFromShortPoint(endPoint);
    return featureCollection([
      start ? pointFeature(start, { position: 'start' }) : null,
      end ? pointFeature(end, { position: 'end' }) : null,
    ]);
  }, [startPoint, endPoint]);

  // Trim drags arrive faster than the map needs. The slider stays smooth on the
  // UI thread while the geometry that reaches the surface is held to a budget.
  const trimmedGeoJSON = useThrottledValue(
    sectionLayerData.trimmedGeoJSON,
    TRIM_UPDATE_THROTTLE_MS
  );

  const specInput = useMemo(
    () => ({
      ...sectionLayerData,
      deltaBands,
      deltaGapsGeoJSON,
      shownDirection,
      scrubGeoJSON,
      trimmedGeoJSON,
      endpoints,
      sectionContext,
      trimRange,
      hasExtension: extensionCoords.length > 0,
      effortsTappable: onEffortPress !== undefined,
      sectionColour,
    }),
    [
      sectionColour,
      onEffortPress,
      sectionLayerData,
      deltaBands,
      deltaGapsGeoJSON,
      shownDirection,
      scrubGeoJSON,
      trimmedGeoJSON,
      endpoints,
      sectionContext,
      trimRange,
      extensionCoords.length,
    ]
  );

  const userLocationGeoJSON = useMemo(
    () => buildUserLocationCollection(userLocation),
    [userLocation]
  );

  const specs = useMemo(
    () =>
      withContextLayers(
        sectionMapSpecs({
          ...specInput,
          palette,
          userLocationGeoJSON,
          hasUserLocation: userLocation !== null,
          showExtensionAndSection: true,
          trimCasingWidth: 5,
          trimLineWidth: 4,
          traceCasingWidth: 5,
          traceLineWidth: 4,
          terrain: is3DMode,
          extentCoords: extensionCoords.length > 0 ? extensionCoords : sectionCoords,
        }),
        detailLayers.context
      ),
    [
      detailLayers.context,
      specInput,
      palette,
      userLocationGeoJSON,
      userLocation,
      extensionCoords,
      sectionCoords,
      is3DMode,
    ]
  );
  // 3D is this map tilted over the elevation model: the same sources, layers
  // and taps, with pitch and rotate gestures while it is on.
  const terrain = useMemo(
    () => (is3DMode ? buildSubjectTerrain({ subjectSource: 'section' }) : null),
    [is3DMode]
  );
  // The extent moves only with the line framed, not with what is picked on it.
  const bounds = useStableBy(specs.bounds, JSON.stringify(specs.bounds));

  // Fullscreen already draws the section through BaseMapView's own route line,
  // so it only adds the overlays and draws the trim a touch heavier.
  const fullscreenSpecArgs = useMemo(
    () => ({
      ...specInput,
      showExtensionAndSection: false,
      trimCasingWidth: 6,
      trimLineWidth: 5,
      traceCasingWidth: 6,
      traceLineWidth: 5,
    }),
    [specInput]
  );

  // Only the modal reads these, and a chart scrub sends a new `specInput` per
  // index, so building them while it is shut is a whole spec set thrown away
  // every frame of the gesture.
  const fullscreenSources = useMemo(
    () => (isFullscreen ? buildSectionSources(fullscreenSpecArgs) : EMPTY_SOURCES),
    [isFullscreen, fullscreenSpecArgs]
  );
  const fullscreenLayers = useCallback(
    (fullscreenPalette: MapPalette, terrain: boolean) =>
      isFullscreen
        ? buildSectionLayers({ ...fullscreenSpecArgs, palette: fullscreenPalette, terrain })
        : EMPTY_LAYERS,
    [isFullscreen, fullscreenSpecArgs]
  );

  if (!bounds || displayPoints.length === 0) {
    return (
      <View
        style={[
          styles.placeholder,
          { height, backgroundColor: colorWithOpacity(activityColor, opacity.tint2) },
        ]}
      >
        <Icon name="map-marker-off" size={iconSize.xl} color={activityColor} />
      </View>
    );
  }

  const mapContent = (
    <SlottedMapSurface
      ref={surfaceRef}
      mapStyle={drawnMapStyle}
      initialCamera={{
        ...sectionCameraSpec(bounds, fitPadding),
        maxZoom: SECTION_MAP_MAX_ZOOM,
      }}
      sources={specs.sources}
      layers={specs.layers}
      images={specs.images}
      interactiveLayers={specs.interactiveLayers}
      terrain={terrain}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      rotateEnabled={interactive}
      released={!screenFocused}
      onBearingChange={interactive ? handleBearingChange : undefined}
      onMapReady={handleMapReady}
      onRegionIsChanging={handleRegionChanging}
      onRegionDidChange={handleRegionDidChange}
      onTerrainUnavailable={onTerrainUnavailable}
      onPress={onEffortPress || onContextPress ? handleSurfacePress : undefined}
    />
  );

  const attributionOverlay = (
    <AttributionOverlay
      sheetKey={sheetKey}
      ref={attributionRef}
      initialAttribution={initialAttribution}
      bottomInset={coveredBottom}
      edgeRadius={coveredBottomRadius}
    />
  );

  // Whether to show the interactive control stack (not during trim mode)
  const showControls = interactive;
  const touchThrough = inSlot ? 'box-none' : 'auto';
  const showExpandOverlay = enableFullscreen && !interactive && !onPress;
  const pressable = onPress != null || enableFullscreen;

  return (
    <>
      {interactive ? (
        // Interactive map with control stack and optional 3D
        // A slot's surface sits under this view, so touches the overlays leave go through to it.
        <View style={[styles.outerContainer, { height }]} pointerEvents={touchThrough}>
          <View
            testID="section-map-container"
            style={styles.container}
            pointerEvents={touchThrough}
          >
            <View style={styles.mapLayer} pointerEvents={touchThrough}>
              {mapContent}
            </View>

            {terrainNotice}
          </View>

          {attributionOverlay}

          {/* Control buttons - rendered OUTSIDE map container for reliable touch handling */}
          {showControls ? (
            <View
              testID="section-map-controls"
              style={[
                styles.controlsContainer,
                { top: overlayTop, maxHeight: controlsMaxHeight, width: controlsWidth },
              ]}
            >
              {/* Style toggle */}
              <MapControlButton
                testID="section-map-style-toggle"
                accessibilityLabel={t('maps.toggleStyle')}
                onPress={toggleMapStyle}
              >
                <MapControlButton.Glyph name={getStyleIcon(nextMapStyle)} />
              </MapControlButton>

              {/* Layers - only shown when there is a layer to toggle */}
              {detailLayers.rows.length > 0 ? (
                <MapLayersButton
                  testID="section-map-layers"
                  open={layersMenu.open}
                  onPress={layersMenu.toggle}
                />
              ) : null}

              {/* 3D toggle */}
              {hasRoute ? (
                <MapControlButton
                  testID="section-map-3d-toggle"
                  accessibilityLabel={t(is3DMode ? 'maps.disable3D' : 'maps.enable3D')}
                  selected={is3DMode}
                  onPress={toggle3D}
                >
                  <MapControlButton.Glyph name="terrain" />
                </MapControlButton>
              ) : null}

              {/* Compass */}
              <MapControlButton
                testID="section-map-compass"
                accessibilityLabel={t('maps.resetOrientation')}
                onPress={resetOrientation}
              >
                <MapControlButton.Compass rotation={bearingAnim} />
              </MapControlButton>

              {/* GPS location */}
              <MapControlButton
                accessibilityLabel={t('maps.goToLocation')}
                accessibilityState={{ busy: locationLoading }}
                selected={userLocation !== null}
                onPress={handleGetLocation}
                disabled={locationLoading}
              >
                {locationLoading ? (
                  <MapControlButton.Spinner />
                ) : (
                  <MapControlButton.Glyph name={LOCATE_GLYPH} />
                )}
              </MapControlButton>

              {/* Fullscreen expand (hidden during trim mode) */}
              {enableFullscreen && !isTrimming ? (
                <MapControlButton
                  testID="section-map-fullscreen"
                  accessibilityLabel={t('maps.openFullscreen')}
                  onPress={openFullscreen}
                >
                  <MapControlButton.Glyph name="fullscreen" />
                </MapControlButton>
              ) : null}
            </View>
          ) : null}

          {layersMenu.open && detailLayers.rows.length > 0 ? (
            <MapLayersMenu
              testID="section-map-layers-menu"
              backdropTestID="section-map-layers-backdrop"
              rows={detailLayers.rows}
              isDark={isDark}
              onClose={layersMenu.close}
              {...layersMenuPlacement(overlayTop, 1, layout.cardMargin)}
            />
          ) : null}

          {/* The layers drawn over the section's own line, named. */}
          {interactive && hasLegendLayers(legendLayers) ? (
            <DetailMapLegend
              isDark={isDark}
              palette={palette}
              top={overlayTop}
              testID="section-map-legend"
              pickedAttempt={pickedAttempt}
              {...legendLayers}
            />
          ) : null}
        </View>
      ) : (
        // A preview: a tap opens fullscreen, or what the caller passed instead
        // press-area: a map preview that opens fullscreen
        <PressTarget
          style={[styles.container, { height }]}
          accessibilityRole="button"
          accessibilityLabel={
            onPress ? (pressLabel ?? t('maps.openFullscreen')) : t('maps.openFullscreen')
          }
          accessibilityState={{ disabled: !pressable }}
          onPress={onPress ?? openFullscreen}
          disabled={!pressable}
        >
          {mapContent}
          {attributionOverlay}
          {showExpandOverlay ? <ExpandMark /> : null}
        </PressTarget>
      )}

      {/* Fullscreen modal using BaseMapView */}
      <FullscreenSurface visible={isFullscreen} onRequestClose={closeFullscreen}>
        <StatusBar barStyle={`${statusBarStyleForMap(drawnMapStyle)}-content`} />
        <BaseMapView
          routeCoordinates={sectionCoords}
          routeContext={!!(highlightedActivityId || sectionLayerData.highlightedTraceGeoJSON)}
          routeGradient={fullscreenGradient}
          bounds={bounds || undefined}
          initialStyle={currentMapStyle}
          onClose={closeFullscreen}
          overlaySources={fullscreenSources}
          overlayLayers={fullscreenLayers}
          overlayImages={ENDPOINT_AND_DIRECTION_IMAGES}
        />
        {hasLegendLayers(legendLayers) && (
          <DetailMapLegend
            isDark={isDark}
            palette={palette}
            testID="section-map-legend"
            top={fullscreenInsets.top + spacing.sm}
            pickedAttempt={pickedAttempt}
            {...legendLayers}
          />
        )}
      </FullscreenSurface>
    </>
  );
});
