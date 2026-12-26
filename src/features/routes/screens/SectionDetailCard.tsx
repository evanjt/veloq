/**
 * A section's card in its map sheet: the name, the date line and one line of numbers at Peek,
 * then the performance panel under its sport and range row and the best efforts beside it. The
 * map the sheet sits over draws the section, and reads what the card picks (the attempt, the
 * sport on show, the line the delta plot colours, the direction the chart is on) from the host's
 * entry, so a scrub renders the map and not the card. Editing the bounds is a tool on that map,
 * which the card enters and the map runs while the sheet is away.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { useFocusEffect, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { FLOW_SECTION_OPEN, completeFlowAfterFrame } from '@/shared/debug/flowTiming';
import { DetailFallback } from '../components';
import {
  DirectionLines,
  SectionBestEfforts,
  SectionContentArea,
  SectionDebugPanel,
  SectionEfficiencyCard,
  SectionEnds,
  SectionHeader,
  SectionOverflowMenu,
  SectionWaitingNotice,
  sectionDetailStyles as styles,
  sectionHeroName,
  sectionStreamsState,
} from '../components/section';
import type { ComparedBlocks } from '@/shared/format/efficiencyBlocks';
import { attemptBasis } from '../lib/attemptBasis';
import { useRouteSettings } from '../stores/RouteSettingsStore';
import { useSectionActions } from '../hooks/useSectionActions';
import { useSectionChartData, useSectionChartDataEnriched } from '../hooks';
import { useSectionDetailData, useSectionDetailPerformance } from '../hooks/useSectionDetailData';
import { useSectionDataRefresh } from '../hooks/useSectionDataRefresh';
import { useSectionUIState } from '../hooks/useSectionUIState';
import { useSectionMergeFlow } from '../hooks/useSectionMergeFlow';
import { useSectionLedger } from '../hooks/useSectionLedger';
import {
  EMPTY_PERFORMANCE_VIEW,
  toPerformanceRecord,
  toPerformanceView,
  useSectionTimeStreamSync,
} from '../hooks/useSectionPerformances';
import { RANGE_DAYS } from '../constants';
import { hasPartialExclusion } from '../hooks/useSectionLaps';
import { isSportOffered, sportCountFor, sportMenuOptions } from '../lib/sectionSport';
import { rescanRefusalKey } from '../lib/rescanRefusal';
import { isSectionRetired, portionActivityIds } from '../lib/sectionFacts';
import { blockSide, effortsSide, hiddenCount } from '../lib/sectionLayout';
import { bestEffortRows } from '../lib/sectionBestEfforts';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { sectionActionChips } from '../lib/sectionActionChips';
import { detailCardWriter, useCardAttempt, useCardShownDirection } from '../lib/detailCardState';
import { useDebugStore } from '@/features/settings';
import { useTheme } from '@/shared/app';
import { openExportSheet } from '@/shared/app/exportSheet';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { useMapSheetCardAddress, useMapSheetHostHeader } from '@/shared/app/MapSheetHost';
import { pushHostCard } from '@/shared/app/mapSheetHost';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import {
  MAP_SHEET_HALF_STOP,
  useMapSheetStopActions,
  useMapSheetToolActive,
} from '@/shared/app/mapSheetStop';
import type { ChartDirection } from '@/features/routes/lib/scatterData';
import type { ShowAttemptRequest } from '@/features/routes/components/section/PerformanceChartPanel';
import { heroChrome, overMapHeaderOptions } from '@/shared/app/screenHeaders';
import { focusOnMap } from '@/shared/app/mapSelection';
import { returnTo } from '@/shared/app/navigation';
import { sectionOpenRange } from '@/shared/app/sectionOrigin';
import { useReadRetry } from '@/shared/native/useEngineSubscription';
import { useFFITimer } from '@/shared/debug/useFFITimer';
import { Button, EmptyState, ErrorState, Txt, useBottomClearance } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';
import { type MaterialIconName } from '@/shared/activity/activityUtils';
import { colors, darkColors, iconSize, spacing, themePalette } from '@/theme';
import type {
  FfiSectionChartPoint,
  FfiSectionSportCount,
  FfiAttemptHistograms,
  FfiSectionTrendCurves,
} from 'veloqrs';

const EMPTY_SPORT_COUNTS: FfiSectionSportCount[] = [];
const EMPTY_EXCLUDED_POINTS: FfiSectionChartPoint[] = [];

/** Until the lap times are read there is no trend to draw. */
const NO_TREND_CURVES: FfiSectionTrendCurves = {};
const NO_HISTOGRAMS: FfiAttemptHistograms = {};

