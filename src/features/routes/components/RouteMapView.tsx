/**
 * Hero map view for route detail page.
 * Displays the representative activity's route with faded individual traces behind.
 * Supports interaction (zoom/pan) and fullscreen mode like ActivityMapView.
 */

import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { Animated, View, StyleSheet, StatusBar } from 'react-native';
import { FullscreenSurface } from '@/shared/ui/FullscreenSurface';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHeroHeaderBottom } from '@/shared/ui/useHeroHeaderBottom';
import { useTheme } from '@/shared/app';
import { useMapHeldFocus, useMapSheetHost } from '@/shared/app/MapSheetHost';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import {
  colorWithOpacity,
  iconSize,
  layout,
  mapPalette,
  opacity,
  type MapPalette,
  spacing,
} from '@/theme';
import { useMapPreferences } from '@/features/settings';
import {
  useSettleCamera,
  AttributionOverlay,
  BaseMapView,
  cutLineByProgress,
  deltaLineBands,
  lineBandExpression,
  noDataRanges,
  ENDPOINT_IMAGES,
  featureCollection,
  lineFeature,
  lngLatFromShort,
  type MapEdgeInset,
  type MapSurfaceRef,
  pointFeature,
  SlottedMapSurface,
  useInMapSurfaceSlot,
  statusBarStyleForMap,
  useMapStyleToggle,
  useSurfaceAttribution,
  useSharedTerrain3D,
  useTerrainFallback,
  buildSubjectTerrain,
  HIGHLIGHT_THROTTLE_MS,
  MapLayersMenu,
  type MapStyleType,
  layersMenuPlacement,
  useDetailLayers,
  detailMapLayerRows,
  getStyleIcon,
  useCompassShown,
  useLayersMenu,
  withContextLayers,
  type MapCameraState,
  type MapPressEvent,
} from '@/features/maps';
import { buildRouteLayers, routeMapSpecs } from './routeMapLayerSpecs';
import { DetailMapControlColumn, detailMapControlLayout } from './DetailMapControlColumn';
import { useStableBy } from '@/shared/app/useStableBy';
import { useThrottledValue } from '@/shared/ui/useThrottledValue';
import { effortAtTap } from '../lib/effortAtTap';
import type { ChartDirection } from '../lib/scatterData';
import { scrubMarkerCollection, scrubMarkerPoint } from '../lib/scrubMarker';
import type { ActivityType, RouteGroup, RoutePoint } from '@/types';
import type { SectionDeltaLine } from '../lib/deltaLayout';
import { ROUTE_MAP_FIT_PADDING, routeCameraSpec } from '../lib/routeMapCamera';
import { DetailMapLegend, hasLegendLayers, type DetailMapLegendLayers } from './DetailMapLegend';
import { ExpandMark } from '@/shared/ui/ExpandMark';
import { Icon } from '@/shared/ui/Icon';
import { PressTarget } from '@/shared/ui/PressTarget';

/** Minimal route group type for map display - only needs points and distance for signature */
type RouteGroupForMap = Omit<RouteGroup, 'signature'> & {
  signature?: { points: RoutePoint[]; distance: number } | null | undefined;
};

interface RouteMapViewProps {
  routeGroup: RouteGroupForMap;
  /** Whether a regional orthophoto covers the ground shown; a smart style draws satellite only when it does. */
  imagerySharp?: boolean | undefined;
  selectedSportType?: ActivityType | undefined;
  height?: number | undefined;
  /** Enable map interaction (zoom, pan). Default false for preview, true for detail. */
  interactive?: boolean | undefined;
  /** Activity ID to highlight (show prominently while others fade) */
  highlightedActivityId?: string | null | undefined;
  /** Specific lap points to highlight (takes precedence over highlightedActivityId) */
  highlightedLapPoints?: RoutePoint[] | undefined;
  /** When the highlighted attempt was ridden, which the map key names it by. */
  highlightedActivityDate?: Date | undefined;
  /** The activity the page was opened from, the only one the key calls "This activity". */
  pageActivityId?: string | undefined;
  /** Enable tap to fullscreen */
  enableFullscreen?: boolean | undefined;
  /** Callback when map is tapped (only if enableFullscreen is false) */
  onPress?: (() => void) | undefined;
  /** Opens the library section or route a tap landed on, returning whether it named one. */
  onContextPress?: ((event: MapPressEvent) => boolean) | undefined;
  /** Called with the activity whose effort trace a tap landed on. */
  onEffortPress?: ((activityId: string) => void) | undefined;
  /** The direction the chart is on: the route line draws its delta bands in that direction. */
  shownDirection?: ChartDirection | null | undefined;
  /** Activity signatures for trace rendering (activity ID -> points) */
  activitySignatures?: Record<string, { points: RoutePoint[] }> | undefined;
  /** The attempt the chart's delta plot shows, which colours the route line. */
  deltaLine?: SectionDeltaLine | null | undefined;
  /** Metres along the route the delta chart is scrubbed to, drawn as a marker. Null when idle. */
  scrubDistanceM?: number | null | undefined;
  /**
   * The padding the route is fitted with, per edge, for a map partly covered by its sheet. A
   * change refits the route; with none the fit keeps one margin all round.
   */
  fitPadding?: MapEdgeInset | undefined;
  /** Height over the map's foot that its sheet covers, which the credit sits above. */
  coveredBottom?: number | undefined;
  /** Corner radius of the rounded sheet top under `coveredBottom`, which the credit keeps clear of. */
  coveredBottomRadius?: number | undefined;
}

