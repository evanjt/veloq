/**
 * An activity's map filling its host's map screen, under the sheet that holds the activity's
 * card. It reads the activity from the engine as the card does, and what the card shares (the tab
 * on show, the chart's scrub point, the section a row highlights) from the host's entry, so a
 * scrub renders the map and not the card. The track is fitted to the part of the map the header
 * and the sheet's settled stop leave visible.
 *
 * Drawing a new section is a tool on the map. The Sections tab enters it through the stop store,
 * which puts the sheet away; the map then takes the two taps and draws the tool's bar, and saving,
 * cancelling or back ends the tool and presents the sheet again at the stop it had.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { I18nManager, Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  ActivityMapView,
  atTerrainPose,
  focusFitInset,
  type MapSideCover,
  lngLatFromLatLngPoint,
  calculateTerrainCamera,
  resolveTerrain3D,
  selectionCameraSpec,
  submitSectionCreation,
  TERRAIN_POSE_PAGE_WAIT_MS,
  useContextPress,
  useInMapSurfaceSlot,
  useTerrainPose,
  type CreationState,
  type LngLat,
  type MapPressEvent,
  type MapTapTarget,
  type SectionCreationError,
  type SectionCreationResult,
  type TerrainCamera,
} from '@/features/maps';
import {
  useCustomSections,
  useRouteMatch,
  useRouteSettings,
  useSectionMatches,
} from '@/features/routes';
import { useMapPreferences } from '@/features/settings';

import { mapSheetHostKey, useHostCardCount } from '@/shared/app/mapSheetHost';
import {
  clearMapSelection,
  selectOnMap,
  useHostFocusSeq,
  useHostSelection,
} from '@/shared/app/mapSelection';
import { intervalLine, selectionPoints } from '../lib/selectionPoints';
import { useMapSheetHost } from '@/shared/app/MapSheetHost';
import {
  mapSheetCoveredCorner,
  mapSheetCoveredSides,
  mapSheetCoveredHeight,
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  requestSheetStop,
  useMapSheetStop,
} from '@/shared/app/mapSheetStop';
import { terrainPoseWindowClass } from '@/shared/app/screenHeaders';
import { useSheetWindow } from '@/shared/app/TopSafeAreaContext';
import { ComponentErrorBoundary, showNotice } from '@/shared/ui';
import { toActivityType } from '@/types';
import { useMapPreviewCoordinates } from '../hooks/useMapPreviewCoordinates';
import type { RouteGroup as NativeRouteGroup, Section as NativeSection } from 'veloqrs';
import { useActivity, useActivityDetailStreams, useSectionOverlays } from '../hooks';
import { useActivityMapChoices } from '../hooks/useActivityMapChoices';
import { groupSectionEncounters, sectionRowLabels } from '../lib/groupSectionEncounters';
import { routeOverlayLine } from '../lib/routeOverlayLine';
import { terrain3DModeFor } from '../lib/terrain3DModeFor';
import {
  activityCardWriter,
  useCardActiveTab,
  useCardHighlightIndex,
  useCardHighlightedSection,
  useCardDetail,
} from '../lib/activityCardState';

/** Stable empty list so the custom-sections hook keeps skipping its own read. */
const NO_CUSTOM_SECTIONS: NativeSection[] = [];
const NO_ROUTE_GROUPS: NativeRouteGroup[] = [];

export interface ActivityDetailMapProps {
  /** The activity's id. */
  activityId: string;
}

