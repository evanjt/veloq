// Interactive GPS track map. One MapLibre GL JS surface, tilted over terrain
// for 3D, with style switching, chart-scrub highlighting, and section
// creation. Layer descriptions live in activityMapLayerSpecs, the control stack
// in ActivityMapControls, and styles in ActivityMapView.styles.

import React, { useMemo, useState, useRef, useCallback, useEffect, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { View, StatusBar, Image, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullscreenSurface } from '@/shared/ui/FullscreenSurface';

import { LatLng, placeablePoints } from '@/shared/geo/polyline';
import { useMapStyleToggle } from '@/features/maps/hooks/useDrawnMapStyle';
import { computeAttribution } from '@/features/maps/lib/computeAttribution';
import { buildUserLocationCollection } from '@/features/maps/lib/userLocationLayer';
import {
  getTerrainPreviewUri,
  hasTerrainPreview,
} from '@/features/maps/lib/storage/terrainPreviewCache';
import { cameraMove, iconSize, mapPalette, themePalette, type MapPalette } from '@/theme';
import { useTheme } from '@/shared/app';
import { useSharedTerrain3D } from '@/features/maps/hooks/useHostTerrain3D';
import { useMapHeldFocus, useMapSheetHost } from '@/shared/app/MapSheetHost';
import { useMapPreferences } from '@/features/settings/light';
import { useSectionCreation } from '@/features/maps/hooks/useSectionCreation';
import { useMapCamera } from '@/features/maps/hooks/useMapCamera';
import { useMapLayers } from '@/features/maps/hooks/useMapLayers';
import { useStoredTrackUrl } from '@/features/maps/hooks/useStoredTrackUrl';
import { useMapFullscreen } from '@/features/maps/hooks/useMapFullscreen';
import { useThrottledValue } from '@/shared/ui/useThrottledValue';
import { useTerrainFallback } from '@/features/maps/hooks/useTerrainFallback';
import { Icon } from '@/shared/ui/Icon';
import { Spinner } from '@/shared/ui/Spinner';
import {
  featureCollection,
  lngLatFromLatLng,
  lngLatFromLatLngPoint,
  pointFeature,
} from '@/features/maps/lib/coordinates';
import { HIGHLIGHT_THROTTLE_MS, REGION_SETTLE_DEBOUNCE_MS } from '@/features/maps/lib/mapBudgets';
import { fitInsetOptions, visibleMapInset } from '@/features/maps/lib/activityCamera';
import {
  AUTOMATIC_FIT_MAX_ZOOM,
  chooseFitInset,
  paddedFit,
  terrainOpeningCamera,
} from '@/features/maps/lib/cameraPadding';
import { restoredCamera } from '@/features/maps/lib/settledCamera';
import type { MapSideCover } from '@/features/maps/lib/selectionFrame';
import { useSettleCamera } from '@/features/maps/hooks/useSettleCamera';
import type { ActivityType, ActivityStreams } from '@/types';
import { BaseMapView } from './BaseMapView';
import { type MapCameraState, type MapPressEvent } from './MapSurface';
import { SlottedMapSurface, useInMapSurfaceSlot, useMapSurfaceSlotLive } from './MapSurfaceSlot';
import { buildActivityTerrain } from '@/features/maps/lib/terrainSpec';
import type { MapCameraSpec, MapTerrainSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';
import {
  SectionCreationOverlay,
  type CreationState,
  type SectionCreationError,
} from './SectionCreationOverlay';
import {
  type MapStyleChoice,
  type MapStyleType,
  MAP_ATTRIBUTIONS,
  TERRAIN_3D_CONFIG,
  statusBarStyleForMap,
} from './mapStyles';
import { AttributionOverlay, type AttributionOverlayRef } from './AttributionOverlay';
import { ActivityMapControls } from './ActivityMapControls';
import { ActivityMapKey } from './ActivityMapKey';
import { activityKeyRows } from '../lib/activityMapKey';
import { withContextLayers } from '../lib/contextLayerSpecs';
import { useDetailLayers } from './DetailMapLayers';
import {
  activityFitColumn,
  activityMapControlCount,
  useMapControlColumn,
} from '../lib/mapControlColumnLayout';
import { MAP_CONTROL_EDGE, MAP_CONTROL_SIZE } from './MapControlButton';
import { mapTapTarget, type MapTapTarget } from '../lib/mapTapTarget';
import {
  FULLSCREEN_MAP_IMAGES,
  activityMapSpecs,
  type ActivityLayerInput,
  type ActivitySourceInput,
  buildFullscreenMatchedRouteLayers,
  buildFullscreenSectionLayers,
  buildFullscreenSectionSources,
  FULLSCREEN_INTERACTIVE_LAYER_IDS,
} from '../lib/activityMapLayerSpecs';
import { styles } from './ActivityMapView.styles';

/** The 2D layer, held transparent until the surface reports one way or the other. */
export const ACTIVITY_MAP_2D_LAYER_TEST_ID = 'activity-map-2d-layer';

/** The feed's own snapshot, stood up while the surface behind it boots. */
const ACTIVITY_MAP_POSTER_TEST_ID = 'activity-map-poster';

/** The wait cue over the snapshot while the surface boots in 3D. */
const ACTIVITY_MAP_LOADING_CUE_TEST_ID = 'activity-map-loading-cue';

/** Section overlay for map visualization */
export interface SectionOverlay {
  /** Stable section identity for detail and highlight wiring */
  id: string;
  /** Section's consensus polyline */
  sectionPolyline: LatLng[];
  /** Activity's trace portion that overlaps with this section */
  activityPortion?: LatLng[] | undefined;
  /** Whether the current activity holds the PR for this section */
  isPR?: boolean | undefined;
  /** The engine calls the record recent, so its marker shines */
  isRecent?: boolean | undefined;
  /** Stable map identity for direction-aware overlays */
  overlayKey?: string | undefined;
  /** Tie-breaker for equal track order */
  sortOrder?: number | undefined;
  /** Optional encounter direction label for dual-direction sections */
  encounterDirection?: string | undefined;
}

// Re-export SectionCreationError for consumers
export type { SectionCreationError } from './SectionCreationOverlay';

/** Result of section creation */
export interface SectionCreationResult {
  /**
   * Position of the start in the placeable track: the coordinates with the
   * points the map cannot place removed. That track is the stored track, so
   * this is the index the engine slices.
   */
  startIndex: number;
  /** Position of the end in the placeable track, as `startIndex`. */
  endIndex: number;
}

interface ActivityMapViewProps {
  coordinates?: LatLng[] | undefined;
  activityType: ActivityType;
  /** Activity ID - used to resolve per-activity map style overrides */
  activityId?: string | undefined;
  /** Whether the engine holds the track, so the line is drawn from the engine's URL */
  hasStoredTrack?: boolean | undefined;
  /** Whether regional imagery is sharp over the activity, which the smart style draws satellite on */
  imagerySharp?: boolean | undefined;
  height?: number | undefined;
  /** Height covered at the map's bottom, such as the hero's name and stats, which a fit keeps the track above. */
  coveredBottom?: number | undefined;
  /** Width covered at the map's left, such as a regular-width side panel the track is fitted beside. */
  coveredLeft?: number | undefined;
  /** Width covered at the map's right, such as a side panel in a right-to-left layout. */
  coveredRight?: number | undefined;
  /** Corner radius of the rounded sheet top under `coveredBottom`, which the credit keeps clear of. */
  coveredBottomRadius?: number | undefined;
  showStyleToggle?: boolean | undefined;
  /** Show map attribution (default: true) */
  showAttribution?: boolean | undefined;
  initialStyle?: MapStyleChoice | undefined;
  /** Index into coordinates array to highlight (from elevation chart) */
  highlightIndex?: number | null | undefined;
  /** Enable fullscreen on tap */
  enableFullscreen?: boolean | undefined;
  /** Called when 3D mode is toggled - parent can disable scroll */
  on3DModeChange?: ((is3D: boolean) => void) | undefined;
  /** Called when map style changes - parent can update attribution */
  onStyleChange?: ((style: MapStyleChoice) => void) | undefined;
  /** Called when attribution text changes (due to style or viewport change) */
  onAttributionChange?: ((attribution: string) => void) | undefined;
  /** Enable section creation mode */
  creationMode?: boolean | undefined;
  /** Current section creation state (parent-controlled) */
  creationState?: CreationState | undefined;
  /** Error details for section creation */
  creationError?: SectionCreationError | null | undefined;
  /** Called when a section is created */
  onSectionCreated?: ((result: SectionCreationResult) => void) | undefined;
  /** Called when section creation is cancelled */
  onCreationCancelled?: (() => void) | undefined;
  /** Called to dismiss error and retry */
  onCreationErrorDismiss?: (() => void) | undefined;
  /** Route overlay coordinates to show (e.g., matched route trace) */
  routeOverlay?: LatLng[] | null | undefined;
  /** What `routeOverlay` is, which the key names: the matched route unless a row picked an interval. */
  routeOverlayKind?: 'route' | 'interval' | undefined;
  /** The route `routeOverlay` draws, which a tap on its line selects. */
  routeOverlayId?: string | null | undefined;
  /** Moves on each time a row asks the map to show its subject. */
  focusSeq?: number | undefined;
  /** The camera that fits the subject a row asked for clear of `cover`, flown to when `focusSeq` moves. */
  focusCameraFor?: ((cover: MapSideCover) => MapCameraSpec | null) | undefined;
  /** Section overlays for sections tab - all matched sections with activity portions */
  sectionOverlays?: SectionOverlay[] | null | undefined;
  /** Sections-tab card label per sectionId, so numbered markers match the cards */
  sectionRowLabels?: ReadonlyMap<string, string> | undefined;
  /** Active tab - controls section line color and legend visibility */
  activeTab?: string | undefined;
  /** Section ID to highlight (dims other sections when set) */
  highlightedSectionId?: string | null | undefined;
  /** Called when a section marker is tapped on the map */
  /** A tap on a section's marker or line, or on the matched route's line. */
  onMapTap?: ((target: MapTapTarget) => void) | undefined;
  /** Opens the library section or route a tap landed on, returning whether it named one. */
  onContextPress?: ((event: MapPressEvent) => boolean) | undefined;
  /** Called when user exits 3D mode with a custom camera position */
  onCameraCapture?: (camera: {
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  }) => void;
  /** Saved camera override for 3D mode - restores a previously captured angle */
  initial3DCamera?: {
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  } | null;
  /**
   * The camera 3D opens at when the athlete turns it on by hand over a flat verdict. It
   * never turns 3D on by itself: only `initial3DCamera` does.
   */
  manual3DCamera?: {
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  } | null;
  /** The initial 3D camera is the athlete's own, opened as it was kept and never refitted */
  initial3DCameraPinned?: boolean;
  /** Activity streams - required to compute per-point gradient coloring */
  streams?: ActivityStreams | null | undefined;
}

export const ActivityMapView = memo(function ActivityMapView({
  coordinates: providedCoordinates,
  activityType,
  activityId,
  hasStoredTrack,
  imagerySharp,
  height = 300,
  coveredBottom = 0,
  coveredLeft = 0,
  coveredRight = 0,
  coveredBottomRadius = 0,
  showStyleToggle = false,
  showAttribution = true,
  initialStyle,
  highlightIndex,
  enableFullscreen = false,
  on3DModeChange,
  onStyleChange,
  onAttributionChange,
  creationMode = false,
  creationState: externalCreationState,
  creationError,
  onSectionCreated,
  onCreationCancelled,
  onCreationErrorDismiss,
  routeOverlay,
  routeOverlayKind = 'route',
  routeOverlayId,
  focusSeq = 0,
  focusCameraFor,
  sectionOverlays,
  sectionRowLabels,
  activeTab,
  highlightedSectionId,
  onMapTap,
  onContextPress,
  onCameraCapture,
  initial3DCamera,
  manual3DCamera,
  initial3DCameraPinned,
  streams,
}: ActivityMapViewProps) {
  // The placeholder and every control drawn over the map follow the app theme, not the base.
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const { getStyleForActivity } = useMapPreferences();
  const preferredStyle = getStyleForActivity(activityType, activityId);
  const { t } = useTranslation();
  const [chosenStyle, setMapStyle] = useState<MapStyleChoice>(initialStyle ?? preferredStyle);
  // Track if user manually overrode the style
  const [userOverride, setUserOverride] = useState(false);
  const chooseStyle = useCallback((next: MapStyleType) => {
    setUserOverride(true);
    setMapStyle(next);
  }, []);
  const {
    drawn: mapStyle,
    select: selectMapStyle,
    satelliteAvailable,
  } = useMapStyleToggle(chosenStyle, chooseStyle, imagerySharp);
  const { isFullscreen, openFullscreen, closeFullscreen } = useMapFullscreen({ enableFullscreen });
  const {
    is3D: is3DMode,
    setIs3D: setIs3DMode,
    leaveForFailure,
    takeFailure,
    inherited: modeInherited,
  } = useSharedTerrain3D(!!initial3DCamera);
  // A screen covered by another keeps its WebViews but releases their maps,
  // which hold the GL context and every tile texture in it. Inside a detail host the screen is
  // the host's, so the map stays held under its own sheet.
  const sheetKey = useMapSheetHost()?.key;
  const screenFocused = useMapHeldFocus();

  // The last camera an athlete's gesture left in 3D. The page also posts one for its
  // own resize and fit, which is not an angle anyone chose.
  const gestureCameraRef = useRef<{
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
  } | null>(null);
  const markAthleteMovedRef = useRef<(isUserInteraction?: boolean) => void>(() => {});
  const prev3DModeRef = useRef(false);
  // A page with no elevation tiles is not the athlete choosing the flat map. The
  // caller persists what it is told, ahead of the per-sport and the global
  // preference and with nothing to clear it, so one failed load turned 3D off
  // for that activity for ever on a device where nobody touched the toggle.
  const modeFromFailureRef = useRef(false);
  // The athlete's own toggle or a failed page both settle the mode for this
  // visit, so a camera that arrives afterwards must not override either.
  const userChose3DRef = useRef(modeInherited);
  const hadInitialCameraRef = useRef(!!initial3DCamera);

  // Parse and validate coordinates early so they're available for callbacks
  const coordinates = useMemo(() => {
    if (providedCoordinates && providedCoordinates.length > 0) {
      return providedCoordinates;
    }
    return [];
  }, [providedCoordinates]);

  // Filter valid coordinates for bounds and route display
  const validCoordinates = useMemo(() => placeablePoints(coordinates), [coordinates]);

  // ----- Camera management (position, bounds, ready state, bearing, location) -----
  const {
    surfaceRef,
    mapReady,
    mapFailed,
    bounds,
    currentCenterRef,
    currentBoundsRef,
    currentZoomRef,
    bearingAnim,
    compassShown,
    userLocation,
    handleMapReady,
    handleMapFailed,
    resetSurface,
    handleRegionIsChanging,
    handleRegionDidChange: handleCameraRegionDidChange,
    settledCameraRef,
    resetOrientation,
  } = useMapCamera({ validCoordinates });

  // The line comes from the engine whenever it holds the track, so the page
  // fetches it rather than taking it as text on every mount.
  const trackUrl = useStoredTrackUrl(activityId, hasStoredTrack ?? false);

  // ----- Layer GeoJSON preparation -----
  const {
    routeGeoJSON,
    overlayGeoJSON,
    overlayHasData,
    sectionOverlaysGeoJSON,
    consolidatedPortionsGeoJSON,
    sectionMarkersGeoJSON,
    fullscreenPRMarkersGeoJSON,
    routeCoords,
    highlightPoint,
    highlightGeoJSON,
    gradientLineExpression,
  } = useMapLayers({
    validCoordinates,
    coordinates,
    routeOverlay,
    routeOverlayId,
    sectionOverlays,
    sectionRowLabels,
    highlightIndex,
    activeTab,
    streams,
    trackUrl,
    mapStyle,
  });

  // "Color by gradient" toggle - session-local, per-activity.
  // Off by default so the normal solid-color experience is unchanged.
  const [colorByGradient, setColorByGradient] = useState(false);
  const hasGradientData = gradientLineExpression != null;
  const gradientActive = colorByGradient && hasGradientData;

  const toggleColorByGradient = useCallback(() => {
    setColorByGradient((current) => !current);
  }, []);

  // Section creation hook
  const {
    creationState,
    startIndex,
    sectionDistance,
    sectionPointCount,
    sectionGeoJSON,
    sectionStartPoint,
    sectionEndPoint,
    handleCreationTap,
    handleCreationConfirm,
    handleCreationCancel,
    handleCreationReset,
  } = useSectionCreation({
    creationMode,
    externalCreationState,
    validCoordinates,
    onSectionCreated,
    onCreationCancelled,
  });

  // Update map style when preference changes (unless user manually toggled)
  useEffect(() => {
    if (!userOverride && !initialStyle && chosenStyle !== preferredStyle) {
      setMapStyle(preferredStyle);
    }
  }, [userOverride, initialStyle, chosenStyle, preferredStyle]);

  // Toggle 3D mode
  const toggle3D = useCallback(() => {
    userChose3DRef.current = true;
    setIs3DMode((current) => !current);
  }, [setIs3DMode]);

  // Streams stored after the screen opened turn the camera from null into one.
  // Switch on once, and leave the preference alone since the athlete did not ask.
  useEffect(() => {
    if (!initial3DCamera || hadInitialCameraRef.current) return;
    hadInitialCameraRef.current = true;
    if (userChose3DRef.current || modeFromFailureRef.current) return;
    modeFromFailureRef.current = true;
    setIs3DMode(true);
  }, [initial3DCamera, setIs3DMode]);

  // Notify parent when 3D mode changes (outside of render cycle)
  // Also fire onCameraCapture when exiting 3D mode with a saved camera
  // Skip initial mount - only user-initiated toggles should save overrides
  const modeInitRef = useRef(true);
  useEffect(() => {
    if (modeInitRef.current) {
      modeInitRef.current = false;
      prev3DModeRef.current = is3DMode;
      return;
    }
    // A new handler is not a new choice: only a change of mode is written.
    if (prev3DModeRef.current === is3DMode) return;
    // A failure in the fullscreen map marks the host, since that map has no ref of this view's.
    if (takeFailure()) modeFromFailureRef.current = true;
    const gestureCamera = gestureCameraRef.current;
    if (!is3DMode) gestureCameraRef.current = null;
    const captured =
      !is3DMode && !!gestureCamera && !modeFromFailureRef.current && !!onCameraCapture;
    if (captured) onCameraCapture(gestureCamera);
    prev3DModeRef.current = is3DMode;
    // The failure keeps the local state and leaves the preference alone, so
    // the next open tries again rather than mounting flat for ever.
    if (modeFromFailureRef.current) {
      modeFromFailureRef.current = false;
      return;
    }
    // The captured angle is a 3D render of the activity, so leaving the view
    // after moving the camera does not turn 3D off for it.
    if (captured) return;
    on3DModeChange?.(is3DMode);
  }, [is3DMode, on3DModeChange, onCameraCapture, takeFailure]);

  // Notify parent when map style changes (skip initial mount - only user-initiated changes)
  const styleInitRef = useRef(true);
  useEffect(() => {
    if (styleInitRef.current) {
      styleInitRef.current = false;
      return;
    }
    onStyleChange?.(chosenStyle);
  }, [chosenStyle, onStyleChange]);

  // Refs the attribution pipeline reads, so a camera event always sees the latest values.
  const attributionRef = useRef<AttributionOverlayRef>(null);
  const initialAttributionRef = useRef(MAP_ATTRIBUTIONS[mapStyle]);
  const mapStyleRef = useRef(mapStyle);
  const is3DModeRef = useRef(is3DMode);
  const onAttributionChangeRef = useRef(onAttributionChange);
  mapStyleRef.current = mapStyle;
  is3DModeRef.current = is3DMode;
  onAttributionChangeRef.current = onAttributionChange;

  // A page with no elevation tiles draws the flat map with 3D on top, so the map leaves 3D and
  // says why. The mode is not the athlete's choice and is not reported as one.
  const leave3DForMissingTerrain = useCallback(() => {
    // A report that lands after the athlete left 3D has no mode to leave, and the flag would
    // swallow their next toggle.
    if (!is3DModeRef.current) return;
    modeFromFailureRef.current = true;
    userChose3DRef.current = true;
    leaveForFailure();
  }, [leaveForFailure]);

  const { onTerrainUnavailable, terrainNotice } = useTerrainFallback(leave3DForMissingTerrain);

  // The card that was just tapped was drawn from a JPEG of this activity, in
  // this style and this camera, and it is already on disk. The surface behind
  // it takes 1.4 s on ground it has seen and up to 4.3 s on ground it has not
  // (test handset, debug Android build with production JavaScript), and it used to
  // spend all of that dark. The image
  // is the feed's aspect, so covering the hero may crop it, which is worth it
  // for the seconds it stands.
  const posterUri = useMemo(() => {
    if (!activityId) return null;
    // The card and this screen decide smart 3D from different inputs, so the
    // card may have written only the other render. Its picture of the same
    // ground still beats a dark surface.
    for (const mode of [is3DMode, !is3DMode]) {
      if (hasTerrainPreview(activityId, mapStyle, mode)) {
        return getTerrainPreviewUri(activityId, mapStyle, mode);
      }
    }
    return null;
  }, [activityId, mapStyle, is3DMode]);

  // Fullscreen draws its own map over this one, so the inline surface comes down rather than
  // being hidden. Where it was is captured on the way out, so the remount opens there instead of
  // fitting the track again. A slot's surface is shared with the subjects beneath this one, so it
  // stays under the fullscreen map, and popping back to a flat subject needs no load.
  const inSlot = useInMapSurfaceSlot();
  const show2DSurface = inSlot || !isFullscreen;
  const touchThrough = inSlot ? 'box-none' : 'auto';

  // The commit that mounts this view is the open's own frame, and creating a map page in it
  // took 38 to 53 ms of a frame already over a tap's budget (test handset, release build). So the page,
  // 2D or 3D, is created two frames on, transparent until ready and under the poster where
  // there is one. The detail's own views mount in the first of those frames (about 80 of them, with
  // the page's WebView in the same frame it ran 106 to 120 ms), so the page takes the frame after.
  // A slot whose surface is already up creates no page, so the view publishes at once.
  const slotLive = useMapSurfaceSlotLive();
  const [pageDue, setPageDue] = useState(slotLive);
  useEffect(() => {
    if (pageDue) return undefined;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setPageDue(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [pageDue]);

  const surfaceReady = mapReady || mapFailed;
  const [camera2DOnHide, setCamera2DOnHide] = useState<MapCameraSpec | null>(null);
  useEffect(() => {
    if (!show2DSurface) {
      setCamera2DOnHide(settledCameraRef.current);
      resetSurface();
    }
  }, [show2DSurface, settledCameraRef, resetSurface]);

  // One tap path for the flat map and 3D: the page resolves the hit and tells us
  // whether a section marker was under the finger before we treat the tap as a
  // section-creation point.
  const handleSurfacePress = useCallback(
    (event: MapPressEvent) => {
      const { coordinate, feature } = event;
      const target = mapTapTarget(
        event.features?.length ? event.features : feature ? [feature] : []
      );
      // A marker takes the tap in every mode; a line only when the tool is not placing points.
      const onMarker = typeof feature?.properties?.sectionId === 'string';
      if (target && (onMarker || !creationMode)) {
        onMapTap?.(target);
        return;
      }
      if (creationMode) {
        handleCreationTap(coordinate[0], coordinate[1]);
        return;
      }
      onContextPress?.(event);
    },
    [creationMode, handleCreationTap, onMapTap, onContextPress]
  );

  // Section creation start/end coordinates in [lng, lat] format
  const sectionCreationStartCoord: [number, number] | null = useMemo(
    () =>
      creationMode && sectionStartPoint
        ? [sectionStartPoint.longitude, sectionStartPoint.latitude]
        : null,
    [creationMode, sectionStartPoint]
  );
  const sectionCreationEndCoord: [number, number] | null = useMemo(
    () =>
      creationMode && sectionEndPoint
        ? [sectionEndPoint.longitude, sectionEndPoint.latitude]
        : null,
    [creationMode, sectionEndPoint]
  );

  const startPoint = validCoordinates[0];
  const endPoint = validCoordinates[validCoordinates.length - 1];

  const hasRoute = routeCoords.length > 0;
  // 3D is this map tilted over the elevation model: the same sources, layers and taps, with pitch
  // and rotate gestures while it is on. A page with no elevation tiles says so and the map lies
  // flat again. The page never turns the camera: it opens on the activity's stored angle, the one
  // its feed card was drawn at.
  const terrainOn = is3DMode && hasRoute;
  const openingCamera = initial3DCamera ?? manual3DCamera ?? null;
  const terrainPitch = openingCamera?.pitch ?? TERRAIN_3D_CONFIG.defaultPitch;
  const terrainPinned = !!initial3DCamera && initial3DCameraPinned === true;
  const terrain = useMemo((): MapTerrainSpec | null => {
    if (!terrainOn) return null;
    return buildActivityTerrain({
      subjectPoints: terrainPinned ? undefined : lngLatFromLatLng(validCoordinates),
      pitch: terrainPitch,
      pinned: terrainPinned,
    });
  }, [terrainOn, terrainPitch, terrainPinned, validCoordinates]);
  const is3DLoading = terrainOn && !surfaceReady;
  const detailLayers = useDetailLayers('activity', mapStyle, isDark, { terrain: terrainOn });
  // The fullscreen modal covers the hero, so its hidden column keeps its reserve and the hero text
  // does not reflow on the way back.
  const controlsShown = showStyleToggle && bounds != null && validCoordinates.length > 0;
  const controlCount = activityMapControlCount({
    shown: controlsShown,
    enableFullscreen,
    compassShown,
  });
  // The key sits opposite the control column, at the same height.
  const { top: keyTop } = useMapControlColumn(height, controlCount);
  // The fit reads the column with the compass slot always counted, so the compass coming or going
  // never moves the track's fit or the surface beneath it.
  const fitColumn = useMemo(
    () => activityFitColumn({ shown: controlsShown, enableFullscreen }, height, keyTop),
    [controlsShown, enableFullscreen, height, keyTop]
  );
  // The track is fitted to what the header, the column and the hero's overlay leave visible.
  const { width: mapWidth } = useWindowDimensions();
  const sideCover = useMemo(
    (): MapSideCover => ({
      top: keyTop,
      left: coveredLeft,
      right: coveredRight + fitColumn.footprint,
    }),
    [keyTop, coveredLeft, coveredRight, fitColumn.footprint]
  );
  // The route is fitted into whichever clear rectangle draws it larger: below the controls at full
  // width, or between the side controls up to the status bar.
  const statusBarTop = useSafeAreaInsets().top;
  const fitOptions = useMemo(() => {
    const headerButton = MAP_CONTROL_EDGE + MAP_CONTROL_SIZE;
    const sideWidth = Math.max(headerButton, fitColumn.footprint);
    return fitInsetOptions({
      width: mapWidth,
      height,
      statusBarTop,
      controlsBottom: fitColumn.bottom,
      sideLeft: sideWidth,
      sideRight: sideWidth,
      coveredBottom,
      coveredLeft: sideCover.left,
      coveredRight,
    });
  }, [mapWidth, height, statusBarTop, fitColumn, coveredBottom, coveredRight, sideCover.left]);
  const fitPadding = useMemo(
    () =>
      bounds
        ? chooseFitInset(fitOptions, { sw: bounds.sw, ne: bounds.ne }, { width: mapWidth, height })
        : fitOptions[0],
    [bounds, fitOptions, mapWidth, height]
  );

  // A sheet settle moves whichever surface is showing to the new frame.
  const { markMoved: markAthleteMoved } = useSettleCamera(fitPadding, surfaceRef, surfaceReady);
  useEffect(() => {
    markAthleteMovedRef.current = markAthleteMoved;
  }, [markAthleteMoved]);
  // The card's snapshot is drawn in the part the sheet leaves, where the surface will put the track.
  const posterFrame = useMemo(
    () =>
      visibleMapInset({
        width: mapWidth,
        height,
        coveredTop: sideCover.top,
        coveredBottom,
        coveredLeft: sideCover.left,
        coveredRight: sideCover.right,
        margin: 0,
      }),
    [mapWidth, height, coveredBottom, sideCover]
  );

  // The camera the page opens with, and the one a remount opens with after fullscreen: the
  // athlete's or the smart 3D camera in 3D, else where the surface was left, else the track fitted.
  const terrainCamera = useMemo((): MapCameraSpec | null => {
    if (!bounds || !openingCamera) return null;
    return terrainOpeningCamera(
      openingCamera,
      fitPadding,
      { bounds: { sw: bounds.sw, ne: bounds.ne }, width: mapWidth, height },
      terrainPinned
    );
  }, [bounds, openingCamera, terrainPinned, fitPadding, mapWidth, height]);
  const initialCamera = useMemo((): MapCameraSpec => {
    // With no track the view draws its placeholder and no surface.
    if (!bounds) return { center: [0, 0], zoom: 2 };
    if (camera2DOnHide) {
      return restoredCamera(camera2DOnHide, {
        bounds: { sw: bounds.sw, ne: bounds.ne },
        padding: fitPadding,
      });
    }
    if (terrainOn && terrainCamera) return terrainCamera;
    return paddedFit({ sw: bounds.sw, ne: bounds.ne }, fitPadding, AUTOMATIC_FIT_MAX_ZOOM);
  }, [bounds, camera2DOnHide, terrainOn, terrainCamera, fitPadding]);

  // Turning 3D on over a surface that is already up flies to the angle that was kept, as the
  // page opens at it when it is built in 3D.
  const terrainCameraRef = useRef(terrainCamera);
  terrainCameraRef.current = terrainCamera;
  const terrainWasOnRef = useRef(terrainOn);
  useEffect(() => {
    const entered = terrainOn && !terrainWasOnRef.current;
    terrainWasOnRef.current = terrainOn;
    if (entered && terrainCameraRef.current) {
      surfaceRef.current?.setCamera(terrainCameraRef.current, cameraMove.move);
    }
  }, [terrainOn, surfaceRef]);

  // A focus fit keeps the subject clear of the key and the column, as the track's own fit does.
  const focusCamera = useMemo(
    () => focusCameraFor?.(sideCover) ?? null,
    [focusCameraFor, sideCover]
  );
  // The camera of a row's request is flown to once per request. A card mounted afresh with a
  // request already made leaves the camera where it was.
  const focusCameraRef = useRef(focusCamera);
  focusCameraRef.current = focusCamera;
  const handledFocusSeqRef = useRef(focusSeq);
  useEffect(() => {
    if (focusSeq === handledFocusSeqRef.current) return;
    handledFocusSeqRef.current = focusSeq;
    if (focusCameraRef.current) {
      markAthleteMovedRef.current?.();
      surfaceRef.current?.setCamera(focusCameraRef.current, cameraMove.move);
    }
  }, [focusSeq, surfaceRef]);

  const endpointsGeoJSON = useMemo(() => {
    const start = lngLatFromLatLngPoint(startPoint);
    const end = lngLatFromLatLngPoint(endPoint);
    return featureCollection([
      start ? pointFeature(start, { position: 'start' }) : null,
      end ? pointFeature(end, { position: 'end' }) : null,
    ]);
  }, [startPoint, endPoint]);

  const sectionCreationMarkers = useMemo(
    () =>
      featureCollection([
        sectionCreationStartCoord
          ? pointFeature(sectionCreationStartCoord, { position: 'start' })
          : null,
        sectionCreationEndCoord ? pointFeature(sectionCreationEndCoord, { position: 'end' }) : null,
      ]),
    [sectionCreationStartCoord, sectionCreationEndCoord]
  );

  // Scrub highlight moves at chart frame rate, so it is throttled to one frame
  // before it reaches the surface.
  const throttledHighlight = useThrottledValue(highlightGeoJSON, HIGHLIGHT_THROTTLE_MS);

  const userLocationGeoJSON = useMemo(
    () => buildUserLocationCollection(userLocation),
    [userLocation]
  );

  const sourceInput = useMemo(
    (): ActivitySourceInput => ({
      routeGeoJSON,
      overlayGeoJSON,
      consolidatedPortionsGeoJSON,
      sectionMarkersGeoJSON,
      highlightGeoJSON: throttledHighlight,
      endpointsGeoJSON,
      sectionCreationLine: sectionGeoJSON,
      sectionCreationMarkers,
      userLocationGeoJSON,
    }),
    [
      routeGeoJSON,
      overlayGeoJSON,
      consolidatedPortionsGeoJSON,
      sectionMarkersGeoJSON,
      throttledHighlight,
      endpointsGeoJSON,
      sectionGeoJSON,
      sectionCreationMarkers,
      userLocationGeoJSON,
    ]
  );

  // Keyed on whether there is a highlight, not where it is, so a scrub leaves
  // the layer list alone.
  const hasHighlightPoint = !!highlightPoint;
  const hasSectionOverlays = !!sectionOverlaysGeoJSON;
  const hasRecord = !!sectionOverlaysGeoJSON?.some((overlay) => overlay.isPR);
  const basePalette = mapPalette(mapStyle);
  const keyRows = useMemo(
    () =>
      activityKeyRows({
        palette: basePalette,
        overlayHasData,
        overlayKind: routeOverlayKind,
        gradientActive,
        hasSectionOverlays,
        hasRecord,
        highlightedSectionId,
      }),
    [
      basePalette,
      overlayHasData,
      routeOverlayKind,
      gradientActive,
      hasSectionOverlays,
      hasRecord,
      highlightedSectionId,
    ]
  );
  const layerInput = useMemo(
    (): ActivityLayerInput => ({
      palette: basePalette,
      overlayHasData,
      gradientActive,
      gradientLineExpression,
      hasSectionOverlays,
      highlightedSectionId,
      hasHighlightPoint,
      creationMode,
      hasUserLocation: userLocation !== null,
      terrain: terrainOn,
    }),
    [
      basePalette,
      overlayHasData,
      gradientActive,
      gradientLineExpression,
      hasSectionOverlays,
      highlightedSectionId,
      hasHighlightPoint,
      creationMode,
      userLocation,
      terrainOn,
    ]
  );

  const specs = useMemo(
    () =>
      withContextLayers(
        activityMapSpecs({
          sources: sourceInput,
          layers: layerInput,
          coordinates: validCoordinates,
        }),
        detailLayers.context
      ),
    [sourceInput, layerInput, validCoordinates, detailLayers.context]
  );

  const fullscreenSources = useMemo(
    () =>
      buildFullscreenSectionSources(
        consolidatedPortionsGeoJSON,
        fullscreenPRMarkersGeoJSON,
        overlayGeoJSON
      ),
    [consolidatedPortionsGeoJSON, fullscreenPRMarkersGeoJSON, overlayGeoJSON]
  );
  const fullscreenLayers = useCallback(
    (fullscreenPalette: MapPalette, terrain: boolean) =>
      buildFullscreenSectionLayers(!!sectionOverlaysGeoJSON, fullscreenPalette, terrain),
    [sectionOverlaysGeoJSON]
  );
  const fullscreenMatchedRouteLayers = useCallback(
    (fullscreenPalette: MapPalette, terrain: boolean) =>
      buildFullscreenMatchedRouteLayers(overlayHasData, fullscreenPalette, terrain),
    [overlayHasData]
  );

  const handleFullscreenPress = useCallback(
    ({ feature }: MapPressEvent) => {
      const target = mapTapTarget(feature ? [feature] : []);
      if (target) onMapTap?.(target);
    },
    [onMapTap]
  );

  // ----- Attribution management -----
  const attributionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Compute attribution from current viewport - uses refs for latest values
  const computeAttributionFromRefs = useCallback(
    () =>
      computeAttribution({
        style: mapStyleRef.current,
        is3D: is3DModeRef.current,
        center: currentCenterRef.current,
        zoom: currentZoomRef.current,
        bounds: currentBoundsRef.current,
      }),
    [currentCenterRef, currentZoomRef, currentBoundsRef]
  );

  // The camera an athlete's gesture leaves in 3D, which is what leaving 3D keeps. The surface
  // moves the camera itself too, for the tilt and a turn off a ridge, and those are not a gesture.
  const rememberGestureCamera = useCallback((state: MapCameraState, isUserInteraction: boolean) => {
    if (!isUserInteraction || !is3DModeRef.current) return;
    gestureCameraRef.current = {
      center: state.center,
      zoom: state.zoom,
      bearing: state.bearing,
      pitch: state.pitch,
    };
  }, []);

  const handleRegionChanging = useCallback(
    (state: MapCameraState, isUserInteraction: boolean) => {
      markAthleteMoved(isUserInteraction);
      rememberGestureCamera(state, isUserInteraction);
      handleRegionIsChanging(state);
    },
    [markAthleteMoved, rememberGestureCamera, handleRegionIsChanging]
  );

  // Compose camera region-did-change with attribution debounce
  const handleRegionDidChange = useCallback(
    (state: MapCameraState, isUserInteraction: boolean) => {
      handleCameraRegionDidChange(state);
      rememberGestureCamera(state, isUserInteraction);

      // Debounce attribution update so it does not fight with map gestures
      if (attributionTimeoutRef.current) {
        clearTimeout(attributionTimeoutRef.current);
      }
      attributionTimeoutRef.current = setTimeout(() => {
        const newAttribution = computeAttributionFromRefs();
        // Update via ref to avoid parent re-render
        attributionRef.current?.setAttribution(newAttribution);
        onAttributionChangeRef.current?.(newAttribution);
      }, REGION_SETTLE_DEBOUNCE_MS);
    },
    [handleCameraRegionDidChange, rememberGestureCamera, computeAttributionFromRefs]
  );

  // Update attribution when mapStyle or is3DMode changes (immediate, not debounced)
  // Cancel any pending debounced update to avoid flicker
  useEffect(() => {
    if (attributionTimeoutRef.current) {
      clearTimeout(attributionTimeoutRef.current);
      attributionTimeoutRef.current = null;
    }
    const newAttribution = computeAttributionFromRefs();
    // Update via ref to avoid parent re-render
    attributionRef.current?.setAttribution(newAttribution);
    onAttributionChange?.(newAttribution);
  }, [mapStyle, is3DMode, computeAttributionFromRefs, onAttributionChange]);

  // Cleanup timeout on unmount
  useEffect(() => {
    return () => {
      if (attributionTimeoutRef.current) {
        clearTimeout(attributionTimeoutRef.current);
      }
    };
  }, []);

  if (!bounds || validCoordinates.length === 0) {
    return (
      <View style={[styles.placeholder, { height, backgroundColor: palette.surfacePage }]}>
        <Icon name="map-marker-off" size={iconSize.xxl} color={palette.textSecondary} />
      </View>
    );
  }

  return (
    <View style={[styles.outerContainer, { height }]} pointerEvents={touchThrough}>
      <View style={styles.container} pointerEvents={touchThrough}>
        {/* The snapshot the feed drew, under everything, until a surface is up. */}
        {posterUri && !surfaceReady ? (
          <Image
            accessibilityIgnoresInvertColors
            testID={ACTIVITY_MAP_POSTER_TEST_ID}
            source={{ uri: posterUri }}
            fadeDuration={0}
            style={[styles.mapLayer, posterFrame]}
            resizeMode="cover"
          />
        ) : null}

        {/* The snapshot reads as a live map that ignores touch, so say the map is coming. It is
            centred in the part the sheet leaves and goes with the snapshot. */}
        {posterUri && is3DLoading ? (
          <View
            style={[styles.mapLayer, posterFrame, styles.loadingCue]}
            pointerEvents="none"
            testID={ACTIVITY_MAP_LOADING_CUE_TEST_ID}
          >
            <Spinner size="large" color={basePalette.route} label={t('maps.threeDLoading')} />
          </View>
        ) : null}

        {/* The map surface, flat or tilted over terrain. Unmounted, not hidden, whenever the
            fullscreen map is the one being looked at: a hidden WebView keeps its GL context and
            its tile textures, which is the whole cost of having it. */}
        {show2DSurface && pageDue ? (
          <View style={styles.mapLayer} pointerEvents={touchThrough}>
            <View
              style={[styles.map, { opacity: mapReady || mapFailed ? 1 : 0 }]}
              pointerEvents={touchThrough}
              testID={ACTIVITY_MAP_2D_LAYER_TEST_ID}
            >
              <SlottedMapSurface
                ref={surfaceRef}
                mapStyle={mapStyle}
                initialCamera={initialCamera}
                sources={specs.sources}
                layers={specs.layers}
                images={specs.images}
                interactiveLayers={specs.interactiveLayers}
                terrain={terrain}
                released={!screenFocused}
                onMapReady={handleMapReady}
                onMapFailed={handleMapFailed}
                onPress={handleSurfacePress}
                onRegionIsChanging={handleRegionChanging}
                onRegionDidChange={handleRegionDidChange}
                onTerrainUnavailable={onTerrainUnavailable}
              />
            </View>
          </View>
        ) : null}

        {terrainNotice}

        {/* Attribution - uses ref-based updates to avoid map re-renders */}
        {showAttribution || isFullscreen ? (
          <AttributionOverlay
            sheetKey={sheetKey}
            ref={attributionRef}
            initialAttribution={initialAttributionRef.current}
            bottomInset={coveredBottom}
            edgeRadius={coveredBottomRadius}
          />
        ) : null}
      </View>

      {!isFullscreen ? (
        <ActivityMapKey rows={keyRows} palette={basePalette} isDark={isDark} top={keyTop} />
      ) : null}

      {/* Control buttons - rendered OUTSIDE map container for reliable touch handling */}
      {showStyleToggle && !isFullscreen ? (
        <ActivityMapControls
          styleChoice={{ drawn: mapStyle, satelliteAvailable, onChoose: selectMapStyle }}
          isDark={isDark}
          basePalette={basePalette}
          hasGradientData={hasGradientData}
          contextRows={detailLayers.rows}
          gradientActive={gradientActive}
          onToggleGradient={toggleColorByGradient}
          is3DMode={is3DMode}
          is3DLoading={is3DLoading}
          hasRoute={hasRoute}
          onToggle3D={toggle3D}
          bearingAnim={bearingAnim}
          onResetOrientation={resetOrientation}
          compassShown={compassShown}
          enableFullscreen={enableFullscreen}
          onOpenFullscreen={openFullscreen}
          mapHeight={height}
        />
      ) : null}

      {/* Fullscreen modal using BaseMapView */}
      <FullscreenSurface visible={isFullscreen} onRequestClose={closeFullscreen}>
        <StatusBar barStyle={`${statusBarStyleForMap(mapStyle)}-content`} />
        <BaseMapView
          routeCoordinates={routeCoords}
          bounds={bounds}
          initialStyle={chosenStyle}
          onClose={closeFullscreen}
          overlaySources={fullscreenSources}
          overlayLayers={fullscreenLayers}
          underRouteLayers={fullscreenMatchedRouteLayers}
          overlayImages={FULLSCREEN_MAP_IMAGES}
          interactiveLayers={FULLSCREEN_INTERACTIVE_LAYER_IDS}
          onPress={handleFullscreenPress}
        />
      </FullscreenSurface>

      {/* Section creation overlay */}
      {creationMode ? (
        <SectionCreationOverlay
          state={externalCreationState ?? creationState}
          startIndex={startIndex}
          sectionDistance={sectionDistance}
          sectionPointCount={sectionPointCount}
          error={creationError}
          onConfirm={handleCreationConfirm}
          onCancel={handleCreationCancel}
          onReset={handleCreationReset}
          onDismissError={onCreationErrorDismiss}
        />
      ) : null}
    </View>
  );
});