export { ROUTE_MAP_FIT_PADDING };

const NO_INSET = { top: 0, right: 0, bottom: 0, left: 0 };

export function RouteMapView({
  routeGroup,
  imagerySharp,
  selectedSportType,
  height = 200,
  interactive = false,
  highlightedActivityId = null,
  highlightedLapPoints,
  highlightedActivityDate,
  pageActivityId,
  enableFullscreen = false,
  onPress,
  onContextPress,
  onEffortPress,
  shownDirection = null,
  activitySignatures = {},
  deltaLine = null,
  scrubDistanceM = null,
  fitPadding,
  coveredBottom,
  coveredBottomRadius,
}: RouteMapViewProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const headerBottom = useHeroHeaderBottom();
  const fullscreenInsets = useSafeAreaInsets();
  // A map in a host stays held under its own sheet and is released only under another screen.
  const sheetKey = useMapSheetHost()?.key;
  const screenFocused = useMapHeldFocus();
  const surfaceRef = useRef<MapSurfaceRef>(null);
  const [mapReady, setMapReady] = useState(false);
  const handleMapReady = useCallback(() => setMapReady(true), []);
  const inSlot = useInMapSurfaceSlot();
  const { getStyleForActivity, preferences } = useMapPreferences();
  const chosenStyle = selectedSportType
    ? getStyleForActivity(selectedSportType)
    : preferences.defaultStyle;
  // A style the athlete toggled holds for the sport it was toggled on. Other sports draw their own.
  const [toggledStyle, setToggledStyle] = useState<{
    sport: ActivityType | undefined;
    style: MapStyleType;
  } | null>(null);
  const choice =
    toggledStyle && toggledStyle.sport === selectedSportType ? toggledStyle.style : chosenStyle;
  const chooseStyle = useCallback(
    (style: MapStyleType) => setToggledStyle({ sport: selectedSportType, style }),
    [selectedSportType]
  );
  const {
    drawn: mapStyle,
    next: nextMapStyle,
    cycle: toggleMapStyle,
  } = useMapStyleToggle(choice, chooseStyle, imagerySharp);
  const { is3D, setIs3D } = useSharedTerrain3D(false);
  const { attributionRef, initialAttribution, trackAttribution } = useSurfaceAttribution(mapStyle, {
    is3D,
  });
  const activityColor = sportMarkColour(selectedSportType ?? 'Other', isDark);
  const palette = mapPalette(mapStyle);
  const detailLayers = useDetailLayers('route', mapStyle, isDark, {
    routeId: routeGroup.id,
    terrain: is3D,
  });
  const layersMenu = useLayersMenu(interactive);

  // 3D tilts the surface over the elevation model. A surface with no tiles for it lies flat again.
  const toggle3D = useCallback(() => setIs3D((current) => !current), [setIs3D]);
  const handleTerrainFailed = useCallback(() => setIs3D(false), [setIs3D]);
  const { onTerrainUnavailable, terrainNotice } = useTerrainFallback(handleTerrainFailed);
  const terrain = useMemo(
    () => (is3D ? buildSubjectTerrain({ subjectSource: 'route' }) : null),
    [is3D]
  );

  const [bearingAnim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    return () => {
      bearingAnim.stopAnimation();
    };
  }, [bearingAnim]);
  const [compassShown, reportCamera] = useCompassShown();
  const handleBearingChange = useCallback(
    (bearing: number) => bearingAnim.setValue(-bearing),
    [bearingAnim]
  );
  const resetOrientation = useCallback(() => surfaceRef.current?.resetOrientation(), []);

  // Memoised so the empty fallback is one array rather than a fresh one each
  // render, which recomputed every projection below it.
  const points = routeGroup.signature?.points;
  const displayPoints = useMemo(() => points ?? [], [points]);
  const routeCoords = useMemo(() => lngLatFromShort(displayPoints), [displayPoints]);

  const activityTraces = useMemo(
    () =>
      Object.entries(activitySignatures)
        .filter(([, signature]) => signature.points && signature.points.length > 1)
        .map(([id, signature]) => ({
          id,
          points: lngLatFromShort(signature.points),
        })),
    [activitySignatures]
  );

  const fadedTraces = useMemo(
    () =>
      featureCollection(activityTraces.map((trace) => lineFeature(trace.points, { id: trace.id }))),
    [activityTraces]
  );

  // The highlighted attempt is drawn by its own source, so the faded layer
  // skips it by filter and the collection above stays the same across a scrub.
  const fadedFilter = useMemo<unknown[] | undefined>(
    () => (highlightedActivityId ? ['!=', ['get', 'id'], highlightedActivityId] : undefined),
    [highlightedActivityId]
  );

  // A lap selection wins over a whole-activity selection.
  const highlightedTrace = useMemo(() => {
    const lapCoords = highlightedLapPoints ? lngLatFromShort(highlightedLapPoints) : [];
    if (lapCoords.length > 1) {
      return featureCollection([lineFeature(lapCoords, { id: 'lap' })]);
    }
    const activity = activityTraces.find((trace) => trace.id === highlightedActivityId);
    if (activity) {
      return featureCollection([lineFeature(activity.points, { id: activity.id })]);
    }
    return featureCollection([]);
  }, [activityTraces, highlightedActivityId, highlightedLapPoints]);

  const routeLine = useMemo(() => featureCollection([lineFeature(routeCoords)]), [routeCoords]);

  // The route's line in the order the shown attempt rode it.
  const scrubLine = useMemo(
    () => (deltaLine?.direction === 'reverse' ? [...displayPoints].reverse() : displayPoints),
    [displayPoints, deltaLine?.direction]
  );
  const scrubPoint = useMemo(
    () =>
      scrubMarkerPoint({
        distanceM: scrubDistanceM,
        lengthM: deltaLine?.sectionLengthM ?? routeGroup.signature?.distance,
        lapPoints: highlightedLapPoints,
        linePoints: scrubLine,
      }),
    [
      scrubDistanceM,
      deltaLine?.sectionLengthM,
      routeGroup.signature?.distance,
      highlightedLapPoints,
      scrubLine,
    ]
  );
  // The marker moves at chart frame rate, so it reaches the surface once a frame.
  const scrubGeoJSON = useThrottledValue(
    useMemo(() => scrubMarkerCollection(scrubPoint), [scrubPoint]),
    HIGHLIGHT_THROTTLE_MS
  );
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
    () => cutLineByProgress(routeCoords, noDataRanges(deltaBands)),
    [routeCoords, deltaBands]
  );
  // The fullscreen map draws the route as its own line, in the same ramp.
  const fullscreenGradient = useCallback(
    (fullscreenPalette: MapPalette) =>
      deltaBands ? lineBandExpression(deltaBands, fullscreenPalette) : null,
    [deltaBands]
  );

  const legendLayers: DetailMapLegendLayers = {
    showActivity: highlightedTrace.features.length > 0,
    showDelta: deltaBands !== null,
    showDeltaGaps: deltaGapsGeoJSON.features.length > 0,
    direction: shownDirection,
  };
  const pickedAttempt = {
    activityId: highlightedActivityId,
    date: highlightedActivityDate,
    pageActivityId,
  };

  // Markers follow whatever is highlighted, falling back to the route itself.
  const endpoints = useMemo(() => {
    const lapCoords = highlightedLapPoints ? lngLatFromShort(highlightedLapPoints) : [];
    const source =
      lapCoords.length > 1
        ? lapCoords
        : (activityTraces.find((trace) => trace.id === highlightedActivityId)?.points ??
          routeCoords);
    if (source.length === 0) return featureCollection([]);
    return featureCollection([
      pointFeature(source[0], { position: 'start' }),
      pointFeature(source[source.length - 1], { position: 'end' }),
    ]);
  }, [activityTraces, highlightedActivityId, highlightedLapPoints, routeCoords]);

  // Highlighting one activity turns the route itself into context, drawn in
  // the muted colour rather than hidden.
  const routeContext = highlightedActivityId !== null;

  const specs = useMemo(
    () =>
      withContextLayers(
        routeMapSpecs({
          routeCoords,
          routeLine,
          fadedTraces,
          highlightedTrace,
          endpoints,
          deltaGaps: deltaGapsGeoJSON,
          palette,
          fadedFilter,
          routeContext,
          deltaBands,
          scrubGeoJSON,
          effortsTappable: onEffortPress !== undefined,
          shownDirection,
          terrain: is3D,
        }),
        detailLayers.context
      ),
    [
      detailLayers.context,
      is3D,
      routeCoords,
      routeLine,
      fadedTraces,
      highlightedTrace,
      endpoints,
      deltaGapsGeoJSON,
      palette,
      fadedFilter,
      routeContext,
      deltaBands,
      scrubGeoJSON,
      onEffortPress,
      shownDirection,
    ]
  );
  // The extent moves only with the route, not with what is picked on it.
  const bounds = useStableBy(specs.bounds, JSON.stringify(specs.bounds));

  // Fullscreen reuses everything except the route itself, which BaseMapView
  // already draws from the coordinates it is given.
  const overlaySources = useMemo(
    () => Object.fromEntries(Object.entries(specs.sources).filter(([id]) => id !== 'route')),
    [specs.sources]
  );

  // The fullscreen shell draws the route itself, banded through its own gradient.
  const fullscreenLayers = useCallback(
    (fullscreenPalette: MapPalette, terrain: boolean) =>
      buildRouteLayers({
        palette: fullscreenPalette,
        routeContext,
        fadedFilter,
        includeRoute: false,
        terrain,
      }),
    [routeContext, fadedFilter]
  );

  const handleMapPress = useCallback(() => {
    if (enableFullscreen) {
      setIsFullscreen(true);
    } else if (onPress) {
      onPress();
    }
  }, [enableFullscreen, onPress]);

  const closeFullscreen = useCallback(() => setIsFullscreen(false), []);
  const handleSurfacePress = useCallback(
    (event: MapPressEvent) => {
      const effort = onEffortPress ? effortAtTap(event.features ?? []) : null;
      if (effort !== null) {
        onEffortPress?.(effort);
        return;
      }
      if (!onContextPress?.(event)) onPress?.();
    },
    [onPress, onContextPress, onEffortPress]
  );

  // The control column sits on the map's right edge, so the route is fitted clear of it.
  const overlayTop = headerBottom + spacing.sm;
  const menuRows = detailMapLayerRows({
    testIDPrefix: 'route-map',
    styleIcon: getStyleIcon(nextMapStyle),
    styleLabel: t('maps.toggleStyle'),
    onToggleStyle: () => {
      layersMenu.close();
      toggleMapStyle();
    },
    threeD: {
      label: t(is3D ? 'maps.disable3D' : 'maps.enable3D'),
      active: is3D,
      onToggle: () => {
        layersMenu.close();
        toggle3D();
      },
    },
    context: detailLayers.rows,
  });
  const controlFlags = { fullscreen: false, compassShown };
  const {
    maxHeight: controlsMaxHeight,
    width: controlsWidth,
    footprint: controlsFootprint,
  } = detailMapControlLayout(controlFlags, height - (coveredBottom ?? 0), overlayTop);
  const cameraPadding = useMemo(
    () =>
      interactive && fitPadding
        ? { ...fitPadding, right: fitPadding.right + controlsFootprint }
        : fitPadding,
    [interactive, fitPadding, controlsFootprint]
  );

  const initialCamera = useMemo(
    () => (bounds ? routeCameraSpec(bounds, cameraPadding) : null),
    [bounds, cameraPadding]
  );

  // The first fit is the surface's starting view, so only a later inset moves the camera.
  const { markMoved } = useSettleCamera(cameraPadding ?? NO_INSET, surfaceRef, mapReady);
  const handleRegionChanging = useCallback(
    (state: MapCameraState) => {
      markMoved();
      reportCamera(state);
    },
    [markMoved, reportCamera]
  );
  const handleRegionDidChange = useCallback(
    (state: MapCameraState) => {
      trackAttribution(state);
      reportCamera(state);
    },
    [trackAttribution, reportCamera]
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

  const showExpandIcon = enableFullscreen && !interactive;

  const content = (
    <>
      <SlottedMapSurface
        ref={surfaceRef}
        mapStyle={mapStyle}
        initialCamera={initialCamera ?? { bounds }}
        sources={specs.sources}
        layers={specs.layers}
        images={specs.images}
        interactiveLayers={specs.interactiveLayers}
        terrain={terrain}
        onBearingChange={interactive ? handleBearingChange : undefined}
        onTerrainUnavailable={onTerrainUnavailable}
        onMapReady={handleMapReady}
        onRegionIsChanging={handleRegionChanging}
        scrollEnabled={interactive}
        zoomEnabled={interactive}
        rotateEnabled={interactive}
        // The fullscreen map covers the hero, so the hero holds no map under it.
        released={!screenFocused || isFullscreen}
        onPress={onPress || onContextPress || onEffortPress ? handleSurfacePress : undefined}
        onRegionDidChange={handleRegionDidChange}
      />
      <AttributionOverlay
        sheetKey={sheetKey}
        ref={attributionRef}
        initialAttribution={initialAttribution}
        bottomInset={coveredBottom}
        edgeRadius={coveredBottomRadius}
      />
      {terrainNotice}
      {showExpandIcon ? <ExpandMark /> : null}
      {interactive ? (
        <DetailMapControlColumn
          testIDPrefix="route-map"
          {...controlFlags}
          top={overlayTop}
          maxHeight={controlsMaxHeight}
          width={controlsWidth}
          layersOpen={layersMenu.open}
          onToggleLayers={layersMenu.toggle}
          bearing={bearingAnim}
          onResetOrientation={resetOrientation}
        />
      ) : null}
      {interactive && layersMenu.open ? (
        <MapLayersMenu
          testID="route-map-layers-menu"
          backdropTestID="route-map-layers-backdrop"
          rows={menuRows}
          isDark={isDark}
          onClose={layersMenu.close}
          {...layersMenuPlacement(overlayTop, 0, layout.cardMargin)}
        />
      ) : null}
      {/* The layers drawn over the route's own line, named. */}
      {hasLegendLayers(legendLayers) ? (
        <DetailMapLegend
          isDark={isDark}
          palette={palette}
          top={headerBottom + spacing.sm}
          testID="route-map-legend"
          pickedAttempt={pickedAttempt}
          {...legendLayers}
        />
      ) : null}
    </>
  );

  return (
    <>
      {inSlot ? (
        // The slot's surface sits under this view, so touches the overlays leave go through to it.
        <View
          testID="route-map-container"
          style={[styles.slotContainer, { height }]}
          pointerEvents="box-none"
        >
          {content}
        </View>
      ) : (
        // press-area: a map preview that opens fullscreen
        <PressTarget
          testID="route-map-container"
          style={[styles.container, { height }]}
          onPress={handleMapPress}
          accessibilityRole="button"
          accessibilityLabel={t('maps.openFullscreen')}
          accessibilityState={{ disabled: !enableFullscreen && !onPress }}
          disabled={!enableFullscreen && !onPress}
        >
          {content}
        </PressTarget>
      )}

      <FullscreenSurface visible={isFullscreen} onRequestClose={closeFullscreen}>
        <StatusBar barStyle={`${statusBarStyleForMap(mapStyle)}-content`} />
        <BaseMapView
          routeCoordinates={routeCoords}
          routeContext={routeContext}
          routeGradient={fullscreenGradient}
          bounds={bounds ?? undefined}
          initialStyle={chosenStyle}
          onClose={closeFullscreen}
          overlaySources={overlaySources}
          overlayLayers={fullscreenLayers}
          overlayImages={ENDPOINT_IMAGES}
        />
        {hasLegendLayers(legendLayers) ? (
          <DetailMapLegend
            isDark={isDark}
            palette={palette}
            top={fullscreenInsets.top + spacing.sm}
            testID="route-map-legend"
            pickedAttempt={pickedAttempt}
            {...legendLayers}
          />
        ) : null}
      </FullscreenSurface>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    borderRadius: layout.borderRadius,
  },
  slotContainer: {
    overflow: 'hidden',
  },
  placeholder: {
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: layout.borderRadius,
  },
});