export function ActivityDetailMap({ activityId: id }: ActivityDetailMapProps) {
  const { t } = useTranslation();
  // An activity card pushed onto another subject's host reads that host's entry.
  const hostKey = useMapSheetHost()?.key ?? mapSheetHostKey('activity', id);
  const inSlot = useInMapSurfaceSlot();
  const handleContextPress = useContextPress(hostKey);
  const { data: activity } = useActivity(id);
  const { data: streams, coordinates } = useActivityDetailStreams(id);
  const detail = useCardDetail(hostKey, id);
  // The camera is computed from the preview line the feed card draws, not from the
  // full stream, and turned to the angle the engine stored for the activity, so the same ride
  // opens facing the way its card does.
  const { coordinates: previewCoordinates, altitude: previewAltitude } = useMapPreviewCoordinates(
    id,
    (detail?.hasGpsTrack ?? false) || coordinates.length > 0
  );

  const activeTab = useCardActiveTab(hostKey, 'charts');
  const highlightIndex = useCardHighlightIndex(hostKey);
  const highlightedSectionId = useCardHighlightedSection(hostKey);
  const { stop, toolActive: creationMode, leaveTool } = useMapSheetStop(hostKey);

  const sheetWindow = useSheetWindow();
  const { height } = sheetWindow;
  // The tool's bar sits over the map's foot while the sheet is away.
  const coveredBottom = creationMode
    ? 0
    : mapSheetCoveredHeight(Platform.OS, Platform.Version, sheetWindow, stop);
  const sides = mapSheetCoveredSides(sheetWindow, I18nManager.isRTL);

  // The overlays the Sections and Routes tabs draw, from the same read the card's tabs list.
  const isRouteMatchingOn = useRouteSettings((s) => s.settings.enabled);
  const { createSection, sections: customMatchedSections } = useCustomSections({
    preComputedSections: detail?.customSections ?? NO_CUSTOM_SECTIONS,
  });
  const preComputedMatches = useMemo(
    () => ({ sections: detail?.matchedSections ?? [], sectionCount: detail?.sectionCount ?? 0 }),
    [detail]
  );
  const preComputedOverlays = useMemo(
    () => ({
      sectionTraces: detail?.sectionTraces ?? {},
      prSectionIds: detail?.prSectionIds ?? new Set<string>(),
    }),
    [detail]
  );
  const { routeGroup: matchedRoute } = useRouteMatch(id, detail?.routeGroups ?? NO_ROUTE_GROUPS);
  const { sections: engineSectionMatches } = useSectionMatches(id, preComputedMatches);
  const encounters = useMemo(() => detail?.encounters ?? [], [detail]);
  const { sectionOverlays } = useSectionOverlays(
    id,
    engineSectionMatches,
    customMatchedSections,
    coordinates,
    preComputedOverlays,
    encounters
  );
  const rowLabels = useMemo(
    () => sectionRowLabels(groupSectionEncounters(encounters)),
    [encounters]
  );
  const cardIndex = Math.max(0, useHostCardCount(hostKey) - 1);
  const selection = useHostSelection(hostKey, cardIndex);
  const focusSeq = useHostFocusSeq(hostKey, cardIndex);
  // A scrub or a marker hold draws its section while it lasts, and the section a row tap holds otherwise.
  const markedSectionId =
    highlightedSectionId ?? (selection?.kind === 'section' ? selection.id : null);
  const selectedSectionId = selection?.kind === 'section' ? selection.id : null;
  const selectedIntervalLine = useMemo(
    () => intervalLine(selection, coordinates),
    [selection, coordinates]
  );
  const routeOverlay = useMemo(
    () => selectedIntervalLine ?? routeOverlayLine(detail, activeTab),
    [selectedIntervalLine, detail, activeTab]
  );
  // The map knows what its key and control column cover, so it hands that cover to the fit.
  const focusCameraFor = useMemo(() => {
    if (!selection) return undefined;
    const points = selectionPoints(selection, coordinates, sectionOverlays ?? []);
    const lngLat = points.flatMap((p): LngLat[] => {
      const point = lngLatFromLatLngPoint(p);
      return point ? [point] : [];
    });
    return (cover: MapSideCover) =>
      selectionCameraSpec(
        { kind: selection.kind, id: selection.id },
        lngLat,
        focusFitInset(Platform.OS, Platform.Version, sheetWindow, cover)
      );
  }, [selection, coordinates, sectionOverlays, sheetWindow]);
  const visibleSectionOverlays =
    isRouteMatchingOn && (activeTab === 'sections' || activeTab === 'charts')
      ? sectionOverlays
      : null;

  // A tap on a section or the matched route holds it as the card's selection, opens the tab that
  // lists it, and raises the sheet from Peek so its row can be seen. The sheet is never lowered.
  const handleMapTap = useCallback(
    (target: MapTapTarget) => {
      selectOnMap(hostKey, cardIndex, target);
      const card = activityCardWriter(hostKey, cardIndex);
      if (target.kind === 'section') card.showSection(target.id);
      else card.showRoute();
      if (stop === MAP_SHEET_PEEK_STOP) requestSheetStop(hostKey, MAP_SHEET_HALF_STOP);
    },
    [hostKey, cardIndex, stop]
  );
  // A tap on bare map drops the selection before the context lines get the tap.
  const handleBareMapPress = useCallback(
    (event: MapPressEvent) => {
      clearMapSelection(hostKey, cardIndex);
      return handleContextPress(event);
    },
    [hostKey, cardIndex, handleContextPress]
  );

  // The athlete's 3D mode, style and camera angle are written as this activity's override.
  const { getTerrain3DMode, getActivityCamera } = useMapPreferences();
  const { on3DModeChange, onStyleChange, onCameraCapture, undoCameraCapture } =
    useActivityMapChoices(activity?.id);
  const handleCameraCapture = useCallback(
    (camera: TerrainCamera) => {
      if (!activity?.id) return;
      onCameraCapture(camera);
      showNotice({
        message: t('activityDetail.feedPreviewUpdated'),
        action: { label: t('common.undo'), onPress: undoCameraCapture },
      });
    },
    [activity?.id, onCameraCapture, undoCameraCapture, t]
  );
  const terrain3DMode = activity ? terrain3DModeFor(getTerrain3DMode, activity) : 'off';
  const { verdict, manualCamera: manual3DCamera } = useMemo(() => {
    const none = { show3D: false, camera: null, pinned: false };
    if (!activity?.id) return { verdict: none, manualCamera: null };
    const lngLat = previewCoordinates.map((c): [number, number] => [c.longitude, c.latitude]);
    // A flat verdict still gives 3D turned on by hand a camera fitted to the route.
    const manualCamera =
      lngLat.length >= 2 ? calculateTerrainCamera(lngLat, previewAltitude).camera : null;
    if (terrain3DMode === 'off') return { verdict: none, manualCamera };
    const verdict = resolveTerrain3D({
      mode: terrain3DMode,
      coordinates: lngLat,
      altitude: previewAltitude,
      gain: activity.elevationGain,
      distance: activity.distance,
      override: getActivityCamera(activity.id) ?? null,
    });
    return { verdict: verdict.show3D ? verdict : none, manualCamera };
  }, [activity, terrain3DMode, previewCoordinates, previewAltitude, getActivityCamera]);
  // The stored angle comes with the detail read, so the engine is asked only once that read has
  // landed without one. The map waits briefly for the answer and opens flat meanwhile, then
  // keeps whichever angle it opened on for the visit.
  const wantsPose = verdict.show3D && !verdict.pinned && verdict.camera !== null;
  const detailRead = detail !== null;
  const windowClass = terrainPoseWindowClass(sheetWindow);
  const { pose, settled } = useTerrainPose(id, {
    windowClass,
    stored: windowClass === 'panel' ? detail?.terrainPosePanel : detail?.terrainPose,
    wanted: wantsPose && detailRead,
    waitMs: TERRAIN_POSE_PAGE_WAIT_MS,
  });
  const poseSettled = settled && (detailRead || !wantsPose);
  const saved3DCamera = useMemo(
    () => (poseSettled ? atTerrainPose(verdict, pose).camera : null),
    [poseSettled, verdict, pose]
  );
  const saved3DCameraPinned = verdict.pinned;

  // The tool's progress belongs to the map; the tool itself is the stop store's.
  const [creationState, setCreationState] = useState<CreationState | undefined>(undefined);
  const [creationError, setCreationError] = useState<SectionCreationError | null>(null);
  // However the tool ends, its progress goes with it, so the next one starts clean.
  const [toolWasOn, setToolWasOn] = useState(creationMode);
  if (toolWasOn !== creationMode) {
    setToolWasOn(creationMode);
    if (!creationMode) {
      setCreationState(undefined);
      setCreationError(null);
    }
  }
  const endTool = useCallback(
    (mode: boolean) => {
      if (!mode) leaveTool();
    },
    [leaveTool]
  );
  const handleSectionCreated = useCallback(
    (result: SectionCreationResult) =>
      submitSectionCreation({
        result,
        activity: activity ?? undefined,
        createSection,
        translate: (key) => t(key),
        setMode: endTool,
        setState: setCreationState,
        setError: setCreationError,
      }),
    [activity, createSection, t, endTool]
  );
  const handleCreationCancelled = useCallback(() => leaveTool(), [leaveTool]);
  const handleCreationErrorDismiss = useCallback(() => {
    setCreationState(undefined);
    setCreationError(null);
  }, []);

  return (
    <View
      testID="activity-detail-map"
      style={styles.fill}
      pointerEvents={inSlot ? 'box-none' : 'auto'}
    >
      {activity && coordinates.length > 0 ? (
        <ComponentErrorBoundary part="activityMap" debugName="Activity Map">
          <ActivityMapView
            coordinates={coordinates}
            hasStoredTrack={detail?.hasGpsTrack ?? false}
            imagerySharp={detail?.imagerySharp}
            activityType={toActivityType(activity.sportType)}
            activityId={activity.id}
            streams={streams}
            height={height}
            coveredBottom={coveredBottom}
            coveredLeft={sides.left}
            coveredRight={sides.right}
            coveredBottomRadius={mapSheetCoveredCorner(coveredBottom)}
            showStyleToggle={!creationMode}
            showAttribution
            highlightIndex={highlightIndex}
            on3DModeChange={on3DModeChange}
            onStyleChange={onStyleChange}
            onCameraCapture={handleCameraCapture}
            initial3DCamera={saved3DCamera}
            initial3DCameraPinned={saved3DCameraPinned}
            manual3DCamera={manual3DCamera}
            creationMode={creationMode}
            creationState={creationState}
            creationError={creationError}
            onSectionCreated={handleSectionCreated}
            onCreationCancelled={handleCreationCancelled}
            onCreationErrorDismiss={handleCreationErrorDismiss}
            routeOverlay={routeOverlay}
            routeOverlayKind={selectedIntervalLine ? 'interval' : 'route'}
            focusSeq={focusSeq}
            focusCameraFor={focusCameraFor}
            sectionOverlays={visibleSectionOverlays}
            sectionRowLabels={rowLabels}
            activeTab={activeTab}
            routeOverlayId={matchedRoute?.id ?? null}
            highlightedSectionId={activeTab === 'sections' ? markedSectionId : selectedSectionId}
            onMapTap={isRouteMatchingOn ? handleMapTap : undefined}
            onContextPress={handleBareMapPress}
          />
        </ComponentErrorBoundary>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
