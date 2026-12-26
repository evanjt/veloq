/**
 * A section's map filling its host's map screen, under the sheet that holds the section's card.
 * It reads the section from the engine as the card does, and what the card picked (the attempt,
 * the sport on show, the line the delta plot colours, the direction the chart is on) from the
 * host's entry. The section is fitted to the part of the map the header and the sheet's settled
 * stop leave visible.
 *
 * Editing the bounds is a tool on the map. The card enters it through the stop store, which puts
 * the sheet away; the map then draws the handles and the tool's bar over its foot, and Cancel,
 * Save or back ends the tool and presents the sheet again at the stop it had.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Platform, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SectionMapView } from './SectionMapView';
import { SectionTrimOverlay, SectionTrimToolBar } from './SectionTrimOverlay';
import { useSectionDetailData } from '../hooks/useSectionDetailData';
import { useSectionDataRefresh } from '../hooks/useSectionDataRefresh';
import { useSectionLedger } from '../hooks/useSectionLedger';
import { useSectionTrim } from '../hooks/useSectionTrim';
import { ledgerDate } from '@/shared/ledger/sectionLedger';
import { useRouteSettings } from '../stores/RouteSettingsStore';
import {
  detailCardWriter,
  useCardAttempt,
  useCardDeltaLine,
  useCardScrub,
  useCardShownDirection,
  useCardSport,
} from '../lib/detailCardState';
import { mapSheetHostKey, useHostCardCount } from '@/shared/app/mapSheetHost';
import { focusedVersions } from '../lib/sectionFocusSubject';
import { useMapSheetHost } from '@/shared/app/MapSheetHost';
import { selectOnMap, useHostFocusSeq, useHostSelection } from '@/shared/app/mapSelection';
import {
  focusFitInset,
  selectionCameraSpec,
  useContextPress,
  useInMapSurfaceSlot,
  useMapSurfaceSlotLive,
  type LngLat,
  type MapSideCover,
} from '@/features/maps';
import {
  mapSheetCoveredCorner,
  mapSheetCoveredHeight,
  mapSheetCoveredSides,
  useMapSheetStop,
} from '@/shared/app/mapSheetStop';
import { useSheetWindow } from '@/shared/app/TopSafeAreaContext';
import { useAfterNavigationTransition } from '@/shared/async/useAfterNavigationTransition';
import { Shimmer, SkeletonGroup } from '@/shared/ui';
import { useHeroHeaderBottom } from '@/shared/ui/useHeroHeaderBottom';

interface SectionDetailMapProps {
  /** The section's id. */
  sectionId: string;
  /** The activity the page was opened from, the only one the map key calls "This activity". */
  pageActivityId?: string | undefined;
  /** A stored version History asked to show, or a change's pair of them, as `before:after`. */
  previewVersion?: string | undefined;
}

