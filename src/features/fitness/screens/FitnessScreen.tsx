import { FitnessSourceChangeNotice } from '../components/FitnessSourceChangeNotice';
import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { View, StyleSheet, type ScrollViewInstance } from 'react-native';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { ScrollView } from 'react-native-gesture-handler';
import {
  Button,
  Card,
  ChartSkeleton,
  screenListInsets,
  readableColumn,
  ScreenSafeAreaView,
  useScrollEndInset,
} from '@/shared/ui';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';
import { BackgroundJobsHeaderItem } from '@/features/settings';
import { TIME_RANGES } from '@/shared/app/constants';
import { logScreenRender, logMemory } from '@/shared/debug/renderTimer';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  FitnessChartCard,
  PerformanceCurveSection,
  FitnessTrendSections,
  SportToggleSelector,
  BestEffortsHeaderButton,
  WellnessTrendsCard,
  WeekPlanCard,
  useFitnessRefresh,
  useFitnessPlace,
  useFitnessScreenData,
  useFitnessWindow,
  useValueWhileActive,
  useSportPreference,
  fitnessBlocksOnPage,
  hiddenFitnessBlocks,
  editableFitnessBlocks,
  type PrimarySport,
} from '@/features/fitness';
import { formatLocalDate } from '@/shared/time/localDay';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { timeRangeToDays, useHasWellnessSource } from '@/features/wellness';
import {
  ActivityHeatmap,
  PeriodDayBar,
  SeasonComparison,
  WeeklySummary,
  RangePartlyDownloadedNote,
  useCalendarPartlyDownloaded,
} from '@/features/stats';
import { useTheme } from '@/shared/app';
import { spacing, layout, chartHeight, themedStyles, type Palette } from '@/theme';

import {
  FITNESS_CHART_PLACEMENT,
  FITNESS_PLACES,
  fitnessChartAnchor,
  fitnessEntryFromParams,
  fitnessPlaceOf,
  type FitnessAnchor,
  type FitnessChart,
  type FitnessPlace,
} from '@/shared/app/fitnessEntry';
import { FitnessHeaderMenu } from '@/features/fitness';
import { useSetOwnParams } from '@/shared/app/useSetOwnParams';
import { useRevealChart } from '@/shared/app/useRevealChart';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';
import { SwipeableTabs, type SwipeableTab } from '@/shared/ui/SwipeableTabs';
import { StagedPage } from '@/shared/ui/StagedPage';

const NO_WELLNESS: NonNullable<ReturnType<typeof useFitnessScreenData>['wellness']> = [];

/**
 * The frames the fitness page mounts across after the first: the fitness chart
 * on the second, the cards below it on the third and the wellness canvas on the
 * fourth.
 */
const CHART_STAGE = 2;
const BELOW_FOLD_STAGE = 3;
const WELLNESS_STAGE = 4;

/**
 * The frames the calendar page mounts across after its first visit, one card
 * per frame: the week, the year comparison.
 */
const WEEK_STAGE = 1;
const YEAR_STAGE = 3;

/** The performance and trends pages paint their controls first and their sections a frame later. */
const SECTION_STAGE = 1;

/** A page's pinned header is its scroll's first child. */
const PINNED_HEADER = [0];

/** Each page's tab label. */
const PLACE_LABELS = {
  fitness: 'fitnessScreen.places.fitness',
  calendar: 'fitnessScreen.places.calendar',
  performance: 'fitnessScreen.places.performance',
  trends: 'fitnessScreen.places.trends',
} as const satisfies Record<FitnessPlace, string>;

type PageReveal = ReturnType<typeof useRevealChart<FitnessChart, FitnessAnchor>>;

/** The chart a link named, if `place` is the page that draws it. */
function chartOnPlace(chart: FitnessChart | null, place: FitnessPlace): FitnessChart | null {
  return chart && fitnessPlaceOf({ chart }) === place ? chart : null;
}

