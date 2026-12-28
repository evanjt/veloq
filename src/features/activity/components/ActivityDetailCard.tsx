/**
 * An activity's card: in its map sheet the name, the date line and the distance, moving time and
 * climbing at Peek, then the tab strip and its pages. The description closes the charts page, below
 * the chart, so it scrolls with the charts. The map the sheet sits over draws the track, and reads
 * what the card shares (the tab on show, the chart's scrub point, the section a row highlights)
 * from the host's entry.
 *
 * An activity with no track has no map to sit over, so the same card is drawn as a plain screen
 * instead (`variant="screen"`): the strength diagrams or the summary strip under the header, then
 * the tabs, with the description below the chart on the charts page.
 *
 * The strip stays above the pages at every stop and only a page scrolls, so a drag on a page
 * scrolls it and the sheet takes the drag once the page is at its top edge.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { heatmap, settings } from 'veloqrs';
import { router } from 'expo-router';
import type { RouteGroup as NativeRouteGroup, Section as NativeSection } from 'veloqrs';

import {
  BodyNotDownloaded,
  ComponentErrorBoundary,
  ErrorState,
  ExpandableText,
  PressTarget,
  Spinner,
  type SwipeableTab,
  SwipeableTabs,
} from '@/shared/ui';
import { sheetScrollProps } from '@/shared/ui/SheetScrollView';
import { HeroScrollContext } from '@/shared/ui/heroScroll';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { strengthHeroLayout, STRENGTH_HERO_SCALE } from '@/features/strength/light';
import { useHeroHeaderBottom } from '@/shared/ui/useHeroHeaderBottom';
import { LARGE_TEXT_PINNED_FRACTION, useLargeText } from '@/shared/ui/useLargeText';
import { useMetricSystem, useTheme } from '@/shared/app';
import { useAthlete } from '@/shared/app/useAthlete';
import { useCacheDays } from '@/shared/app/useCacheDays';
import { useMapSheetCardAddress, useMapSheetHostHeader } from '@/shared/app/MapSheetHost';
import { useMapSheetStop } from '@/shared/app/mapSheetStop';
import { openExportSheet } from '@/shared/app/exportSheet';
import { heroChrome, noHeroHeaderOptions, overMapHeaderOptions } from '@/shared/app/screenHeaders';
import { waitEnded } from '@/shared/native/engineBodies';
import { toActivityType } from '@/types';
import {
  useCustomSections,
  useRouteMatch,
  useRouteSettings,
  useSectionMatches,
} from '@/features/routes';
import { ActivityAbsenceNotice } from './ActivityAbsenceNotice';
import { useWeekPlanActions, weekOf } from '@/features/fitness';
import { formatLocalDate } from '@/shared/time/localDay';
import { useWellnessForDate } from '@/features/wellness';
import { useDebugStore } from '@/features/settings';
import { MuscleGroupView, useExerciseSets } from '@/features/strength';
import { colors, darkColors, spacing, stroke, typography } from '@/theme';
import {
  useActivity,
  useActivityDetailStreams,
  useActivityIntervals,
  useActivitySectionHighlights,
} from '../hooks';
import { useActivityDetailData } from '../hooks/useActivityDetailData';
import { useRetryActivitySync } from '../hooks/useRetryActivitySync';
import { useOpenOnIntervals } from '../hooks/useOpenOnIntervals';
import { ActivitySyncFailureNotice } from './ActivitySyncFailure';
import { ActivityLostPartsNotice } from './ActivityLostParts';
import { ActivityHeldBackNotice } from './ActivityHeldBack';
import { activityHeroStats } from '../lib/activityHeroStats';
import {
  activityCardWriter,
  initialActivityTab,
  keptActivityTab,
  useCardFocusRoutes,
  useCardFocusSection,
  type ActivityTab,
} from '../lib/activityCardState';
import { activityExportAvailability } from '../lib/activityExportAvailability';
import { ACTIVITY_LAYOUT_SCREEN, editableActivityBlocks } from '../lib/activityLayout';
import { CHART_CONFIGS, chartConfigsFor } from '../lib/chartConfig';
import type { SectionsSummaryCounts } from '../lib/sectionsSummaryParts';
import { isActivityEdited, openActivityEditSheet } from '../lib/activityEdit';
import { openActivityLabelsSheet } from '../lib/activityLabels';
import { ActivityLabelRow } from './ActivityLabelRow';
import { ActivityPlanRow, ActivityPlanStay } from './ActivityPlanRow';
import { ActivityChartsSection } from './ActivityChartsSection';
import { ActivityOverflowMenu } from './ActivityOverflowMenu';
import { useActivityLayoutEditor } from '../hooks/useActivityLayoutEditor';
import { ActivityDetailReadFailed } from './ActivityDetailReadFailed';
import { ActivityRoutesSection } from './ActivityRoutesSection';
import { ActivitySectionsSection } from './ActivitySectionsSection';
import { ActivityPeek } from './ActivityPeek';
import { ActivitySummaryStrip } from './ActivitySummaryStrip';
import { showsPoolLengthsTab } from './PoolLengthsTable';
import { ActivityExercisesPage, ActivityLengthsPage } from './ActivityDetailTabPages';

/** Stable empty list so the custom-sections hook keeps skipping its own read. */
const NO_LABELS: readonly string[] = [];
const NO_CUSTOM_SECTIONS: NativeSection[] = [];
const NO_ROUTE_GROUPS: NativeRouteGroup[] = [];

