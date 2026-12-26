import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useChooserTap, useSectionChooserEmphasis } from '../lib/chooserEmphasis';
import { View, StyleSheet, Animated } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useMapPreferences } from '@/features/settings/light';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { darkColors, mapPalette } from '@/theme';
import { getActivityCategory, sportMarkColour, type SportFamily } from '../lib/activityCategories';
import { MAP_CONTROL_EDGE, MAP_CONTROL_SIZE } from './MapControlButton';
import {
  TERRAIN_3D_CONFIG,
  type MapStyleChoice,
  type MapStyleType,
  statusBarStyleForMap,
} from './mapStyles';
import { MapSurface, type MapCameraState, type MapSurfaceRef } from './MapSurface';
import { useOpenImagerySharp } from '@/features/maps/hooks/useOpenImagerySharp';
import { useMapStyleToggle } from '@/features/maps/hooks/useDrawnMapStyle';
import { computeAttribution } from '@/features/maps/lib/computeAttribution';
import { heatmapKeyColours } from '@/features/maps/lib/heatmapPaint';
import { readMapActivity } from '@/features/maps/lib/mapActivityRead';
import type { ActivityBoundsItem } from '@/types';
import { useSectionDetail } from '@/shared/native/useSectionDetail';
import { useTheme } from '@/shared/app';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { useScreenPathname } from '@/shared/app/screenUnderSheet';
import type { MapSection } from '@/features/maps/hooks/useEngineMapActivities';
import {
  useSectionAutoToggle,
  useTerrainFallback,
  useVisibilityToggles,
} from '@/features/maps/hooks';
import {
  routeLinesSourceData,
  type RouteLineLayerInput,
} from '@/features/maps/lib/routeLineCollection';
import { buildSpiderGeoJSON } from '@/features/maps/lib/buildSpiderGeoJSON';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import { isHeatmapEnabled } from '@/features/maps/stores/HeatmapPreferenceStore';
import {
  clearHeatmapView,
  reportHeatmapView,
  useHeatmapGeneration,
} from '@/features/maps/lib/heatmapGeneration';
import {
  ActivityPopup,
  SectionPopup,
  RoutePopup,
  type MapRouteSummary,
  type MapRoutePreview,
  type MapSectionPreview,
  type MapActivityPreview,
  MapControlStack,
  type MapJobsMark,
  ClusterCountOverlay,
  type ClusterCountOverlayRef,
  useMapHandlers,
  useRegionalMapCamera,
  useMapGeoJSON,
  type SpiderState,
} from './regional';
import {
  activityMarksData,
  buildRegionalLayers,
  buildRegionalSources,
  REGIONAL_INTERACTIVE_LAYERS,
  selectedRouteColor,
} from '../lib/regionalMapLayerSpecs';
import type { OpeningFrame } from '../lib/openingFrame';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import {
  EMPTY_FEATURE_COLLECTION,
  boundsOfLngLat,
  lngLatFromShort,
  type LngLatBounds,
} from '../lib/coordinates';
import { mapTopControlsBottom, popupBottom, popupMaxHeight } from '../lib/filterSheet';
import { mapTabFitInset } from '../lib/cameraPadding';
import { useInitialRegionalCamera } from '../hooks/useInitialRegionalCamera';
import { useStoredTrackUrl } from '../hooks/useStoredTrackUrl';
import { useSectionChooser } from '../hooks/useSectionChooser';
import { useUnderPoint } from '../hooks/useUnderPoint';
import { navigateTo } from '@/shared/app/navigation';
import { useSetOwnParams } from '@/shared/app/useSetOwnParams';

/**
 * Global map of every activity, clustered.
 *
 * Two things keep pan, zoom and filtering smooth with thousands of points:
 *
 * 1. The marks are the engine's, fetched by the page at the URL the map read
 *    names, so no filter change builds or serialises a point here.
 *
 * 2. Colour, age and selection are paint expressions over each mark's family,
 *    date and id, so a selection or a theme change re-uploads nothing.
 */
/** The control column's width from the map's right edge, which a fit keeps clear of. */
const MAP_TAB_CONTROL_FOOTPRINT = MAP_CONTROL_EDGE + MAP_CONTROL_SIZE;
const NO_SECTIONS: MapSection[] = [];