function FitnessScreenContent() {
  useTabFirstFrame('/fitness');
  const { t } = useTranslation();
  // Performance timing
  const perfEndRef = useRef<(() => void) | null>(null);
  // Deliberately during render: the timer has to start where the render does,
  // and an effect would measure from after paint instead.
  // eslint-disable-next-line react-hooks/refs
  perfEndRef.current = logScreenRender('FitnessScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { isDark } = useTheme();
  const scrollEndInset = useScrollEndInset({ insetTaken: true });
  const pinnedStyles = themedStyles(makePinnedRow, isDark);
  // A card that summarised a window links here with it, so the screen opens on
  // that window rather than on its own default, mounted or not. A metric
  // names a chart as well, which `useRevealChart` takes and clears below, and
  // a link may name a page.
  const params = useLocalSearchParams<{
    range?: string;
    date?: string;
    chart?: string;
    tab?: string;
  }>();
  const entry = fitnessEntryFromParams(params);
  const entryChart = entry.chart ?? null;
  const [place, setPlace] = useFitnessPlace(entry);
  const setParams = useSetOwnParams();
  const clearEntry = useCallback(
    () => setParams({ range: undefined, date: undefined }),
    [setParams]
  );
  const {
    timeRange,
    changeTimeRange,
    selectDay,
    sharedSelectedIdx,
    chartInteracting,
    selectedDate,
    handleInteractionChange,
    handleDateSelect,
  } = useFitnessWindow(entry, clearEntry);

  useEffect(() => {
    logMemory('FitnessScreen:mount');
  }, []);

  const { primarySport, isLoaded: sportLoaded, adoptLibrarySport } = useSportPreference();

  // Sport mode state - defaults to primary sport, can be toggled
  const [sportMode, setSportMode] = useState<PrimarySport>(() => primarySport);
  const [sportModeFor, setSportModeFor] = useState(primarySport);

  // Follow the preference when it changes. Taking it while rendering means the
  // screen never commits a frame still showing the old sport.
  if (primarySport !== sportModeFor) {
    setSportModeFor(primarySport);
    setSportMode(primarySport);
  }

  // A metric linked here names its chart: bring its page to the front, on the
  // sport that draws it, and scroll that page to it. Each page holds its own
  // scroll and anchors, and the chart goes only to the page that draws it.
  const prepareChart = useCallback(
    (chart: FitnessChart) => {
      const { place: chartPlace, sport } = FITNESS_CHART_PLACEMENT[chart];
      setPlace(chartPlace);
      if (sport) setSportMode(sport);
    },
    [setPlace, setSportMode]
  );
  const reveals: Record<FitnessPlace, PageReveal> = {
    fitness: useRevealChart(chartOnPlace(entryChart, 'fitness'), fitnessChartAnchor, prepareChart),
    calendar: useRevealChart(
      chartOnPlace(entryChart, 'calendar'),
      fitnessChartAnchor,
      prepareChart
    ),
    performance: useRevealChart(
      chartOnPlace(entryChart, 'performance'),
      fitnessChartAnchor,
      prepareChart
    ),
    trends: useRevealChart(chartOnPlace(entryChart, 'trends'), fitnessChartAnchor, prepareChart),
  };

  // A reselect of the tab scrolls the page in front, read at the press.
  const placeRef = useRef(place);
  useEffect(() => {
    placeRef.current = place;
  });
  const fitnessScroll = reveals.fitness.scrollRef;
  const calendarScroll = reveals.calendar.scrollRef;
  const performanceScroll = reveals.performance.scrollRef;
  const trendsScroll = reveals.trends.scrollRef;
  const frontPageRef = useMemo(() => {
    const scrolls: Record<FitnessPlace, { current: ScrollViewInstance | null }> = {
      fitness: fitnessScroll,
      calendar: calendarScroll,
      performance: performanceScroll,
      trends: trendsScroll,
    };
    return {
      current: {
        scrollTo: (target: { y: number; animated?: boolean }) =>
          scrolls[placeRef.current].current?.scrollTo(target),
      },
    };
  }, [fitnessScroll, calendarScroll, performanceScroll, trendsScroll]);
  useScrollToTopOnReselect('/fitness', frontPageRef);

  const hasWellnessSource = useHasWellnessSource();

  // Gather all screen data via consolidated hook (wellness, load dots, zones, curves, bests)
  const {
    blocks,
    wellness,
    wellnessCoverage,
    wellnessHeld,
    loadDots,
    countedImports,
    veloqScoredRides,
    servedRides,
    uncountedImports,
    figuresWithheld,
    powerZones,
    hrZones,
    periodCoverage,
    eftpTrend,
    eftpCoverage,
    eftpChanges,
    thresholdPace,
    librarySport,
    fitnessDays,
    fatigueDays,
    currentFTP,
    runLthr,
    decouplingSource,
    training,
    isLoading,
    isError,
    error,
    refetch,
    hasNewBestEfforts,
    fitnessSourceChange,
  } = useFitnessScreenData({ timeRange, sportMode, place });

  // Until the athlete picks a sport, it follows what the library is mostly
  // made of. Taken before paint, so the tab never shows the old sport's cards.
  useLayoutEffect(() => {
    if (sportLoaded) void adoptLibrarySport(librarySport);
  }, [adoptLibrarySport, librarySport, sportLoaded]);

  // Memory profiling for crash investigation
  useEffect(() => {
    if (wellness) logMemory('FitnessScreen:wellnessLoaded');
  }, [wellness]);
  // Handle pull-to-refresh - invalidate all fitness-related queries
  const { isRefreshing, onRefresh } = useFitnessRefresh(refetch, training.retry);

  const days = timeRangeToDays(timeRange);
  // The curve reads its own range, so it follows the range only while its page is in front.
  const performanceDays = useValueWhileActive(days, place === 'performance') ?? days;
  const retryWellness = useCallback(() => {
    void refetch();
  }, [refetch]);

  const retryRead = training.retry;
  const editLayout = useCallback(() => {
    void openLayoutSheet({
      screen: 'fitness',
      title: t('layout.editTitle'),
      blocks: editableFitnessBlocks(blocks, { wellness: hasWellnessSource }),
      labels: layoutBlockLabels('fitness', t),
    }).then((changed) => {
      if (changed) retryRead();
    });
  }, [blocks, hasWellnessSource, t, retryRead]);
  const hiddenBlocks = hiddenFitnessBlocks(blocks);
  const calendarShown = fitnessBlocksOnPage(blocks, 'calendar');
  const calendarPartial = useCalendarPartlyDownloaded(training, {
    week: calendarShown.includes('week'),
    calendar: calendarShown.includes('calendar'),
    season: calendarShown.includes('season'),
  });
  const hiddenFooter =
    hiddenBlocks > 0 ? (
      <Button
        testID="fitness-layout-hidden"
        label={t('layout.hiddenEdit', { count: hiddenBlocks })}
        variant="ghost"
        size="sm"
        onPress={editLayout}
        style={styles.hiddenBlocks}
      />
    ) : null;

  // The title is the native header's. Its trailing items are the overflow menu, the best-efforts
  // link, after the jobs mark that leads the title bar on every tab.
  const headerOptions = useMemo(
    () => ({
      headerRight: () => (
        <TabHeaderActions trailing={<BackgroundJobsHeaderItem />}>
          <FitnessHeaderMenu onEditLayout={editLayout} />
          <BestEffortsHeaderButton
            testID="fitness-best-efforts-button"
            period={timeRange}
            isNew={hasNewBestEfforts}
          />
        </TabHeaderActions>
      ),
    }),
    [timeRange, hasNewBestEfforts, editLayout]
  );

  const tabs = useMemo<SwipeableTab[]>(
    () =>
      FITNESS_PLACES.map((key) => ({
        key,
        label: t(PLACE_LABELS[key]),
      })),
    [t]
  );
  const changePlace = useCallback((key: string) => setPlace(key as FitnessPlace), [setPlace]);

  // Only show full loading on initial load (no data yet)
  if (isLoading && !wellness) {
    return (
      <ScreenSafeAreaView>
        <Stack.Screen options={headerOptions} />
        <View style={styles.skeletonContainer}>
          <ChartSkeleton height={chartHeight.detail} />
          <ChartSkeleton height={chartHeight.glance} />
        </View>
      </ScreenSafeAreaView>
    );
  }

  // Every page scrolls on its own and refreshes the whole screen from a pull.
  // A page whose cards read the range pins it, with the sport row where the
  // page has one, as the scroll's first child, so it stays in view and a linked
  // chart lands below it. The staged content stays the second child, whose
  // fragment keeps each anchor's offset relative to the content container.
  const page = (
    key: FitnessPlace,
    scrubs: boolean,
    header: React.ReactNode | null,
    content: React.ReactNode
  ) => (
    <ScrollView
      {...screenListInsets}
      focusable={false}
      testID={`fitness-page-${key}`}
      ref={reveals[key].scrollRef}
      onScrollBeginDrag={reveals[key].onScrollBeginDrag}
      style={styles.scrollView}
      contentContainerStyle={[
        readableColumn,
        styles.scrollContent,
        {
          paddingTop: header ? 0 : spacing.sm,
          paddingBottom: layout.screenPadding + scrollEndInset,
        },
      ]}
      showsVerticalScrollIndicator={false}
      scrollEnabled={!(scrubs && chartInteracting)}
      stickyHeaderIndices={header ? PINNED_HEADER : undefined}
      refreshControl={<ScreenRefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />}
    >
      {header ? (
        <View
          testID="fitness-pinned-header"
          onLayout={reveals[key].onHeaderLayout}
          style={pinnedStyles.pinnedRow}
        >
          {header}
        </View>
      ) : null}
      {content}
    </ScrollView>
  );

  // The range is one choice for the screen, so a range picked on one page is
  // the range on every page that reads one. The day grid comes with it, so the
  // day picked on one page is the day every page shows.
  const dayBar = (
    <PeriodDayBar
      value={timeRange}
      options={TIME_RANGES}
      onChange={changeTimeRange}
      training={training}
      activities={loadDots}
      selectedDate={selectedDate}
      onDaySelect={selectDay}
      onInteractionChange={handleInteractionChange}
    />
  );
  const sportToggle = (
    <SportToggleSelector sportMode={sportMode} onSportModeChange={setSportMode} />
  );
  const rangeAndSport = (
    <>
      {dayBar}
      {sportToggle}
    </>
  );
  const anchorOn = reveals.fitness.onAnchorLayout;

  // Let the header paint before mounting the chart canvas, then mount the
  // cards below the chart and their canvases on the frames that follow.
  const fitnessCards: Record<'chart' | 'wellness', (stage: number) => React.ReactNode> = {
    chart: (stage) => (
      <View key="chart" onLayout={(event) => anchorOn('chart', event)}>
        {stage >= CHART_STAGE ? (
          // The curves, bests, zones and decoupling are reads of their own, so a
          // failed wellness read is named in this card and leaves them standing.
          <FitnessChartCard
            wellness={wellness ?? NO_WELLNESS}
            timeRange={timeRange}
            wellnessCoverage={wellnessCoverage}
            countedImports={countedImports}
            uncountedImports={uncountedImports}
            veloqScoredRides={veloqScoredRides}
            servedRides={servedRides}
            figuresWithheld={figuresWithheld}
            eftpChanges={eftpChanges}
            selectedDate={selectedDate}
            sharedSelectedIdx={sharedSelectedIdx}
            onDateSelect={handleDateSelect}
            onInteractionChange={handleInteractionChange}
            readError={isError ? error : undefined}
            onRetry={retryWellness}
            held={wellnessHeld}
            fitnessDays={fitnessDays}
            fatigueDays={fatigueDays}
          />
        ) : (
          <View style={styles.chartPlaceholder}>
            <Card variant="flat" padding="none">
              <View testID="fitness-chart-placeholder" style={styles.chartPlaceholderBody} />
            </Card>
          </View>
        )}
      </View>
    ),
    // Wellness follows the screen's one range.
    wellness: (stage) =>
      stage >= BELOW_FOLD_STAGE ? (
        <View
          key="wellness"
          testID="wellness-trends-chart"
          onLayout={(event) => anchorOn('wellness', event)}
          style={styles.frame}
        >
          <WellnessTrendsCard
            wellness={wellness}
            coverage={wellnessCoverage}
            timeRange={timeRange}
            drawn={stage >= WELLNESS_STAGE}
            isLoading={isLoading}
            held={wellnessHeld}
            readError={isError ? error : undefined}
            onRetry={retryWellness}
            selectedDate={selectedDate}
            onDateSelect={handleDateSelect}
            onInteractionChange={handleInteractionChange}
          />
        </View>
      ) : null,
  };
  // Let the header paint before mounting the chart canvas, then mount the
  // cards below the chart and their canvases on the frames that follow.
  const fitnessPage = page(
    'fitness',
    true,
    dayBar,
    <StagedPage last={WELLNESS_STAGE}>
      {(stage) => (
        <>
          <FitnessSourceChangeNotice change={fitnessSourceChange} />
          {fitnessBlocksOnPage(blocks, 'fitness', { wellness: hasWellnessSource }).map((id) =>
            fitnessCards[id as keyof typeof fitnessCards](stage)
          )}
          {hiddenFooter}
        </>
      )}
    </StagedPage>
  );

  // The week and the year comparison paint their own periods from the screen
  // read. The pinned bar's grid is the calendar card's day selection.
  const calendarCards: Record<
    'plan' | 'week' | 'calendar' | 'season',
    (stage: number) => React.ReactNode
  > = {
      plan: (stage) =>
        stage >= WEEK_STAGE ? (
          <View key="plan" style={styles.frame}>
            <Card variant="flat">
              <WeekPlanCard today={formatLocalDate(new Date())} activities={loadDots} />
            </Card>
          </View>
        ) : null,
      week: (stage) =>
        stage >= WEEK_STAGE ? (
          <View
            key="week"
            onLayout={(event) => reveals.calendar.onAnchorLayout('week', event)}
            style={styles.frame}
          >
            <Card variant="flat">
              <WeeklySummary training={training} />
            </Card>
          </View>
        ) : null,
      calendar: () => (
        <View
          key="calendar"
          onLayout={(event) => reveals.calendar.onAnchorLayout('calendar', event)}
          style={styles.frame}
        >
          <Card variant="flat">
            <ActivityHeatmap training={training} selectedDate={selectedDate} />
          </Card>
        </View>
      ),
      season: (stage) =>
        stage >= YEAR_STAGE ? (
          <View key="season" style={styles.frame}>
            <Card variant="flat">
              <SeasonComparison training={training} height={chartHeight.detail} />
            </Card>
          </View>
        ) : null,
    };
  const calendarPage = page(
    'calendar',
    true,
    dayBar,
    <StagedPage last={YEAR_STAGE}>
      {(stage) => (
        <>
          {calendarShown.map((id) => calendarCards[id as keyof typeof calendarCards](stage))}
          {calendarPartial ? (
            <RangePartlyDownloadedNote testID="calendar-partial" style={styles.partialNote} />
          ) : null}
          {hiddenFooter}
        </>
      )}
    </StagedPage>
  );

  // The performance curve.
  const performancePage = page(
    'performance',
    true,
    rangeAndSport,
    <StagedPage last={SECTION_STAGE}>
      {(stage) => (
        <>
          {stage >= SECTION_STAGE && fitnessBlocksOnPage(blocks, 'performance').length > 0 ? (
            <View onLayout={(event) => reveals.performance.onAnchorLayout('chart', event)}>
              <PerformanceCurveSection
                sportMode={sportMode}
                days={performanceDays}
                currentFTP={currentFTP}
              />
            </View>
          ) : null}
          {hiddenFooter}
        </>
      )}
    </StagedPage>
  );

  // Zones, the eFTP trend, thresholds and decoupling.
  const trendsPage = page(
    'trends',
    true,
    rangeAndSport,
    <StagedPage last={SECTION_STAGE}>
      {(stage) => (
        <>
          {stage >= SECTION_STAGE && fitnessBlocksOnPage(blocks, 'trends').length > 0 ? (
            <View onLayout={(event) => reveals.trends.onAnchorLayout('trends', event)}>
              <FitnessTrendSections
                sportMode={sportMode}
                timeRange={timeRange}
                powerZones={powerZones}
                hrZones={hrZones}
                periodCoverage={periodCoverage}
                eftpTrend={eftpTrend}
                eftpCoverage={eftpCoverage}
                thresholdPace={thresholdPace}
                runLthr={runLthr ?? undefined}
                decouplingSource={decouplingSource}
                selectedDate={selectedDate}
                onDateSelect={handleDateSelect}
                onInteractionChange={handleInteractionChange}
              />
            </View>
          ) : null}
          {hiddenFooter}
        </>
      )}
    </StagedPage>
  );

  return (
    <ScreenSafeAreaView testID="fitness-screen">
      <Stack.Screen options={headerOptions} />
      <SwipeableTabs
        tabs={tabs}
        activeTab={place}
        onTabChange={changePlace}
        isDark={isDark}
        gestureEnabled={!chartInteracting}
        lazy
      >
        {[fitnessPage, calendarPage, performancePage, trendsPage]}
      </SwipeableTabs>
    </ScreenSafeAreaView>
  );
}

// The row a scroll pins at its top: the page's own background to its bottom edge, so nothing
// scrolling under it shows through the gap below its controls. The space above the controls sits
// on the row, not the scroll content, which scrolls out of view once the row sticks to the top of
// the viewport.
const makePinnedRow = (palette: Palette) => ({
  pinnedRow: {
    backgroundColor: palette.surfacePage,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.md,
  },
});

const styles = StyleSheet.create({
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: layout.screenPadding,
  },
  hiddenBlocks: {
    alignSelf: 'flex-start',
    marginBottom: spacing.md,
  },
  chartPlaceholder: {
    marginBottom: spacing.md,
  },
  partialNote: {
    marginBottom: spacing.md,
  },
  frame: {
    marginBottom: spacing.lg,
  },
  chartPlaceholderBody: {
    height: 500,
  },
  skeletonContainer: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
});

export const FitnessScreen = withScreenBoundary(FitnessScreenContent, 'Fitness');