export interface ActivityDetailCardProps {
  /** The activity's id. */
  id: string;
  /** The tab the card opens on, as a link names it. */
  tab?: string | undefined;
  /** In the map sheet, or a plain screen for an activity with no track. */
  variant?: 'sheet' | 'screen';
  /** The route's opening transition has ended, which the charts wait on before their heavy work. */
  transitionSettled?: boolean;
}

export function ActivityDetailCard({
  id,
  tab,
  variant = 'sheet',
  transitionSettled = true,
}: ActivityDetailCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const debugEnabled = useDebugStore((s) => s.enabled);
  const largeText = useLargeText();
  const { height: windowHeight } = useWindowDimensions();
  const heroHeaderBottom = useHeroHeaderBottom();
  // The page on show writes its scroll offset here and the strength hero collapses with it.
  const heroScroll = useSharedValue(0);
  const heroLayout = strengthHeroLayout({
    windowHeight,
    headerBottom: heroHeaderBottom,
    scale: STRENGTH_HERO_SCALE,
  });
  const writeHeroScroll = useCallback(
    (offset: number) => {
      heroScroll.set(offset);
    },
    [heroScroll]
  );
  const heroCollapseStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, heroScroll.value / heroLayout.collapseRange));
    return { height: heroLayout.restHeight * (1 - progress), overflow: 'hidden' };
  });
  const inSheet = variant === 'sheet';
  const { hostKey, index: cardIndex } = useMapSheetCardAddress('activity', id);
  const card = useMemo(() => activityCardWriter(hostKey, cardIndex), [hostKey, cardIndex]);

  const {
    data: activity,
    absence,
    isLoading,
    error,
    refetch,
    bodyStatus,
    retryBody,
  } = useActivity(id);
  const {
    data: streams,
    isLoading: streamsLoading,
    isDownloaded: streamsDownloaded,
    bodyStatus: streamsStatus,
    retryBody: retryStreams,
    coordinates,
  } = useActivityDetailStreams(id);

  // One engine call covering route match, section matches, encounters,
  // highlights, overlays and engine counts.
  const { data: detail, error: detailError, refresh: refreshDetail } = useActivityDetailData(id);
  useEffect(() => {
    card.setDetail(id, detail);
  }, [card, id, detail]);
  const { retry: retrySync } = useRetryActivitySync(id, refreshDetail);
  const detailReadFailed = !detail && detailError !== undefined;

  const activityDate = activity?.startDateLocal?.split('T')[0];
  const { data: activityWellness } = useWellnessForDate(activityDate);

  // The tab the reader chose outlives a presentation of the sheet, so a stop move that mounts the
  // card again gives it back. Until a choice is made the tab comes from the link and the sport,
  // and the sport is not known until the activity has loaded.
  const [chosenTab, setChosenTab] = useState<ActivityTab | undefined>(() =>
    keptActivityTab(hostKey, cardIndex)
  );

  const {
    data: intervalsData,
    outcome: intervalsOutcome,
    bodyStatus: intervalsStatus,
    retryBody: retryIntervals,
  } = useActivityIntervals(id);

  // A chart scrub is the map's to draw, so the card hands the point over.
  const handlePointSelect = useCallback(
    (index: number | null) => card.setHighlightIndex(index),
    [card]
  );
  // Whether a chart is being scrubbed, which holds the page's scroll still.
  const [chartInteracting, setChartInteracting] = useState(false);

  // Drawing a section is a tool on the map, which the stop store runs.
  const { toolActive: sectionCreationMode, enterTool } = useMapSheetStop(hostKey);

  // The batch owns the custom sections here, empty until it lands, so the hook
  // never opens a read of its own on this screen.
  const { removeSection, sections: customMatchedSections } = useCustomSections({
    preComputedSections: detail?.customSections ?? NO_CUSTOM_SECTIONS,
  });

  // The section a long press holds highlighted, which the map draws over the rest.
  const [highlightedSectionId, setHighlightedSectionId] = useState<string | null>(null);
  useEffect(() => {
    card.setHighlightedSectionId(highlightedSectionId);
  }, [card, highlightedSectionId]);

  const cacheDays = useCacheDays(detail?.activityCount);
  const { routeGroup: matchedRoute } = useRouteMatch(id, detail?.routeGroups ?? NO_ROUTE_GROUPS);

  // The route result the Routes page opens with, read from the highlight the feed card reads
  const activityIdsForHighlights = useMemo(() => (id ? [id] : []), [id]);
  const { routes: routeHighlightsMap, newGround: newGroundMap } = useActivitySectionHighlights(
    activityIdsForHighlights,
    detail?.highlights
  );
  const routeHighlight = id ? routeHighlightsMap.get(id) : undefined;
  const newGround = id ? newGroundMap.get(id) : undefined;

  const hasGpsData = coordinates.length > 0;
  const isRouteMatchingOn = useRouteSettings((s) => s.settings.enabled);
  const isStrength = activity?.sportType === 'WeightTraining';
  const activeTab = chosenTab ?? initialActivityTab(tab, isStrength);
  // The map reads the tab from the card's state, so the tab on show is written once the sport is
  // known, and not before: a strength session would otherwise be written as Charts first.
  const activityKnown = !!activity;
  useEffect(() => {
    if (activityKnown) card.setActiveTab(activeTab);
  }, [card, activityKnown, activeTab]);
  const { data: exerciseSets } = useExerciseSets(id, activity?.sportType ?? '');
  const { data: athlete } = useAthlete();
  const hasExercises = (exerciseSets?.length ?? 0) > 0;
  const poolSwim = detail?.poolSwim ?? null;
  const hasLengths = showsPoolLengthsTab(poolSwim);

  // Memoised so a re-render hands the hook the same bundle wrapper.
  const preComputedMatches = useMemo(
    () => ({
      sections: detail?.matchedSections ?? [],
      sectionCount: detail?.sectionCount ?? 0,
    }),
    [detail]
  );
  const { count: engineSectionCount } = useSectionMatches(id, preComputedMatches);

  // The engine returns encounters ordered by where each starts along this
  // activity's track, so the numbered rows follow it from start to finish.
  const encounters = useMemo(() => detail?.encounters ?? [], [detail]);
  // The engine counts the Sections tab's cards: a section crossed both ways is one.
  const sectionCardCount = detail?.sectionCardCount ?? 0;
  // The summary line's total is the tab's own card count, so it agrees with the rows and the badge.
  // The standings come from the same detail read's section counts, the feed chip's source.
  const sectionSummaryCounts = useMemo<SectionsSummaryCounts | null>(() => {
    if (!detail) return null;
    const standing = detail.highlights.sectionCounts.find((c) => c.activityId === id);
    return {
      total: sectionCardCount,
      prs: standing?.prs ?? 0,
      faster: standing?.faster ?? 0,
      slower: standing?.slower ?? 0,
      changeState: detail.changeState,
      changed: detail.changedSectionCount,
    };
  }, [detail, id, sectionCardCount]);

  const tabs = useMemo<SwipeableTab[]>(() => {
    const allTabs: SwipeableTab[] = [{ key: 'charts', label: t('activityDetail.tabs.charts') }];
    if (isStrength) {
      allTabs.push({
        key: 'exercises',
        label: t('activityDetail.tabs.exercises'),
      });
    }
    if (hasLengths) {
      allTabs.push({ key: 'lengths', label: t('activityDetail.tabs.lengths') });
    }
    if (hasGpsData && isRouteMatchingOn) {
      allTabs.push(
        { key: 'routes', label: t('activityDetail.tabs.route') },
        {
          key: 'sections',
          label: t('activityDetail.tabs.sections'),
          count: sectionCardCount,
        }
      );
    }
    return allTabs;
  }, [t, isStrength, hasLengths, hasGpsData, isRouteMatchingOn, sectionCardCount]);

  // The description sits below the chart on the charts page, where a long one scrolls with the
  // charts. The node is memoised because the charts section is, and a new node each render would
  // redraw it.
  const description = activity?.description;
  const descriptionBlock = useMemo(
    () =>
      description ? (
        <View
          style={[
            styles.descriptionContainer,
            !inSheet && styles.descriptionOnScreen,
            !inSheet && isDark && styles.descriptionOnScreenDark,
          ]}
        >
          <ExpandableText text={description} testID="activity-description" />
        </View>
      ) : null,
    [description, inSheet, isDark]
  );

  // A marker tap on the map opens the Sections tab on that section's row.
  const focusSectionId = useCardFocusSection(hostKey, cardIndex);
  const [focusTaken, setFocusTaken] = useState<string | null>(null);
  if (focusSectionId !== focusTaken) {
    setFocusTaken(focusSectionId);
    if (focusSectionId) setChosenTab('sections');
  }
  const handleSectionFocusHandled = useCallback(() => card.sectionShown(), [card]);
  // A tap on the matched route on the map opens the Routes tab.
  const focusRoutes = useCardFocusRoutes(hostKey, cardIndex);
  const [routesTaken, setRoutesTaken] = useState(false);
  if (focusRoutes !== routesTaken) {
    setRoutesTaken(focusRoutes);
    if (focusRoutes) setChosenTab('routes');
  }
  useEffect(() => {
    if (focusRoutes) card.routeShown();
  }, [card, focusRoutes]);

  const heatmapHidden = detail?.heatmapHidden ?? false;
  const handleToggleHeatmapHidden = useCallback(() => {
    if (heatmap.setActivityHeatmapHidden(id, !heatmapHidden)) refreshDetail();
  }, [id, heatmapHidden, refreshDetail]);

  const edits = detail?.edits;
  const handleEdit = useMemo(
    () =>
      edits
        ? () => {
            void openActivityEditSheet({
              activityId: id,
              edits,
              sourceKind: detail?.provenance,
            }).then((result) => {
              if (result.kind !== 'selected') return;
              refreshDetail();
              refetch();
            });
          }
        : undefined,
    [id, edits, detail?.provenance, refreshDetail, refetch]
  );

  const edited = edits !== undefined && isActivityEdited(edits);
  const editedNote = useMemo(
    () =>
      edited && handleEdit ? (
        <PressTarget
          testID="activity-edited-note"
          accessibilityRole="button"
          onPress={handleEdit}
          style={styles.editedNote}
        >
          <Text
            style={[
              styles.editedNoteText,
              { color: isDark ? darkColors.textSecondary : colors.textSecondary },
            ]}
          >
            {t('activityDetail.edit.editedBadge')}
          </Text>
        </PressTarget>
      ) : null,
    [edited, handleEdit, isDark, t]
  );
  const trailing = useMemo(
    () =>
      editedNote ? (
        <>
          {descriptionBlock}
          {editedNote}
        </>
      ) : (
        descriptionBlock
      ),
    [descriptionBlock, editedNote]
  );

  const labels = detail?.labels;
  const handleLabels = useMemo(
    () =>
      labels
        ? () => {
            // A drag away still leaves each stored add or remove, so the reads refresh on any answer.
            void openActivityLabelsSheet({ activityId: id, labels }).then(() => {
              refreshDetail();
              refetch();
            });
          }
        : undefined,
    [id, labels, refreshDetail, refetch]
  );

  // The plan entry the activity answers is drawn only once the detail read has said so.
  const planEntry = detail?.planEntry ?? null;
  const planToday = formatLocalDate(new Date());
  const planActions = useWeekPlanActions({
    monday: weekOf(planEntry?.week ?? activityDate ?? planToday).monday,
    today: planToday,
    refresh: refreshDetail,
  });
  const activityName = activity?.name ?? '';
  const activitySport = activity?.sportType ?? '';
  const { openActivityPlan, openEntryDay } = planActions;
  const handlePlan = useMemo(
    () =>
      detail && activityDate
        ? () =>
            void openActivityPlan(
              { id, name: activityName, sport: activitySport, day: activityDate },
              planEntry
            )
        : undefined,
    [detail, activityDate, id, activityName, activitySport, planEntry, openActivityPlan]
  );
  const handleOpenPlanEntry = useCallback(() => {
    if (planEntry) void openEntryDay(planEntry);
  }, [planEntry, openEntryDay]);

  const hasTrack = detail?.hasGpsTrack ?? coordinates.length > 0;
  const hasSamples = detail?.hasSamples ?? (streams?.time?.length ?? 0) > 0;
  const fitSource = detail?.fitSource ?? null;
  // A kept original carries its own times, so it still stands in for the file.
  const trackWithoutTimes = (detail?.trackWithoutTimes ?? false) && fitSource === null;
  const fitKeptFrom = detail?.fitKeptFrom ?? null;
  const exportAvailability = activityExportAvailability({
    hasTrack,
    hasSamples,
    hasSets: hasExercises,
    trackWithoutTimes,
  });
  const canExport =
    exportAvailability.gpx.available ||
    exportAvailability.fit.available ||
    exportAvailability.json ||
    exportAvailability.csv;
  const handleExport = useCallback(
    () =>
      openExportSheet({
        subject: 'activity',
        id,
        hasTrack,
        hasSamples,
        hasSets: hasExercises,
        trackWithoutTimes,
        fitSource,
        fitKeptFrom,
      }),
    [id, hasTrack, hasSamples, hasExercises, trackWithoutTimes, fitSource, fitKeptFrom]
  );

  const openOnIntervals = useOpenOnIntervals(detail?.intervalsId);

  // In the sheet the header floats over the map and draws no title. On the plain screen it is
  // the opaque header over the strength diagrams, or the opaque one. Either way the navigation
  // item carries the name once it is known, for screen readers and for the next screen's back.
  const overDiagrams = !error && !!activity && isStrength && !hasGpsData;
  // While the section tool runs the header names it, as the tool's bar does. An activity the
  // library does not hold has no name, so once its load has ended the header names the screen.
  const headerTitle = sectionCreationMode
    ? t('maps.newSection')
    : !error
      ? (activity?.name ??
        (isLoading || streamsLoading ? undefined : t('layout.screenTitle.activity')))
      : undefined;
  const layoutConfigs = useMemo(
    () =>
      activity
        ? chartConfigsFor(toActivityType(activity.sportType), detail?.summary?.cadenceUnit)
        : CHART_CONFIGS,
    [activity, detail?.summary?.cadenceUnit]
  );
  const openLayoutEditor = useActivityLayoutEditor({
    configs: layoutConfigs,
    onChanged: refreshDetail,
  });
  // The lanes the charts toggle are stored as they change, not in this read, so the editor is
  // handed the layout the engine holds now.
  const editLayoutFromMenu = useCallback(
    () => void openLayoutEditor(settings.screenLayout(ACTIVITY_LAYOUT_SCREEN)),
    [openLayoutEditor]
  );
  const hasLayoutBlocks = editableActivityBlocks(detail?.blocks ?? []).length > 0;
  const headerOptions = useMemo(() => {
    const ground = overDiagrams && !inSheet && !isLoading && !streamsLoading ? 'diagrams' : 'map';
    const options =
      inSheet || overDiagrams || isLoading || streamsLoading
        ? overMapHeaderOptions({ title: headerTitle, isDark, ground })
        : noHeroHeaderOptions({ title: headerTitle, isDark, os: Platform.OS });
    // While the section tool runs its own bar is the one way out, so the menu is not drawn.
    if (sectionCreationMode || isLoading || streamsLoading || !activityKnown) {
      return { ...options, headerRight: () => null };
    }
    return {
      ...options,
      headerRight: () => (
        <ActivityOverflowMenu
          hasTrack={hasGpsData}
          canExport={canExport}
          heatmapHidden={heatmapHidden}
          onExport={handleExport}
          onEditLayout={hasLayoutBlocks ? editLayoutFromMenu : undefined}
          onEdit={handleEdit}
          onLabels={handleLabels}
          onPlan={handlePlan}
          hasPlanEntry={planEntry !== null}
          onCreateSection={enterTool}
          onToggleHeatmapHidden={handleToggleHeatmapHidden}
          onOpenOnIntervals={openOnIntervals}
          tint={options.headerTintColor}
          chip={heroChrome({ ground, scrolledPastHero: false, isDark }).controlGround}
        />
      ),
    };
  }, [
    inSheet,
    overDiagrams,
    isLoading,
    streamsLoading,
    headerTitle,
    isDark,
    sectionCreationMode,
    activityKnown,
    hasGpsData,
    canExport,
    heatmapHidden,
    handleExport,
    handleEdit,
    handleLabels,
    handlePlan,
    planEntry,
    hasLayoutBlocks,
    editLayoutFromMenu,
    enterTool,
    handleToggleHeatmapHidden,
    openOnIntervals,
  ]);
  useMapSheetHostHeader(headerOptions);

  // The sheet draws its own ground; the plain screen paints the page's.
  const ground = inSheet ? null : isDark ? styles.pageDark : styles.page;
  const secondaryText = { color: isDark ? darkColors.textSecondary : colors.textSecondary };

  if (isLoading || streamsLoading) {
    return (
      <View testID="activity-detail-screen" style={[styles.fill, styles.centred, ground]}>
        <Spinner size="large" label={t('activitySummary.downloading')} />
      </View>
    );
  }

  // A deep link or push can name an activity the library has never held. The
  // engine is downloading it, so the card waits until the hook's deadline and
  // then retries the download. Offline or signed out, the engine starts no
  // download, so the card says what will fix it rather than waiting. Only a
  // failed read of the stored row is a load failure, and its retry re-reads
  // that row.
  if (!error && !activity) {
    const timedOut = waitEnded(bodyStatus);
    const refusedWithFix = bodyStatus === 'offline' || bodyStatus === 'notConfigured';
    return (
      <View testID="activity-detail-screen" style={[styles.fill, styles.notFoundColumn, ground]}>
        <View style={styles.notFoundLead} />
        {absence ? (
          <ActivityAbsenceNotice absence={absence} isMetric={isMetric} textStyle={secondaryText} />
        ) : timedOut ? (
          <ErrorState
            error={undefined}
            fallbackKey="activitySummary.unavailable"
            onRetry={retryBody}
          />
        ) : refusedWithFix ? (
          <BodyNotDownloaded
            testID="activity-detail-not-downloaded"
            style={styles.waiting}
            textStyle={secondaryText}
            message={t('activitySummary.notDownloaded')}
            status={bodyStatus}
            onRetry={retryBody}
          />
        ) : (
          <View testID="activity-detail-waiting" style={styles.waiting}>
            <Spinner size="large" label={t('activitySummary.downloading')} />
            <Text style={secondaryText}>{t('activitySummary.downloading')}</Text>
          </View>
        )}
        <View style={styles.notFoundTrail} />
      </View>
    );
  }

  if (error || !activity) {
    return (
      <View testID="activity-detail-screen" style={[styles.fill, styles.centred, ground]}>
        <ErrorState
          error={error}
          fallbackKey="activityDetail.failedToLoad"
          onRetry={() => refetch()}
        />
      </View>
    );
  }

  const activityType = toActivityType(activity.sportType);

  const strengthHero =
    !inSheet && isStrength ? (
      <ComponentErrorBoundary part="muscleGroups" debugName="Muscle Groups">
        <MuscleGroupView
          activityId={id}
          activity={activity}
          hasExercises={hasExercises}
          isDark={isDark}
          athleteSex={athlete?.sex}
          exerciseSets={exerciseSets}
        />
      </ComponentErrorBoundary>
    ) : null;

  // Undefined while the read is still coming, so the slot waits rather than showing heart rate first.
  const heroPace = detail ? detail.summary : detailReadFailed ? null : undefined;

  const peek = inSheet ? (
    <ActivityPeek
      activityId={id}
      name={activity.name ?? ''}
      activityType={activityType}
      startDateLocal={activity.startDateLocal}
      stats={activityHeroStats(activity, isMetric, t, detail?.replacedClimb, heroPace)}
      debugEnabled={debugEnabled}
    />
  ) : null;

  const pinnedText = (
    <>
      {peek}
      {/* With no map to carry the date and stats, they sit under the header */}
      {!inSheet && !isStrength && (
        <ActivitySummaryStrip
          activity={activity}
          isMetric={isMetric}
          isDark={isDark}
          replacedClimb={detail?.replacedClimb}
          pace={heroPace}
        />
      )}
      <ActivityLabelRow labels={labels ?? NO_LABELS} />
      {planEntry ? <ActivityPlanRow entry={planEntry} onOpen={handleOpenPlanEntry} /> : null}
      {detail?.planStay != null ? <ActivityPlanStay stay={detail.planStay} /> : null}
      {detailReadFailed ? (
        <ActivityDetailReadFailed
          variant="inline"
          testID="activity-detail-read-failed"
          error={detailError}
          onRetry={refreshDetail}
        />
      ) : null}
      {detail?.heldBack ? <ActivityHeldBackNotice activityId={id} stub={detail.stub} /> : null}
      {detail && (detail.lostTrack || detail.lostSeries.length > 0 || detail.originalUnreadable) ? (
        <ActivityLostPartsNotice
          activityId={id}
          lostTrack={detail.lostTrack}
          lostSeries={detail.lostSeries}
          originalUnreadable={detail.originalUnreadable}
        />
      ) : null}
      {detail?.syncFailure ? (
        <ActivitySyncFailureNotice
          activityId={id}
          failure={detail.syncFailure}
          onRetry={retrySync}
        />
      ) : null}
    </>
  );

  return (
    <HeroScrollContext.Provider value={strengthHero && !largeText ? writeHeroScroll : null}>
      <View testID="activity-detail-screen" style={[styles.fill, ground]}>
        {largeText || !strengthHero ? null : (
          <Animated.View testID="strength-hero-collapse" style={heroCollapseStyle}>
            <View style={styles.heroAnchor}>{strengthHero}</View>
          </Animated.View>
        )}

        {/* Past the dense cap the text above the tabs grows past the window, so it scrolls in a
          bounded block and the tabs keep a region. */}
        {largeText ? (
          <ScrollView
            testID="activity-detail-pinned-scroll"
            style={[styles.pinnedScroll, { maxHeight: windowHeight * LARGE_TEXT_PINNED_FRACTION }]}
            {...sheetScrollProps}
          >
            {strengthHero}
            {pinnedText}
          </ScrollView>
        ) : (
          pinnedText
        )}

        <SwipeableTabs
          tabs={tabs}
          activeTab={activeTab}
          onTabChange={(key) => setChosenTab(key as ActivityTab)}
          isDark={isDark}
          lazy
        >
          <ActivityChartsSection
            activity={activity}
            activityId={id}
            streams={streams}
            streamsDownloaded={streamsDownloaded}
            streamsStatus={streamsStatus}
            onRetryStreams={retryStreams}
            intervalsData={intervalsData}
            intervalsOutcome={intervalsOutcome}
            intervalsStatus={intervalsStatus}
            onRetryIntervals={retryIntervals}
            activityWellness={activityWellness}
            isDark={isDark}
            isMetric={isMetric}
            debugEnabled={debugEnabled}
            chartInteracting={chartInteracting}
            engineSectionCount={engineSectionCount}
            customSectionCount={customMatchedSections.length}
            maxHR={detail?.maxHR}
            maxHrSource={detail?.maxHrSource}
            fitnessImpact={detail?.fitnessImpact}
            fitnessStep={detail?.fitnessStep}
            summary={detail?.summary}
            newGround={newGround}
            hrZones={detail?.hrZones}
            powerZones={detail?.powerZones}
            placesSummary={detail?.placesSummary}
            showPlaces={!isStrength}
            notificationClaim={detail?.notificationClaim}
            heldBack={detail?.heldBack}
            origins={detail}
            weather={detail?.weather}
            blocks={detail?.blocks}
            onLayoutChanged={refreshDetail}
            transitionSettled={transitionSettled}
            onPointSelect={handlePointSelect}
            onInteractionChange={setChartInteracting}
            trailing={trailing}
            bestEfforts={detail?.bestEfforts}
            planSteps={detail?.planSteps}
            plannedSteps={planEntry?.steps}
          />

          {isStrength ? (
            <ActivityExercisesPage
              activityId={id}
              activityType={activityType}
              isDark={isDark}
              athleteSex={athlete?.sex}
              exerciseGroups={detail?.exerciseGroups}
              strengthRecord={detail?.strengthRecord}
              liftPairing={detail?.liftPairing}
              watchQuestion={detail?.watchQuestion}
              placesSummary={detail?.placesSummary}
              onPairingChanged={(key) => {
                // Pairing moves the lift onto its partner's row, so the page follows it.
                if (key === id) refreshDetail();
                else router.replace(`/activity/${key}`);
              }}
            />
          ) : null}

          {hasLengths && poolSwim ? <ActivityLengthsPage poolSwim={poolSwim} /> : null}

          {/* The tabs take their pages by position, so the Routes and Sections pages each need one. */}
          {hasGpsData && detailReadFailed ? (
            <ActivityDetailReadFailed variant="line" error={detailError} onRetry={refreshDetail} />
          ) : null}
          {hasGpsData && detailReadFailed ? (
            <ActivityDetailReadFailed variant="line" error={detailError} onRetry={refreshDetail} />
          ) : null}
          {hasGpsData && !detailReadFailed ? (
            <ActivityRoutesSection
              activityId={activity.id}
              activityType={activityType}
              hasMatchedRoute={!!matchedRoute}
              routeImprovementSeconds={
                routeHighlight?.isPr ? (routeHighlight.prImprovementSeconds ?? null) : null
              }
              routeGapSeconds={routeHighlight?.timeDeltaSeconds ?? null}
              routeUsualGapSeconds={routeHighlight?.usualGapSeconds ?? null}
              cacheDays={cacheDays}
              isDark={isDark}
              routeGroups={detail?.routeGroups ?? NO_ROUTE_GROUPS}
              routeChanges={detail?.routeChanges}
            />
          ) : null}

          {hasGpsData && !detailReadFailed ? (
            <ActivitySectionsSection
              activityId={id}
              sportType={activityType}
              encounters={encounters}
              summaryCounts={sectionSummaryCounts}
              ledgerChanges={detail?.ledgerChanges}
              isDark={isDark}
              isMetric={isMetric}
              cacheDays={cacheDays}
              highlightedSectionId={highlightedSectionId}
              onHighlightedSectionIdChange={setHighlightedSectionId}
              removeSection={removeSection}
              focusSectionId={focusSectionId}
              onFocusHandled={handleSectionFocusHandled}
            />
          ) : null}
        </SwipeableTabs>
      </View>
    </HeroScrollContext.Provider>
  );
}

const styles = StyleSheet.create({
  heroAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  fill: {
    flex: 1,
  },
  page: {
    backgroundColor: colors.surfacePage,
  },
  pageDark: {
    backgroundColor: darkColors.surfacePage,
  },
  centred: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  waiting: {
    alignItems: 'center',
    gap: spacing.md,
  },
  // The not-found block starts a third of the way down: a third of the space above it, twice
  // that below.
  notFoundColumn: {
    alignItems: 'center',
  },
  notFoundLead: {
    flex: 1,
  },
  notFoundTrail: {
    flex: 2,
  },
  pinnedScroll: {
    flexGrow: 0,
  },
  descriptionContainer: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  descriptionOnScreen: {
    backgroundColor: colors.surface,
    borderBottomWidth: stroke.hairline,
    borderBottomColor: colors.border,
  },
  editedNote: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  editedNoteText: typography.caption,
  descriptionOnScreenDark: {
    backgroundColor: darkColors.surface,
    borderBottomColor: darkColors.border,
  },
});