export interface RegionalMapViewProps {
  /** Reads the section page's head for the section whose sheet is open, null while none is */
  useSectionPreview?: (sectionId: string | null) => MapSectionPreview;
  /** Reads the activity page's head for the activity whose sheet is open, null while none is */
  useActivityPreview?: (activityId: string | null) => MapActivityPreview;
  /** Reads the route page's head for the route whose sheet is open, null while none is */
  useRoutePreview?: (routeId: string | null) => MapRoutePreview;
  /** Reads the jobs mark the control column draws first, null for none */
  useJobsMark?: () => MapJobsMark | null;
  /** How many activities the filters keep, which the engine's marks draw */
  activityCount: number;
  /** The box around every kept activity, for fit all; null while there is none */
  keptBounds: ActivityBoundsItem['bounds'] | null;
  /** The engine's key for the activities' marks, which the page fetches by URL */
  marksKey?: string | undefined;
  /** Where the engine opens the map over the activities, null while there are none */
  openingFrame?: OpeningFrame | null;
  /** The engine's name for the filter the heatmap is drawn under; none draws the whole library */
  heatmapToken?: string | undefined;
  /** Routes the map can draw, which decides whether the routes button shows */
  routeCount?: number;
  /** The pre-built route lines, present while the routes layer is on and current */
  routeLines?: RouteLineLayerInput | undefined;
  sectionCount?: number;
  /** Route matching is on; off, zooming never turns the sections layer on. */
  sectionsEnabled?: boolean;
  sections?: MapSection[];
  /** The overlay's lines, the same object while the engine's stamp is unchanged */
  sectionsGeoJSON?: GeoJSON.FeatureCollection;
  /** Called when the credit changes. */
  onAttributionChange?: (attribution: string) => void;
  /** Activity to open the popup for, once the engine has it. */
  selectActivityId?: string | undefined;
  /** Activity to open the popup for and fit the camera to, once the engine has it. */
  focusActivityId?: string | undefined;
  /** Section to open the popup for. */
  selectSectionId?: string | undefined;
  /** Sport categories among the activities drawn, which the layers menu keys by colour. */
  keyCategories?: readonly SportFamily[] | undefined;
  /** Height the host draws over the foot of the map, as measured, which the popups clear. */
  bottomClearance?: number;
  /** What the map shows, for a screen reader. */
  mapLabel?: string | undefined;
}

const NO_ROUTE_PREVIEW: MapRoutePreview = { elevationGainMeters: 0, best: null, latest: null };
const NO_SECTION_PREVIEW: MapSectionPreview = { best: null, latest: null };
const withoutSectionPreview = (): MapSectionPreview => NO_SECTION_PREVIEW;
const NO_ACTIVITY_PREVIEW: MapActivityPreview = { records: [] };
const withoutActivityPreview = (): MapActivityPreview => NO_ACTIVITY_PREVIEW;
const withoutRoutePreview = (): MapRoutePreview => NO_ROUTE_PREVIEW;
const withoutJobsMark = (): MapJobsMark | null => null;