export function SectionDetailMap({
  sectionId,
  pageActivityId,
  previewVersion,
}: SectionDetailMapProps) {
  // A section card pushed onto another subject's host reads that host's entry.
  const hostKey = useMapSheetHost()?.key ?? mapSheetHostKey('section', sectionId);
  const inSlot = useInMapSurfaceSlot();
  const handleContextPress = useContextPress(hostKey);
  // A surface already up for an earlier card takes the section at once, with no placeholder.
  const slotLive = useMapSurfaceSlotLive();
  const matchingEnabled = useRouteSettings((s) => s.settings.enabled);
  const [refreshTick, setRefreshTick] = useState(0);
  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);
  const {
    data: detail,
    allActivityTraces,
    ledger: ledgerBundle,
  } = useSectionDetailData(matchingEnabled ? sectionId : undefined, refreshTick);
  const { section } = useSectionDataRefresh(detail?.section);

  const attempt = useCardAttempt(hostKey);
  const sport = useCardSport(hostKey);
  const deltaLine = useCardDeltaLine(hostKey);
  const shownDirection = useCardShownDirection(hostKey);
  const scrubDistanceM = useCardScrub(hostKey);
  const { stop, toolActive, leaveTool } = useMapSheetStop(hostKey);

  // The map belongs to the card on top of its host: a tap on an effort lands there, and a row
  // that shows an effort draws and frames it.
  const sheetWindow = useSheetWindow();
  const topIndex = Math.max(0, useHostCardCount(hostKey) - 1);
  const selection = useHostSelection(hostKey, topIndex);
  const focusSeq = useHostFocusSeq(hostKey, topIndex);
  const pickEffort = useCallback(
    (picked: string) => {
      detailCardWriter(hostKey, topIndex).selectAttempt(picked);
      selectOnMap(hostKey, topIndex, { kind: 'effort', id: picked });
    },
    [hostKey, topIndex]
  );
  const selectedEffortId = selection?.kind === 'effort' ? selection.id : null;
  const drawnActivityId = attempt.activityId ?? selectedEffortId;

  // The map mounts once the host's push has finished, so the push is not held by it.
  const [mapReady, setMapReady] = useState(false);
  useAfterNavigationTransition(
    useCallback(() => setMapReady(true), []),
    true
  );

  // A version History asked to show is drawn as a shadow behind the section. A change's pair is
  // drawn alone: the line before it behind the line it drew, with the section's own line hidden.
  const ledger = useSectionLedger(sectionId, ledgerBundle);
  // What the top card's selection holds is shown and framed as it is picked.
  const shown = focusedVersions(selection, previewVersion);
  const behindVersion = shown == null ? null : shown.kind === 'one' ? shown.version : shown.before;
  const afterVersion = shown?.kind === 'pair' ? shown.after : null;
  const shadowTrack = useMemo<[number, number][] | undefined>(() => {
    if (behindVersion == null) return undefined;
    return ledger.versionPolyline(behindVersion).map((p) => [p.lat, p.lng]);
  }, [behindVersion, ledger]);
  const afterTrack = useMemo<[number, number][] | undefined>(() => {
    if (afterVersion == null) return undefined;
    return ledger.versionPolyline(afterVersion).map((p) => [p.lat, p.lng]);
  }, [afterVersion, ledger]);
  const afterCreatedAt = ledger.versions.find((v) => v.version === afterVersion)?.createdAt;
  const changeDate = useMemo(
    () => (afterCreatedAt ? ledgerDate(afterCreatedAt) : undefined),
    [afterCreatedAt]
  );
  const focusFrame = useMemo(() => {
    if (selection?.kind !== 'version' || !shadowTrack) return undefined;
    const drawn = [...shadowTrack, ...(afterTrack ?? [])];
    return { seq: focusSeq, points: drawn.map(([lat, lng]): [number, number] => [lng, lat]) };
  }, [selection, shadowTrack, afterTrack, focusSeq]);

  const trim = useSectionTrim(section, refresh, detail?.hasOriginalBounds ?? false);
  const { isTrimming, startTrim } = trim;

  // The tool runs while the stop store says so: entering it starts the edit, and the edit ending,
  // by Cancel, Save or back, ends the tool. A section with no line to edit ends it at once, so the
  // sheet is never left away with nothing over the map.
  const editing = useRef(false);
  const canEdit = !!section?.polyline?.length;
  useEffect(() => {
    if (!toolActive) {
      editing.current = false;
      return;
    }
    if (isTrimming) {
      editing.current = true;
      return;
    }
    if (editing.current || !canEdit) {
      editing.current = false;
      leaveTool();
      return;
    }
    startTrim();
  }, [toolActive, isTrimming, canEdit, startTrim, leaveTool]);

  const { width, height } = sheetWindow;
  const sides = mapSheetCoveredSides({ width, height }, I18nManager.isRTL);
  const insets = useSafeAreaInsets();
  const headerBottom = useHeroHeaderBottom();
  const [toolBarHeight, setToolBarHeight] = useState(0);
  const onToolBarLayout = useCallback(
    (event: LayoutChangeEvent) => setToolBarHeight(event.nativeEvent.layout.height),
    []
  );
  const coveredBottom = isTrimming
    ? toolBarHeight
    : mapSheetCoveredHeight(Platform.OS, Platform.Version, sheetWindow, stop);

  // The selection's range indexes the activity's own track, which the map holds only the
  // section's pass of, so the whole pass of the effort is framed.
  const focusCameraFor = useMemo(() => {
    if (selectedEffortId === null) return undefined;
    const pass = allActivityTraces?.[selectedEffortId];
    if (!pass) return undefined;
    const points = pass.map((p): LngLat => [p.lng, p.lat]);
    return (cover: MapSideCover) =>
      selectionCameraSpec(
        { kind: 'effort', id: selectedEffortId },
        points,
        focusFitInset(Platform.OS, Platform.Version, sheetWindow, cover)
      );
  }, [selectedEffortId, allActivityTraces, sheetWindow]);

  const trimPointCount = trim.effectivePointCount || section?.polyline?.length || 0;
  const trimRange = useMemo(
    () => (isTrimming ? { start: trim.trimStart, end: trim.trimEnd } : null),
    [isTrimming, trim.trimStart, trim.trimEnd]
  );

  return (
    <View
      testID="section-detail-map"
      style={styles.fill}
      pointerEvents={inSlot ? 'box-none' : 'auto'}
    >
      {section && (mapReady || slotLive) ? (
        <SectionMapView
          onContextPress={handleContextPress}
          section={section}
          imagerySharp={detail?.imagerySharp}
          sportType={sport}
          height={height}
          interactive
          shadowTrack={shadowTrack}
          afterTrack={afterTrack}
          changeDate={changeDate}
          focusFrame={focusFrame}
          highlightedActivityId={drawnActivityId}
          highlightedLapPoints={attempt.lapPoints}
          highlightedActivityDate={attempt.date}
          pageActivityId={pageActivityId}
          deltaLine={deltaLine}
          shownDirection={shownDirection}
          onEffortPress={pickEffort}
          focusSeq={focusSeq}
          focusCameraFor={focusCameraFor}
          scrubDistanceM={scrubDistanceM}
          allActivityTraces={allActivityTraces}
          trimRange={trimRange}
          extensionTrack={isTrimming ? trim.trackPoints : null}
          headerBottom={headerBottom}
          coveredBottom={coveredBottom}
          coveredLeft={sides.left}
          coveredRight={sides.right}
          coveredBottomRadius={isTrimming ? 0 : mapSheetCoveredCorner(coveredBottom)}
        />
      ) : slotLive ? null : (
        <SkeletonGroup testID="section-map-skeleton" style={styles.fill}>
          <Shimmer width="100%" height={height} borderRadius={0} />
        </SkeletonGroup>
      )}
      {isTrimming ? (
        <SectionTrimToolBar
          pointCount={trimPointCount}
          startIndex={trim.trimStart}
          endIndex={trim.trimEnd}
          storedStartIndex={trim.storedStartIndex}
          storedEndIndex={trim.storedEndIndex}
          trimmedDistance={trim.trimmedDistance}
          isSaving={trim.isSaving}
          canReset={trim.canReset}
          onConfirm={trim.confirmTrim}
          onCancel={trim.cancelTrim}
          onReset={trim.resetBounds}
          bottomInset={insets.bottom}
          onLayout={onToolBarLayout}
        >
          <SectionTrimOverlay
            pointCount={trimPointCount}
            startIndex={trim.trimStart}
            endIndex={trim.trimEnd}
            storedStartIndex={trim.storedStartIndex}
            storedEndIndex={trim.storedEndIndex}
            onStartChange={trim.setTrimStart}
            onEndChange={trim.setTrimEnd}
          />
        </SectionTrimToolBar>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