interface SectionDetailCardProps {
  /** The section's id. */
  id: string;
  /** The activity the section was opened from, which the chart and the map key mark. */
  activityId?: string | undefined;
  /** What the section was opened from, when that sets the window it opens on. */
  origin?: string | undefined;
  /** The two blocks of efforts the insight card compared, marked on the heart rate chart. */
  compared?: ComparedBlocks | undefined;
}

function SectionDetailCardContent({
  id,
  activityId: navActivityId,
  origin,
  compared,
}: SectionDetailCardProps) {
  // Performance timing
  const perfEndRef = useRef<(() => void) | null>(null);
  perfEndRef.current = logScreenRender('SectionDetailScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const bottomClearance = useBottomClearance();
  const pageScroll = usePagerPageScrollProps();
  const { hostKey, index: cardIndex } = useMapSheetCardAddress('section', id);
  const card = useMemo(() => detailCardWriter(hostKey, cardIndex), [hostKey, cardIndex]);
  const { enterTool, request: requestStop } = useMapSheetStopActions(hostKey);
  const toolActive = useMapSheetToolActive(hostKey);
  const openDetail = useOpenDetail();

  // Everything the card can paint before its time streams land, in one call.
  const [sectionRefreshTick, setSectionRefreshTick] = useState(0);
  const bumpSectionRefresh = useCallback(() => setSectionRefreshTick((k) => k + 1), []);
  const hasFocused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (hasFocused.current) bumpSectionRefresh();
      hasFocused.current = true;
    }, [bumpSectionRefresh])
  );
  const {
    data: detail,
    status: detailStatus,
    retirement,
    ledger: ledgerBundle,
  } = useSectionDetailData(id, sectionRefreshTick);

  const debugEnabled = useDebugStore((s) => s.enabled);
  const { getPageMetrics } = useFFITimer();

  // Nearby sections and merge candidates
  const mergeCandidates = detail?.mergeCandidates ?? [];

  const { sectionTimeRange, setSectionTimeRange, selectedSportType, setSelectedSportType } =
    useSectionUIState(sectionOpenRange(origin));

  const { section, sectionRefreshKey, handleTrimRefresh } = useSectionDataRefresh(detail?.section);
  const isCustomSection = section?.sectionType === 'custom';
  const startMerge = useSectionMergeFlow({ section, candidates: mergeCandidates });

  // Renames and exclusions invalidate the bundle as well as the hook's own key, so both move
  // together.
  const handleSectionRefresh = useCallback(() => {
    handleTrimRefresh();
    bumpSectionRefresh();
  }, [handleTrimRefresh, bumpSectionRefresh]);

  // Disabled state from section data
  const isSectionDisabled = isSectionRetired(section);

  // The ledger: stored versions and the pin. Only the count of changes is read here; the history
  // card reads the rows.
  const ledger = useSectionLedger(id, ledgerBundle);
  const historyCount = detail?.historyCount ?? 0;
  // Letting go of the pin from the line that says what it holds back.
  const unpinHeld = useCallback(() => {
    if (ledger.isReverting) return;
    if (ledger.unpin()) handleSectionRefresh();
  }, [ledger, handleSectionRefresh]);

  // Section CRUD actions (rename, delete, toggle disable, exclude/include,
  // reference activity, rematch) - extracted into a hook for clarity.
  const {
    customName,
    effectiveReferenceId,
    showExcluded,
    isRematching,
    isRematchHeld,
    rescanRefusal,
    handleSaveName,
    handleDeleteSection,
    handleSetAsReference,
    handleToggleDisable,
    handleExcludeActivity,
    handleIncludeActivity,
    handleToggleShowExcluded,
    handleRematchActivities,
    handleAcceptSection,
    handleUnflagLift,
  } = useSectionActions({
    id,
    isCustomId: isCustomSection,
    section,
    isSectionDisabled,
    onSectionRefresh: handleSectionRefresh,
    sectionRefreshKey,
    preComputedExcludedActivityIds: detail?.excludedActivityIds,
  });
  const refusalKey = rescanRefusalKey(rescanRefusal);

  // Section times come from activity streams, so wait for the gap the bundle
  // reported to close before reading the records.
  const sectionActivityIds = useMemo(() => portionActivityIds(section), [section]);
  const streamSync = useSectionTimeStreamSync(sectionActivityIds, detail?.missingTimeStreamIds);
  const streamsReady = streamSync.ready;
  const streams = sectionStreamsState(streamSync);

  // Second call: everything that needs lap times. With no chip picked, the
  // engine answers for the sport with the most outings and says which.
  const [performanceAttempt, retryPerformance] = useReadRetry();
  const { data: performance, error: performanceReadError } = useSectionDetailPerformance(
    id,
    RANGE_DAYS[sectionTimeRange],
    selectedSportType,
    streamsReady,
    performanceAttempt,
    navActivityId
  );
  if (
    performance &&
    selectedSportType &&
    !isSportOffered(selectedSportType, performance.sportCounts)
  ) {
    setSelectedSportType(undefined);
  }
  // A pressed PR asks the chart for its ride. A record older than the range is not plotted, so
  // the range widens to all time before the chart can select it, and the sheet comes to Half so
  // the attempt's card is on screen.
  const [showAttempt, setShowAttempt] = useState<ShowAttemptRequest | null>(null);
  const showRecordRide = (activityId: string, direction: ChartDirection, lapId?: string) => {
    const plotted = performance?.chartData.points.some((point) => point.activityId === activityId);
    if (!plotted) setSectionTimeRange('all');
    setShowAttempt((last) => ({ activityId, direction, lapId, nonce: (last?.nonce ?? 0) + 1 }));
    requestStop(MAP_SHEET_HALF_STOP);
  };
  // The open is timed to the frame that draws the visits, which the
  // performance read carries, not to the mount that shows the header alone.
  const visitsRead = performance != null;
  useEffect(() => {
    if (visitsRead) completeFlowAfterFrame(FLOW_SECTION_OPEN);
  }, [visitsRead]);
  const effectiveSportType = performance?.sportType ?? selectedSportType;
  const sportCounts = performance?.sportCounts ?? EMPTY_SPORT_COUNTS;
  const sportOptions = useMemo(() => sportMenuOptions(sportCounts), [sportCounts]);
  // The best efforts of the direction the chart is on, with the selected effort pinned when it
  // ranks below them.
  const cardAttempt = useCardAttempt(hostKey);
  const shownDirection = useCardShownDirection(hostKey);
  const bestEffortList = useMemo(() => {
    const efforts = performance?.bestEfforts;
    const direction: ChartDirection =
      shownDirection ?? (efforts && efforts.forward.length === 0 ? 'reverse' : 'forward');
    const list = efforts?.[direction] ?? [];
    return {
      direction,
      rows: bestEffortRows(
        list,
        cardAttempt.activityId === null ? null : { activityId: cardAttempt.activityId },
        performance?.chartData.points ?? [],
        direction
      ),
      count: performance?.progress[direction]?.effortCount ?? list.length,
    };
  }, [performance, shownDirection, cardAttempt.activityId]);
  const openAllEfforts = useCallback(
    () =>
      openDetail({
        kind: 'section-calendar',
        id,
        params: { range: sectionTimeRange, sport: effectiveSportType ?? '' },
      }),
    [openDetail, id, sectionTimeRange, effectiveSportType]
  );
  // The laps, opened at one activity when the athlete came from its attempt.
  const openLaps = useCallback(
    (activityId?: string) =>
      openDetail({
        kind: 'section-laps',
        id,
        params: { range: sectionTimeRange, sport: effectiveSportType ?? '', activityId },
      }),
    [openDetail, id, sectionTimeRange, effectiveSportType]
  );

  // The sport on screen styles the map as well as the card.
  useEffect(() => {
    card.setSport(effectiveSportType);
  }, [card, effectiveSportType]);

  const { bestForwardRecord, bestReverseRecord, forwardStats, reverseStats } = useMemo(
    () => (performance ? toPerformanceView(performance.performances) : EMPTY_PERFORMANCE_VIEW),
    [performance]
  );

  // Every lap of the sport, the excluded ones flagged, for the lap list and
  // its undo.
  const lapRecords = useMemo(
    () => (performance ? performance.lapRecords.map(toPerformanceRecord) : []),
    [performance]
  );
  // The laps each activity crossed the section with, which its attempt offers to open.
  const lapCounts = useMemo(
    () => new Map(lapRecords.map((record) => [record.activityId, record.laps.length])),
    [lapRecords]
  );

  const { chartData, firstActivityDate, lastActivityDate } = useSectionChartData({
    preComputedChart: performance?.chartData ?? null,
    lapCounts,
  });

  const excludedPoints = performance?.excludedPoints ?? EMPTY_EXCLUDED_POINTS;
  const { combinedChartData } = useSectionChartDataEnriched({
    chartData,
    showExcluded,
    excludedPoints,
    preComputedCalendarSummary: performance?.calendarSummary ?? null,
    bestForwardRecord,
    bestReverseRecord,
  });

  // The count the sport dropdown shows for the sport on screen, so the header
  // and the dropdown never count different things. Absent until the lap times
  // are read.
  const traversalCount = performance
    ? (sportCountFor(sportCounts, effectiveSportType) ?? chartData.length)
    : undefined;

  const partlyExcluded = useMemo(() => hasPartialExclusion(lapRecords), [lapRecords]);

  // An activity still missing its stream could hold a faster effort, so a best
  // read without it is shown as a best and never as the record.
  const recordsSettled = streamSync.outstanding === 0;
  const bestForwardIsRecord = recordsSettled && (performance?.bestForwardIsRecord ?? false);
  const bestReverseIsRecord = recordsSettled && (performance?.bestReverseIsRecord ?? false);

  const heroTitle = section ? sectionHeroName(section, customName) : undefined;

  // The bounds are edited on the map, so a section with no line to edit offers nothing to start.
  const canEditBounds = !!section?.polyline?.length;
  const startTrim = canEditBounds ? enterTool : undefined;
  // The page is a sheet over the map, so it is popped: a plain tab navigation leaves it up on iOS,
  // covering the popup the link opens.
  const openInMap = useCallback(
    () => returnTo({ pathname: '/map', params: { section: id } }),
    [id]
  );
  // Show on map keeps the page and lowers its sheet to Peek over the section's own line.
  const showOnMap = useCallback(
    () => focusOnMap(hostKey, cardIndex, { kind: 'section', id }),
    [hostKey, cardIndex, id]
  );

  // The header floats over the map the sheet leaves, named after the section. Its overflow menu
  // holds the section's actions, Show on map first, then Edit bounds, then History and Export.
  const sectionType = section?.sectionType;
  const hasLine = !!section?.polyline?.length;
  // The header renders outside the card's context, so the history card is pushed to this card's
  // host by its key, as Show on map is.
  const openHistory = useCallback(
    () => pushHostCard(hostKey, { kind: 'section-history', id }),
    [hostKey, id]
  );
  const openExport = useCallback(
    () => openExportSheet({ subject: 'section', id, sport: effectiveSportType }),
    [id, effectiveSportType]
  );
  const bundleBlocks = detail?.blocks;
  const layoutBlocks = bundleBlocks;
  const editLayout = useMemo(() => {
    if (!layoutBlocks) return undefined;
    return () => {
      void openLayoutSheet({
        screen: 'section',
        title: t('layout.editTitle'),
        blocks: layoutBlocks,
        labels: layoutBlockLabels('section', t),
      }).then((changed) => {
        if (changed) bumpSectionRefresh();
      });
    };
  }, [layoutBlocks, t, bumpSectionRefresh]);
  const keepOffered =
    section !== null &&
    section !== undefined &&
    sectionActionChips({
      sectionType: section.sectionType,
      isUserDefined: section.isUserDefined === true,
      pinnedVersion: ledger.pinnedVersion,
    }).accept === 'offer';
  const headerOptions = useMemo(() => {
    // While Edit bounds runs the header names the tool and offers no menu: the tool's own bar is
    // the one way out, and back is its Cancel.
    if (toolActive) {
      return {
        ...overMapHeaderOptions({ title: t('sections.editBounds'), isDark }),
        headerRight: () => null,
      };
    }
    const options = overMapHeaderOptions({ title: heroTitle, isDark });
    if (sectionType === undefined) return { ...options, headerRight: () => null };
    return {
      ...options,
      headerRight: () => (
        <SectionOverflowMenu
          sectionType={sectionType}
          isSectionDisabled={isSectionDisabled}
          isRematching={isRematching}
          isRematchHeld={isRematchHeld}
          onDelete={handleDeleteSection}
          onToggleDisable={handleToggleDisable}
          onRematch={handleRematchActivities}
          onShowOnMap={showOnMap}
          onOpenInMap={openInMap}
          onEditBounds={startTrim}
          onKeep={keepOffered ? handleAcceptSection : undefined}
          onOpenHistory={openHistory}
          historyCount={historyCount}
          onOpenExport={hasLine ? openExport : undefined}
          onEditLayout={editLayout}
          tint={options.headerTintColor}
          chip={heroChrome({ ground: 'map', scrolledPastHero: false, isDark }).controlGround}
        />
      ),
    };
  }, [
    toolActive,
    t,
    heroTitle,
    isDark,
    sectionType,
    isSectionDisabled,
    isRematching,
    isRematchHeld,
    handleDeleteSection,
    handleToggleDisable,
    handleRematchActivities,
    showOnMap,
    openInMap,
    openHistory,
    openExport,
    hasLine,
    historyCount,
    editLayout,
    startTrim,
    keepOffered,
    handleAcceptSection,
  ]);
  useMapSheetHostHeader(headerOptions);

  if (!section) {
    return (
      <DetailFallback
        isDark={isDark}
        status={detailStatus}
        onRetry={bumpSectionRefresh}
        notFoundMessage={t('sections.sectionNotFound')}
        peek="section"
        retired={
          retirement
            ? {
                title: t(`sectionHistory.kind_${retirement.kind}` as never),
                linkLabel: retirement.into
                  ? t('sectionHistory.retiredInto', {
                      name: retirement.intoName ?? retirement.into,
                    })
                  : undefined,
                onOpenLink: retirement.into
                  ? () => router.replace(`/section/${retirement.into}`)
                  : undefined,
                onOpenHistory: openHistory,
              }
            : undefined
        }
      />
    );
  }

  const activityColor = palette.actionPrimary;
  const iconName: MaterialIconName = 'road-variant';
  const chips = sectionActionChips({
    sectionType: section.sectionType,
    isUserDefined: section.isUserDefined === true,
    pinnedVersion: ledger.pinnedVersion,
  });
  const effortsPlace = effortsSide(layoutBlocks ?? []);
  // The efficiency card is listed only while its switch is on, so a side here means it shows.
  const efficiencySide = blockSide(layoutBlocks ?? [], 'efficiency');
  const effortsBlock =
    effortsPlace !== null && bestEffortList.rows.length > 0 ? (
      <SectionBestEfforts
        rows={bestEffortList.rows}
        basis={attemptBasis(effectiveSportType, false)}
        selectedActivityId={cardAttempt.activityId}
        effortCount={bestEffortList.count}
        onSelect={(activityId, lapId) =>
          showRecordRide(activityId, bestEffortList.direction, lapId)
        }
        onOpenAll={openAllEfforts}
      />
    ) : null;
  // The best efforts, then the efficiency card under them, on the side the layout puts each.
  const chartSideBlocks = (side: 'above' | 'below') => (
    <>
      {effortsPlace === side ? effortsBlock : null}
      {efficiencySide === side ? (
        <SectionEfficiencyCard
          trend={performance?.efficiencyTrend}
          isDark={isDark}
          compared={compared}
        />
      ) : null}
    </>
  );
  const hidden = hiddenCount(layoutBlocks ?? []);
  return (
    <View testID="section-detail-screen" style={styles.scrollView}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: spacing.xl + bottomClearance }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        {...pageScroll}
      >
        <SectionHeader
          section={section}
          activityColor={activityColor}
          iconName={iconName}
          activityCount={traversalCount}
          scopeSport={effectiveSportType}
          sportsOffered={sportCounts.length}
          scopeRange={sectionTimeRange}
          firstDate={firstActivityDate}
          lastDate={lastActivityDate}
          chips={chips}
          partlyExcluded={partlyExcluded}
          customName={customName}
          onUnflagLift={handleUnflagLift}
          onSaveName={handleSaveName}
        />

        {performanceReadError !== undefined ? (
          <ErrorState
            variant="inline"
            error={performanceReadError}
            onRetry={retryPerformance}
            testID="section-performance-failure"
            style={styles.readFailure}
          />
        ) : null}

        {refusalKey !== null && (
          <View style={styles.rescanRefusal} testID="rescan-refused">
            <Icon
              name="information-outline"
              size={iconSize.xs}
              color={isDark ? darkColors.textSecondary : colors.textSecondary}
            />
            <Txt role="caption" tone="secondary">
              {t(refusalKey)}
            </Txt>
          </View>
        )}

        <SectionWaitingNotice
          waiting={detail?.waiting}
          onUnpin={ledger.pinnedVersion != null ? unpinHeld : undefined}
        />

        <SectionContentArea
          performance={{
            isDark,
            sportType: effectiveSportType,
            chartData: combinedChartData,
            trendCurves: performance?.trendCurves ?? NO_TREND_CURVES,
            histograms: performance?.histograms ?? NO_HISTOGRAMS,
            gradeAdjusted: performance?.gradeAdjusted,
            gradeAdjustedWithheld: performance?.gradeAdjustedWithheld,
            scatterFocus: performance?.scatterFocus,
            recordProgression: performance?.recordProgression,
            progress: performance?.progress,
            curves: performance?.curves,
            onDeltaLineChange: card.setDeltaLine,
            onShownDirectionChange: card.setShownDirection,
            onScrubDistanceChange: card.setScrubDistance,
            forwardStats,
            reverseStats,
            bestForwardRecord,
            bestReverseRecord,
            bestForwardIsRecord,
            bestReverseIsRecord,
            recordsSettled,
            highlightedActivityId: navActivityId,
            showAttempt,
            onShowAttemptDone: () => setShowAttempt(null),
            referenceActivityId: effectiveReferenceId,
            showExcluded,
            excludedCount: excludedPoints.length,
            sectionTimeRange,
            onActivitySelect: card.selectAttempt,
            onExcludeActivity: handleExcludeActivity,
            onIncludeActivity: handleIncludeActivity,
            onOpenLaps: openLaps,
            onSetAsReference: handleSetAsReference,
            onToggleShowExcluded: handleToggleShowExcluded,
            onTimeRangeChange: setSectionTimeRange,
            streams,
            sportOptions,
            onSelectSport: setSelectedSportType,
          }}
          isSectionDisabled={isSectionDisabled}
          mergeCandidates={mergeCandidates}
          onToggleDisable={handleToggleDisable}
          onMergePress={startMerge}
          ends={<SectionEnds start={detail?.startReason} end={detail?.endReason} />}
          above={chartSideBlocks('above')}
        >
          <DirectionLines
            forwardLine={performance?.forwardLine}
            reverseLine={performance?.reverseLine}
            basis={attemptBasis(effectiveSportType, false)}
            onShowRecord={showRecordRide}
          />
          {chartSideBlocks('below')}
          {hidden > 0 && editLayout ? (
            <Button
              testID="section-layout-hidden"
              label={t('layout.hiddenEdit', { count: hidden })}
              variant="ghost"
              size="sm"
              onPress={editLayout}
              style={styles.hiddenBlocks}
            />
          ) : null}
        </SectionContentArea>

        <View style={styles.listFooterContainer}>
          {debugEnabled ? (
            <SectionDebugPanel section={section} pageMetrics={getPageMetrics()} isDark={isDark} />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const disabledStyles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center' },
});

/** Sections are stored while route matching is off, and none of them opens. */
export function SectionDetailCard(props: SectionDetailCardProps) {
  const { t } = useTranslation();
  const matchingEnabled = useRouteSettings((s) => s.settings.enabled);
  if (matchingEnabled) return <SectionDetailCardContent {...props} />;
  return (
    <View testID="section-detail-disabled" style={disabledStyles.container}>
      <EmptyState
        icon="map-marker-off-outline"
        title={t('insights.routesDisabledLine1')}
        description={t('insights.routesDisabledDescription')}
        actionLabel={t('insights.routesDisabledLine2')}
        onAction={() => useRouteSettings.getState().setEnabled(true)}
      />
    </View>
  );
}