export function RegionalMapView({
  useRoutePreview = withoutRoutePreview,
  useSectionPreview = withoutSectionPreview,
  useActivityPreview = withoutActivityPreview,
  useJobsMark = withoutJobsMark,
  activityCount,
  keptBounds,
  marksKey,
  openingFrame = null,
  routeCount = 0,
  routeLines,
  sectionCount = 0,
  sectionsEnabled = true,
  sections = NO_SECTIONS,
  sectionsGeoJSON = EMPTY_FEATURE_COLLECTION,
  onAttributionChange,
  selectActivityId,
  focusActivityId,
  selectSectionId,
  keyCategories,
  bottomClearance = 0,
  mapLabel,
  heatmapToken,
}: RegionalMapViewProps) {
  const { t } = useTranslation();
  const { getGlobalMapStyle, setGlobalMapStyle } = useMapPreferences();
  const insets = useSafeAreaInsets();
  // The preferences are the one owner of the chosen style. The map reads them on every render
  // and writes only them, so a change made in Settings reaches a tab that is already open.
  const chosenStyle: MapStyleChoice = getGlobalMapStyle();
  const chooseStyle = useCallback(
    (next: MapStyleType) => {
      setGlobalMapStyle(next);
    },
    [setGlobalMapStyle]
  );
  // The one thing the map has selected, and so the one popup it shows.
  const { selection, selected, selectedSectionId, selectedRouteId, select, dropSelection } =
    useMapSelection();
  const {
    showActivities,
    showHeatmap,
    showSections,
    showRoutes,
    is3DMode,
    setShowActivities,
    setShowSections,
    setShowRoutes,
    setIs3DMode,
    toggleHeatmap,
    toggle3D,
  } = useVisibilityToggles();
  // 3D is available when we have any activities (terrain can be shown without a specific route)
  const can3D = activityCount > 0;
  const show3D = is3DMode && can3D;
  const popupFloor = popupBottom(bottomClearance, insets.bottom);
  const [mapSize, setMapSize] = useState({ width: 0, height: 0 });
  const handleMapLayout = useCallback((width: number, height: number) => {
    setMapSize((prev) =>
      prev.width === width && prev.height === height ? prev : { width, height }
    );
  }, []);
  // The popup's tallest height. Its own height is known only once it lays out, so a fit
  // reserves the room it may take.
  const popupHeight = popupMaxHeight(mapSize.height, popupFloor, insets.top);
  // A camera fit clears the sheet, and the popup when its fit opens one. Each is unset until the
  // map is measured. A fit that opens no popup leaves the popup's room unreserved.
  const fitInset = useCallback(
    (popup: number) =>
      mapSize.width > 0 && mapSize.height > 0
        ? mapTabFitInset({
            width: mapSize.width,
            height: mapSize.height,
            sheetHeight: bottomClearance,
            popupHeight: popup,
            insetTop: insets.top,
            insetBottom: insets.bottom,
            coveredRight: MAP_TAB_CONTROL_FOOTPRINT,
          })
        : null,
    [mapSize, bottomClearance, insets.top, insets.bottom]
  );
  const fitPadding = useMemo(() => fitInset(popupHeight ?? 0), [fitInset, popupHeight]);
  const overviewPadding = useMemo(() => fitInset(0), [fitInset]);
  // The map fills its tab, so the notice joins the screen's bottom pills above the sheet.
  const { onTerrainUnavailable, terrainNotice } = useTerrainFallback(
    () => setIs3DMode(false),
    'pillStack'
  );
  // The overlay carries six fields per section. The popup wants the whole
  // record, so it is read for the one section that was tapped.
  const { section: selectedSection } = useSectionDetail(selectedSectionId);
  const selectChosenSection = useCallback(
    (sectionId: string) => select({ kind: 'section', sectionId }),
    [select]
  );
  const chooseSection = useSectionChooser(sections, selectChosenSection);
  const { lookUp: lookUpUnderPoint, traceUrl: underPointUrl } = useUnderPoint();
  const heatmapEnabled = isHeatmapEnabled();
  const [spider, setSpider] = useState<SpiderState | null>(null);
  // The popup reads the route from the map read's own lines, so a rename or a
  // new member shows on the next read.
  const selectedRoute = useMemo<MapRouteSummary | null>(() => {
    if (!selectedRouteId) return null;
    return routeLines?.routes.find((route) => route.routeId === selectedRouteId) ?? null;
  }, [routeLines, selectedRouteId]);
  const routePreview = useRoutePreview(selectedRoute?.routeId ?? null);
  const sectionPreview = useSectionPreview(selectedSection?.id ?? null);
  const jobsMark = useJobsMark();
  const activityPreview = useActivityPreview(selected?.activity.id ?? null);
  const surfaceRef = useRef<MapSurfaceRef>(null);

  // The map tab's focus drives the surface: leaving the tab unmounts the map surface,
  // the status bar and the cluster overlay, and the blur effects below clear the heatmap view.
  // A tab that is merely frozen keeps its GL context and its tile textures, which is 122 MB
  // nobody can see. A sheet presented over the tab leaves the map on display, so it is not leaving.
  const pathname = useScreenPathname();
  const isMapFocused = pathname === '/map' || pathname.endsWith('/map');

  const [cameraOnBlur, setCameraOnBlur] = useState<{
    center: [number, number];
    zoom: number;
  } | null>(null);
  // Within a session `cameraOnBlur` carries the position across a tab switch.
  // Across a launch nothing did, so every cold start opened on the world view
  // over a camera that had been saved on every settle since.
  const { camera: initialCamera, restored: cameraRestored } =
    useInitialRegionalCamera(cameraOnBlur);

  // Camera and bounds, from the frame the engine found over the kept activities
  const { mapCenter, currentZoomRef, currentCenterRef, markUserInteracted } = useRegionalMapCamera({
    openingFrame,
    surfaceRef,
    cameraRestored,
    initialCamera,
    overviewPadding,
  });

  // Imagery is judged once, at the ground the map opens on, and not again on pan.
  const imagerySharp = useOpenImagerySharp(mapCenter ?? null);
  const {
    drawn: mapStyle,
    select: selectStyle,
    satelliteAvailable,
  } = useMapStyleToggle(chosenStyle, chooseStyle, imagerySharp);

  const clusterOverlayRef = useRef<ClusterCountOverlayRef>(null);
  const bearingAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    return () => {
      bearingAnim.stopAnimation();
    };
  }, [bearingAnim]);

  // ===========================================
  // GESTURE TRACKING - For compass updates
  // ===========================================
  const currentZoomLevel = useRef(10); // Track current zoom for compass updates

  // Every control over the map follows the app theme; the layers read the base themselves.
  const { isDark } = useTheme();
  // The heat steps as the layer draws them on this base.
  const heatKeyColours = heatmapKeyColours(mapStyle);

  // The camera the satellite credit is read at. It is the view the map last settled at on whatever
  // base it drew, and the view it opened on until then, so a switch to satellite names the ground
  // under the athlete rather than the cluster the map opened on.
  const [cameraForAttribution, setCameraForAttribution] = useState<{
    center: [number, number];
    zoom: number;
    bounds?: LngLatBounds;
  } | null>(() =>
    cameraRestored ? { center: initialCamera.center, zoom: initialCamera.zoom } : null
  );

  // Until a camera is known, satellite attribution starts from mapCenter when activities load
  useEffect(() => {
    if (mapCenter && !cameraForAttribution) {
      setCameraForAttribution({
        center: mapCenter,
        zoom: currentZoomRef.current,
      });
    }
  }, [mapCenter, cameraForAttribution, currentZoomRef]);

  // Where the surface was when the tab lost focus, so the rebuild on the way
  // back opens there. Null until the camera has actually settled once, which
  // leaves the first mount to the fit.
  const settledCameraRef = useRef<{
    center: [number, number];
    zoom: number;
  } | null>(null);
  const handleCameraSettled = useCallback(
    (center: [number, number], zoom: number, bounds?: LngLatBounds) => {
      settledCameraRef.current = { center, zoom };
      // The tile pass writes every zoom in full before the next, so without a
      // camera the ground under this view is drawn last on a fresh install.
      // `center` is [longitude, latitude], MapLibre's order.
      reportHeatmapView(center, zoom);
      // Recorded on every base, not only satellite: the credit for a switch to satellite is read
      // at the last settle, and no pan follows a style change to correct it.
      setCameraForAttribution({
        center,
        zoom,
        ...(bounds ? { bounds } : {}),
      });
    },
    []
  );

  // A restored camera gets no fit and no region event, so the view it opens on is
  // reported here once, as a settle would report it. The tile pass and the attribution
  // then learn the opening view too. The cluster counts are asked for now, since the page
  // answers nothing until it is ready and no region event follows a restore.
  const handleMapReady = useCallback(() => {
    markUserInteracted();
    if (cameraRestored) handleCameraSettled(initialCamera.center, initialCamera.zoom);
    clusterOverlayRef.current?.refresh();
  }, [markUserInteracted, cameraRestored, initialCamera, handleCameraSettled]);

  // Dynamic attribution based on visible satellite sources at current location.
  // Shared with ActivityMapView via `computeAttribution` so both maps stay in sync
  // when tile sources or satellite attribution rules change.
  const attributionText = useMemo(
    () =>
      computeAttribution({
        style: mapStyle,
        is3D: show3D,
        center: cameraForAttribution?.center ?? null,
        zoom: cameraForAttribution?.zoom ?? 0,
        bounds: cameraForAttribution?.bounds ?? null,
      }),
    [mapStyle, cameraForAttribution, show3D]
  );

  useEffect(() => {
    onAttributionChange?.(attributionText);
  }, [attributionText, onAttributionChange]);

  // The route lines are the engine's URL for the layer's generation, so a filter change
  // that re-reads the map hands MapLibre the same string and nothing to fetch.
  const routeLinesGeneration = showRoutes ? routeLines?.generation : undefined;
  const routesGeoJSON = useMemo(
    () =>
      routeLinesSourceData(
        routeLinesGeneration === undefined ? undefined : { generation: routeLinesGeneration }
      ),
    [routeLinesGeneration]
  );

  // Event handlers
  const {
    handleMarkerTap,
    handleClosePopup,
    handleViewDetails,
    handleZoomToActivity,
    handleFocusActivity,
    handleSurfacePress,
    handleRegionIsChanging,
    handleRegionDidChange: baseHandleRegionDidChange,
    handleGetLocation,
    userLocation,
    locationLoading,
    toggleActivities,
    toggleSections: baseToggleSections,
    toggleRoutes,
    resetOrientation,
    handleFitAll,
    compassShown,
  } = useMapHandlers({
    keptBounds,
    selected,
    select,
    dropSelection,
    chooseSection,
    showActivities,
    setShowActivities,
    showSections,
    setShowSections,
    showRoutes,
    setShowRoutes,
    currentZoomRef,
    currentCenterRef,
    onCameraSettled: handleCameraSettled,
    surfaceRef,
    bearingAnim,
    currentZoomLevel,
    markUserInteracted,
    setSpider,
    heatmapShown: heatmapEnabled && showHeatmap,
    lookUpUnderPoint,
    fitPadding,
    overviewPadding,
  });

  // The selected activity's line, fetched by the page from the engine. Every
  // activity this map lists is a catalogue row, so the engine holds its track.
  const selectedTrackUrl = useStoredTrackUrl(selected?.activity.id, !!selected);

  // The page fetches the marks itself, so a read that keeps what the last one kept hands it
  // the same URL and nothing is sent.
  const markersGeoJSON = useMemo(() => activityMarksData(marksKey), [marksKey]);
  // The marks fade by their age against one clock read per mount, so a layer rebuild does not
  // move every opacity stop by the seconds since the last.
  const [nowWallSeconds] = useState(() => localWallClockToEpochSeconds(new Date(Date.now())));
  const { userLocationGeoJSON, routeGeoJSON, routeHasData } = useMapGeoJSON({
    userLocation,
    selected,
    selectedTrackUrl,
  });

  // The markers are drawn into the canvas, so a link names the activity whose
  // popup opens. Each id opens once, so closing the popup leaves it closed.
  const openedActivityRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectActivityId || openedActivityRef.current === selectActivityId) return;
    // The kept count changes when the library arrives, which reads the id again.
    const target = activityCount > 0 ? readMapActivity(selectActivityId) : undefined;
    if (!target) return;
    openedActivityRef.current = selectActivityId;
    handleMarkerTap(target);
  }, [selectActivityId, activityCount, handleMarkerTap]);

  // A search result brings the camera to the ride as well. Each choice fits
  // once, and unsetting the id lets the same ride be chosen and fitted again.
  const focusedActivityRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focusActivityId) {
      focusedActivityRef.current = null;
      return;
    }
    if (focusedActivityRef.current === focusActivityId) return;
    const target = activityCount > 0 ? readMapActivity(focusActivityId) : undefined;
    if (!target) return;
    // Until the map is measured and the surface is up the fit cannot run. The id stays
    // unfitted, and the effect runs again when the handler gains what it was missing.
    if (handleFocusActivity(target)) focusedActivityRef.current = focusActivityId;
  }, [focusActivityId, activityCount, handleFocusActivity]);

  // Auto-show sections when zoomed in to neighborhood level, auto-hide when zoomed out.
  // Manual toggles (via the control button) take precedence and disable auto-behaviour.
  const { handleRegionDidChange: autoToggleHandleRegionDidChange, toggleSections } =
    useSectionAutoToggle({
      showSections,
      setShowSections,
      baseHandleRegionDidChange,
      baseToggleSections,
      holdSections: !!selectSectionId,
      enabled: sectionsEnabled,
    });

  // A link to a section opens its popup, with the overlay on so the popup is not
  // cleared as hidden. The link stays set while its popup shows, and the ref resets
  // once the link is cleared, so the same link taken again opens the popup again.
  const openedSectionRef = useRef<string | null>(null);
  const setOwnParams = useSetOwnParams();
  useEffect(() => {
    if (!selectSectionId) {
      openedSectionRef.current = null;
      return;
    }
    if (openedSectionRef.current === selectSectionId) return;
    openedSectionRef.current = selectSectionId;
    setShowSections(true);
    select({ kind: 'section', sectionId: selectSectionId });
  }, [selectSectionId, select, setShowSections]);

  // The link is spent once the popup it opened has left, closed, replaced or hidden.
  // Clearing it is what lets the next Show on map name the same section.
  useEffect(() => {
    const linked = openedSectionRef.current;
    if (!linked || selectedSectionId === linked) return;
    setOwnParams({ section: undefined });
  }, [selectedSectionId, setOwnParams]);

  // A link to a section brings the camera to it once, when the record loads.
  const flownToSectionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectSectionId) {
      flownToSectionRef.current = null;
      return;
    }
    if (flownToSectionRef.current === selectSectionId) return;
    if (selectedSection?.id !== selectSectionId) return;
    if (!fitPadding) return;
    const bounds = boundsOfLngLat(lngLatFromShort(selectedSection.polyline), 0.1);
    if (!bounds) return;
    flownToSectionRef.current = selectSectionId;
    surfaceRef.current?.fitBounds(bounds, fitPadding);
  }, [selectSectionId, selectedSection, fitPadding]);

  // Wrap the region-change handler to also refresh the cluster-count overlay.
  // The map draws cluster counts as glyphs inside the WebView canvas, which no
  // accessibility tool can see. The overlay asks the page which clusters are
  // drawn and where, then places matching nodes over them.
  const handleRegionDidChange = useCallback(
    (state: MapCameraState) => {
      autoToggleHandleRegionDidChange(state);
      clusterOverlayRef.current?.refresh();
    },
    [autoToggleHandleRegionDidChange]
  );

  // Clear selections when their corresponding group visibility is turned off.
  // Spider expansion (cluster fan-out) is part of the activities layer - when
  // activities are hidden, the spider markers/legs must clear too, otherwise
  // they linger and look like rogue activity markers.
  // Clearing them while rendering rather than in an effect means the hidden
  // layer never commits a frame still carrying its selection.
  if (!showActivities) {
    if (selection?.kind === 'activity') dropSelection('activity');
    if (spider) setSpider(null);
  }
  if (!showSections && selection?.kind === 'section') dropSelection('section');
  // A route the read no longer draws, hidden or regrouped away, has no popup.
  if (selection?.kind === 'route' && (!showRoutes || (routeLines && !selectedRoute))) {
    dropSelection('route');
  }

  // Back closes the one popup on screen, before it switches tab.
  const popupOpen = !!selected || !!selectedSection || !!selectedRoute;
  useBackDismiss(popupOpen, () => select({ kind: 'empty' }));

  // Selected activity ID for MapLibre expressions (cheap to pass, doesn't trigger GeoJSON rebuild)
  const selectedActivityId = selected?.activity.id ?? null;

  // Spider GeoJSON for cluster fan-out at max zoom
  const { spiderPointsGeoJSON, spiderLinesGeoJSON } = useMemo(() => {
    if (!spider) {
      return {
        spiderPointsGeoJSON: EMPTY_FEATURE_COLLECTION,
        spiderLinesGeoJSON: EMPTY_FEATURE_COLLECTION,
      };
    }
    const { points, lines } = buildSpiderGeoJSON(spider, currentZoomRef.current);
    return { spiderPointsGeoJSON: points, spiderLinesGeoJSON: lines };
  }, [spider, currentZoomRef]);

  // Leaving the tab tears the surface down, so where it was is kept for the
  // mount that brings it back. 3D tilts the same surface and leaves it mounted.
  useEffect(() => {
    if (!isMapFocused) setCameraOnBlur(settledCameraRef.current);
  }, [isMapFocused]);

  // Leaving the tab leaves no map on any ground, so the tile pass stops
  // drawing this view first. 3D is not leaving: it is the same map, tilted.
  useEffect(() => {
    if (!isMapFocused) clearHeatmapView();
  }, [isMapFocused]);

  // A finished pass is new ground under the same tile URLs, and MapLibre does
  // not ask twice. The count moves the source's URL, which is what makes it.
  const heatmapGeneration = useHeatmapGeneration();

  const chooserTap = useChooserTap();
  const sources = useMemo(
    () =>
      buildRegionalSources({
        markersGeoJSON,
        sectionsGeoJSON,
        routesGeoJSON,
        userLocationGeoJSON,
        routeGeoJSON,
        underPointGeoJSON: underPointUrl ?? EMPTY_FEATURE_COLLECTION,
        chooserTap,
        spiderPointsGeoJSON,
        spiderLinesGeoJSON,
        heatmapEnabled,
        heatmapBase: mapStyle,
        heatmapGeneration,
        heatmapToken,
      }),
    [
      markersGeoJSON,
      sectionsGeoJSON,
      routesGeoJSON,
      userLocationGeoJSON,
      routeGeoJSON,
      underPointUrl,
      chooserTap,
      spiderPointsGeoJSON,
      spiderLinesGeoJSON,
      heatmapEnabled,
      mapStyle,
      heatmapGeneration,
      heatmapToken,
    ]
  );

  // Sport colours wash out against the teal heatmap, so the selected route
  // switches colour while the heatmap is drawn underneath it.
  const palette = mapPalette(mapStyle);
  const routeColor = selected
    ? selectedRouteColor(
        sportMarkColour(getActivityCategory(selected.activity.type), isDark),
        { enabled: heatmapEnabled, shown: showHeatmap },
        palette
      )
    : palette.theme.textPrimary;

  const emphasis = useSectionChooserEmphasis();
  const layers = useMemo(
    () =>
      buildRegionalLayers({
        palette,
        showActivities,
        showSections,
        showRoutes,
        showHeatmap,
        heatmapEnabled,
        hasSpider: !!spider,
        hasUserLocation: !!userLocation,
        hasRouteData: routeHasData,
        selectedActivityId,
        selectedSectionId: selectedSection?.id ?? null,
        selectedRouteId: selectedRoute?.routeId ?? null,
        routeColor,
        isDark,
        nowWallSeconds,
        terrain: show3D,
        chooserEmphasis: emphasis,
        chooserTap,
      }),
    [
      emphasis,
      chooserTap,
      palette,
      showActivities,
      showSections,
      showRoutes,
      showHeatmap,
      heatmapEnabled,
      spider,
      userLocation,
      routeHasData,
      selectedActivityId,
      selectedSection,
      selectedRoute,
      routeColor,
      isDark,
      nowWallSeconds,
      show3D,
    ]
  );

  // 3D is this map tilted over the elevation model: the same sources, layers
  // and taps, and pitch and rotate gestures while it is on. A page with no
  // elevation tiles reports it and the map lies flat again.
  const terrain = useMemo(
    () =>
      show3D
        ? {
            exaggeration: TERRAIN_3D_CONFIG.defaultExaggeration,
            pitch: TERRAIN_3D_CONFIG.defaultPitch,
          }
        : null,
    [show3D]
  );

  return (
    <View
      style={styles.container}
      onLayout={(e) => handleMapLayout(e.nativeEvent.layout.width, e.nativeEvent.layout.height)}
    >
      {/* The map is drawn under the status bar, so its glyphs follow the map style rather than
          the app theme. The entry exists only while the tab is focused, so it leaves with it. */}
      {isMapFocused ? <StatusBar style={statusBarStyleForMap(mapStyle)} animated /> : null}
      {isMapFocused ? (
        <MapSurface
          ref={surfaceRef}
          mapStyle={mapStyle}
          // Rebuilt on every return to the tab, so it opens where the user
          // left it rather than back out at the world view.
          initialCamera={initialCamera}
          sources={sources}
          layers={layers}
          interactiveLayers={REGIONAL_INTERACTIVE_LAYERS}
          terrain={terrain}
          onMapReady={handleMapReady}
          onPress={handleSurfacePress}
          onRegionIsChanging={handleRegionIsChanging}
          onRegionDidChange={handleRegionDidChange}
          onTerrainUnavailable={onTerrainUnavailable}
          accessibilityLabel={mapLabel}
        />
      ) : null}

      {/* Accessibility and test handle for cluster counts. Invisible to users -
          the map draws the glyphs itself, inside a canvas nothing else can see. */}
      {isMapFocused ? (
        <ClusterCountOverlay
          surfaceRef={surfaceRef}
          ref={clusterOverlayRef}
          drawnKey={`${marksKey ?? ''}:${showActivities}`}
        />
      ) : null}

      {/* Same idea for the sections layer: something outside the canvas that
          says whether sections are currently drawn. */}
      {showSections && sectionsEnabled ? (
        <View
          testID="regional-map-sections-overlay"
          accessibilityLabel={t('maps.showSections')}
          style={styles.layerMarker}
          pointerEvents="none"
        />
      ) : null}

      {terrainNotice}

      {/* The control column, locate and layers; the style is a row of the layers menu. */}
      <MapControlStack
        jobsMark={jobsMark}
        top={mapTopControlsBottom(insets.top)}
        isDark={isDark}
        is3DMode={is3DMode}
        can3D={can3D}
        showActivities={showActivities}
        showHeatmap={showHeatmap}
        showSections={showSections}
        showRoutes={showRoutes}
        userLocationActive={!!userLocation}
        locationLoading={locationLoading}
        sectionCount={sectionCount}
        routeCount={routeCount}
        activityCount={activityCount}
        bearingAnim={bearingAnim}
        compassShown={compassShown}
        drawnStyle={mapStyle}
        satelliteAvailable={satelliteAvailable}
        onChooseStyle={selectStyle}
        onToggle3D={toggle3D}
        onResetOrientation={resetOrientation}
        onGetLocation={handleGetLocation}
        onToggleActivities={toggleActivities}
        onToggleHeatmap={isHeatmapEnabled() ? toggleHeatmap : undefined}
        onToggleSections={toggleSections}
        onToggleRoutes={toggleRoutes}
        onFitAll={handleFitAll}
        keyCategories={keyCategories}
        heatKeyColours={heatKeyColours}
        linePalette={palette}
      />
      {/* The popups sit above whatever the host draws over the foot of the map. */}
      {selected ? (
        <ActivityPopup
          selected={selected}
          preview={activityPreview}
          bottom={popupFloor}
          maxHeight={popupHeight}
          onZoom={handleZoomToActivity}
          onClose={handleClosePopup}
          onViewDetails={handleViewDetails}
        />
      ) : null}
      {selectedSection ? (
        <SectionPopup
          section={selectedSection}
          preview={sectionPreview}
          bottom={popupFloor}
          maxHeight={popupHeight}
          onClose={() => select({ kind: 'empty' })}
          onViewDetails={() => {
            select({ kind: 'empty' });
            navigateTo(`/section/${selectedSection.id}`);
          }}
        />
      ) : null}
      {selectedRoute ? (
        <RoutePopup
          route={selectedRoute}
          preview={routePreview}
          bottom={popupFloor}
          maxHeight={popupHeight}
          onClose={() => select({ kind: 'empty' })}
          onViewDetails={() => {
            select({ kind: 'empty' });
            navigateTo(`/route/${selectedRoute.routeId}`);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: darkColors.surfacePage,
  },
  layerMarker: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
});
