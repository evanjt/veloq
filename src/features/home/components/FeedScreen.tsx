import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import { useSettledText } from '../hooks/useSettledText';
import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import type { SearchBarCommands } from 'react-native-screens';
import {
  View,
  FlatList,
  Platform,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  ActivityCardSkeleton,
  ComponentErrorBoundary,
  EmptyState,
  ErrorState,
  ScreenSafeAreaView,
  useScrollEndInset,
  Spinner,
} from '@/shared/ui';
import { useScreenReaderEnabled } from '@/shared/ui/useScreenReaderEnabled';
import { Txt } from '@/shared/ui/Txt';
import { logScreenRender, PERF_DEBUG } from '@/shared/debug/renderTimer';
import {
  BackgroundJobsHeaderItem,
  stepSummaryCardPeriod,
  useDashboardPreferences,
} from '@/features/settings';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';
import { navigateTo } from '@/shared/app/navigation';
import { releaseSplash } from '@/shared/app/splash';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';
import { useSyncPillYield } from '@/shared/ui/syncPillYield';
import { useTranslation } from 'react-i18next';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import { useSyncState } from '@/shared/native/useSyncStatus';
import { useEngineReadState } from '@/shared/native/useEngineSubscription';
import { EngineUnavailableState } from '@/shared/app/EngineUnavailableState';
import {
  useInfiniteActivities,
  useFeedSearch,
  useActivitySectionHighlights,
  ActivityCard,
  setVisibleRange,
  createScrollHold,
} from '@/features/activity';
import { useStrengthCardData } from '@/features/strength';
import { useTheme, useStableBy } from '@/shared/app';
import type { FeedCard } from '@/types';
import {
  SummaryCard,
  SummaryCardSkeleton,
  FeedOffers,
  FeedFirstSyncStandby,
  FeedEmptyLibrary,
  useFeedRefresh,
  useSummaryCardData,
  useStartupData,
  feedEmptyState,
  summaryCardTarget,
  summaryCardPhase,
} from '@/features/home';
import {
  FAB_VISIBILITY_START,
  fabVisibility,
  RecordFAB,
  type FabVisibility,
} from '@/features/recording';
import {
  initCameraOverrides,
  initTerrainPreviewCache,
  TerrainSnapshotWebView,
  type TerrainSnapshotWebViewRef,
} from '@/features/maps';
import { useHasFitnessSource } from '@/features/fitness';
import { colors, darkColors, spacing, themePalette } from '@/theme';
import { CARD_MARGIN } from '@/features/activity/light';
import {
  FeedFilterPanel,
  FeedRemoteSearch,
  clampNumericRange,
  climbBoundsOf,
  importRunFromParam,
  measureBounds,
  shouldOfferRemoteSearch,
  isFeedFiltered,
  isFeedSearch,
  useFeedFilterBounds,
  toggleFeedLabel,
  useFeedFilterChips,
  useLibraryLabels,
  useRangeActivities,
  type FeedGroup,
  type FeedRange,
  type NumericRange,
} from '@/features/activity';
import { headPreviewIds, setFeedHeadIds } from '@/shared/activity/feedHead';
import { filterSummary } from '@/shared/format/filterSummary';
import { debug } from '@/shared/debug/debug';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { useRearmingMount } from '@/shared/async/useRearmingMount';

const log = debug.create('Feed');

/** A card counts as on screen once a tenth of it is. */
// The preview pool mounts after the first renders settle, and again after a render error.
const SEARCH_SETTLE_MS = 250;
const SNAPSHOT_MOUNT_DELAY_MS = 500;
const SNAPSHOT_MOUNT_RETRIES = 2;
// The pool waits for the fitness card to draw, but never longer than this.
const SNAPSHOT_HOLD_BOUND_MS = 2000;

const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 10 } as const;

/**
 * The windowed feed: from today while no range is set, otherwise the chosen
 * range read from its newest day. Both hooks stay mounted so a range toggled
 * off returns to the pages already loaded.
 */
function useWindowedFeed(range: FeedRange | null) {
  const infinite = useInfiniteActivities();
  const ranged = useRangeActivities(range);
  return range ? ranged : infinite;
}

function FeedScreenContent() {
  useTabFirstFrame('/');
  // Performance timing - tracks total render time and sub-component costs
  const renderStart = PERF_DEBUG ? performance.now() : 0;
  const perfEndRef = useRef<(() => void) | null>(null);
  // The screen's render timer starts in render because the render is what it
  // measures. Scoped by line rather than by file: this file also holds the
  // render-time identity caches, which are a real hazard and stay reported.
  // eslint-disable-next-line react-hooks/refs
  perfEndRef.current = logScreenRender('FeedScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { t } = useTranslation();
  const { isDark } = useTheme();
  const scrollEndInset = useScrollEndInset({ insetTaken: true });
  const listContentStyle = useMemo(
    () => ({ paddingBottom: spacing.xl + scrollEndInset }),
    [scrollEndInset]
  );
  // The field shows each keystroke. The engine reads the library for the text once typing
  // pauses, since each read walks every body in the range on the JavaScript thread.
  const [typedQuery, setSearchQuery] = useState('');
  const [searchQuery, settleSearch] = useSettledText(typedQuery, SEARCH_SETTLE_MS);
  const [selectedTypeGroups, setSelectedTypeGroups] = useState<Set<FeedGroup>>(new Set());
  const [feedRange, setFeedRange] = useState<FeedRange | null>(null);
  const [pickedDistance, setDistanceRange] = useState<NumericRange | null>(null);
  const [pickedDuration, setDurationRange] = useState<NumericRange | null>(null);
  const [pickedClimb, setClimbRange] = useState<NumericRange | null>(null);
  const [pickedClimbPerKm, setClimbPerKmRange] = useState<NumericRange | null>(null);
  const [selectedLabels, setSelectedLabels] = useState<ReadonlySet<string>>(new Set());
  const [importRun, setImportRun] = useState<number | null>(null);
  // A link from an import result names its run in the route. The run narrows the feed once, when
  // the parameter changes to it, and the parameter is then spent, so returning to the feed later
  // does not narrow it again.
  const routeParams = useLocalSearchParams<{ importRun?: string }>();
  const { setParams } = useRouter();
  const linkedRun = importRunFromParam(routeParams.importRun);
  const [seenLink, setSeenLink] = useState<number | null>(null);
  if (linkedRun !== seenLink) {
    setSeenLink(linkedRun);
    if (linkedRun !== null) setImportRun(linkedRun);
  }
  useEffect(() => {
    if (linkedRun !== null) setParams({ importRun: undefined });
  }, [linkedRun, setParams]);
  // The panel opens from the search field and the header's filter button, and shuts once the
  // keyboard goes or the list is dragged.
  const [panelOpen, setPanelOpen] = useState(false);

  // Basemap snapshot WebView pool - every card gets a snapshot (3D or flat),
  // so the pool always mounts; deferred so initial renders settle first
  // (cards check the cache before requesting anyway).
  const snapshotRef = useRef<TerrainSnapshotWebViewRef | null>(null);
  // The feed stays mounted behind every other tab, and so did its two snapshot
  // WebViews. They come down while it is offscreen and the queue waits.
  const isFeedFocused = useIsFocused();
  // No preview render starts while the list moves, so the scroll keeps the cores.
  const [scrollHold] = useState(createScrollHold);
  useEffect(
    () => scrollHold.connect((held) => snapshotRef.current?.holdForScroll(held)),
    [scrollHold]
  );

  // FlatList ref for scroll-to-reveal filters
  const listRef = useRef<FlatList>(null);

  // Initialise terrain preview cache and camera overrides on mount
  useEffect(() => {
    initTerrainPreviewCache();
    initCameraOverrides();
  }, []);

  // Dashboard preferences for navigation
  const summaryCard = useDashboardPreferences((s) => s.summaryCard);

  const t1 = PERF_DEBUG ? performance.now() : 0;
  const {
    data,
    isLoading,
    isError,
    error,
    isRefetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    fetchPreviousPage,
    hasPreviousPage,
    isFetchingPreviousPage,
    refetch,
  } = useWindowedFeed(feedRange);
  if (PERF_DEBUG && performance.now() - t1 > 5)
    log.log(`  ⏱ useInfiniteActivities: ${(performance.now() - t1).toFixed(1)}ms`);

  // Flatten all pages into a single array - stabilize reference to prevent
  // FlatList re-renders when TanStack Query refetches with identical data
  const allActivitiesRaw = useMemo(() => {
    if (!data?.pages) return [];
    return data.pages.flat();
  }, [data]);
  const allActivities = allActivitiesRaw;

  // The splash fades out over the first read, with rows or empty.
  useEffect(() => {
    if (!isLoading) releaseSplash();
  }, [isLoading]);

  // One deferred FFI call for what the feed paints: summary card and GPS tracks
  const t2 = PERF_DEBUG ? performance.now() : 0;
  const [previewIds, setPreviewIds] = useState<string[]>([]);
  const nextPreviewIds = headPreviewIds(allActivities, hasPreviousPage, previewIds);
  if (
    nextPreviewIds.length !== previewIds.length ||
    nextPreviewIds.some((id, i) => id !== previewIds[i])
  ) {
    setPreviewIds(nextPreviewIds);
  }
  const {
    data: startupData,
    failed: startupFailed,
    refresh: refreshStartupData,
  } = useStartupData(previewIds);
  // The same ids the GPS download puts at the front of its first pass, so the
  // previews on screen paint before the ones hundreds of cards down.
  useEffect(() => {
    setFeedHeadIds(previewIds);
  }, [previewIds]);
  if (PERF_DEBUG && performance.now() - t2 > 5)
    log.log(`  ⏱ useStartupData: ${(performance.now() - t2).toFixed(1)}ms`);

  // Summary card data - uses precomputed data from getStartupData to skip redundant FFI
  const t0 = PERF_DEBUG ? performance.now() : 0;
  const {
    heroMetric,
    heroValue,
    heroLabel,
    heroKeyColor,
    heroZone,
    heroTrend,
    heroAccessibilityLabel,
    fitnessData,
    fitnessDelta,
    fitnessRiseDays,
    fatigueData,
    fitnessLine,
    fatigueLine,
    fitnessScale,
    fatigueScale,
    showFatigueLine,
    period,
    formData,
    formZoneData,
    formTextData,
    hrvData,
    rhrData,
    hrvRead,
    rhrRead,
    showSparkline,
    supportingMetrics,
    isLoading: summaryLoading,
    refetch: refetchSummary,
  } = useSummaryCardData(startupData?.summaryCardData, {
    awaitPrecomputed: true,
    precomputedSparklines: startupData?.sparklines,
  });
  const { mounted: snapshotWebViewReady, onError: rearmSnapshotWebView } = useRearmingMount(
    SNAPSHOT_MOUNT_DELAY_MS,
    SNAPSHOT_MOUNT_RETRIES,
    { held: summaryCard.enabled && summaryLoading, boundMs: SNAPSHOT_HOLD_BOUND_MS }
  );
  if (PERF_DEBUG && performance.now() - t0 > 5)
    log.log(`  ⏱ useSummaryCardData: ${(performance.now() - t0).toFixed(1)}ms`);

  if (PERF_DEBUG) {
    const hookTime = performance.now() - renderStart;
    if (hookTime > 50) log.log(`  ⏱ Total hooks: ${hookTime.toFixed(1)}ms`);
  }

  // The ranges and facets read every stored body, so they wait for the panel or for a range already picked.
  const filterBounds = useFeedFilterBounds(
    selectedTypeGroups,
    panelOpen || !!(pickedDistance || pickedDuration || pickedClimb || pickedClimbPerKm)
  );
  // Choosing a sport narrows the bars to it, and a range set over the whole library is fitted to them.
  const sportSpan = filterBounds.data;
  const distanceRange = useMemo(
    () =>
      clampNumericRange(
        pickedDistance,
        measureBounds(sportSpan?.minDistance, sportSpan?.maxDistance)
      ),
    [pickedDistance, sportSpan]
  );
  const durationRange = useMemo(
    () =>
      clampNumericRange(
        pickedDuration,
        measureBounds(sportSpan?.minMovingTime, sportSpan?.maxMovingTime)
      ),
    [pickedDuration, sportSpan]
  );

  const climbSpan = useMemo(() => climbBoundsOf(sportSpan?.figures), [sportSpan]);
  const climbRange = useMemo(
    () => clampNumericRange(pickedClimb, climbSpan.climb),
    [pickedClimb, climbSpan]
  );
  const climbPerKmRange = useMemo(
    () => clampNumericRange(pickedClimbPerKm, climbSpan.climbPerKm),
    [pickedClimbPerKm, climbSpan]
  );

  // A search or a sport chip reads the engine over the whole library. The
  // windowed pages hold a few months at most, so filtering them answered "no
  // match" for any older activity. A range keeps its own windowed read, and it
  // narrows the feed all the same: its chips stay on screen and its count shows.
  const filter = useMemo(
    () => ({
      searchText: searchQuery,
      groups: selectedTypeGroups,
      range: feedRange,
      distance: distanceRange,
      duration: durationRange,
      climb: climbRange,
      climbPerKm: climbPerKmRange,
      labels: selectedLabels,
      importRun,
    }),
    [
      searchQuery,
      selectedTypeGroups,
      feedRange,
      distanceRange,
      durationRange,
      climbRange,
      climbPerKmRange,
      selectedLabels,
      importRun,
    ]
  );
  const size = useMemo(
    () => ({
      distance: distanceRange,
      duration: durationRange,
      climb: climbRange,
      climbPerKm: climbPerKmRange,
      labels: selectedLabels,
      importRun,
    }),
    [distanceRange, durationRange, climbRange, climbPerKmRange, selectedLabels, importRun]
  );
  const searching = isFeedSearch(filter);
  const filtered = isFeedFiltered(filter);
  useScrollToTopOnReselect('/', listRef);
  const search = useFeedSearch(searchQuery, selectedTypeGroups, feedRange, size);
  const filteredActivities = searching ? search.activities : allActivities;
  // The header's search field holds its own text, so clearing the query clears the field too.
  const searchBarRef = useRef<SearchBarCommands | null>(null);
  const clearFilters = useCallback(() => {
    searchBarRef.current?.clearText();
    setSearchQuery('');
    setSelectedTypeGroups(new Set());
    setFeedRange(null);
    setDistanceRange(null);
    setDurationRange(null);
    setClimbRange(null);
    setClimbPerKmRange(null);
    setSelectedLabels(new Set());
    setImportRun(null);
  }, []);
  const clearName = useCallback(() => {
    searchBarRef.current?.clearText();
    setSearchQuery('');
  }, []);
  const clearImport = useCallback(() => setImportRun(null), []);
  const filterChips = useFeedFilterChips(filter);
  const { data: libraryLabels } = useLibraryLabels();
  const openPanel = useCallback(() => setPanelOpen(true), []);
  const submitSearch = useCallback(() => {
    settleSearch();
    setPanelOpen(false);
  }, [settleSearch]);
  const closeSearch = useCallback(() => {
    setSearchQuery('');
    setPanelOpen(false);
  }, []);

  // What the feed draws when it has no cards. A first launch is its own case:
  // the query resolves empty long before the first sync has stored anything,
  // so every other loading state is already false by then. A first sync that
  // stopped short is another: the engine's reason says why nothing arrived.
  const syncState = useSyncState();
  const { running, failed, pausedUntilMs: retryAtMs } = useSyncHealth();
  const engineState = useEngineReadState();
  const emptyState = feedEmptyState({
    storedCount: filteredActivities.length,
    syncState: syncState ?? undefined,
    running,
    failed,
    retryAtMs,
    isError: searching ? search.isError : isError,
    isLoading: searching ? search.isLoading : isLoading,
    hasFilter: filtered,
    engine: engineState,
  });
  const standingBy = emptyState === 'standby';
  const hasFitnessSource = useHasFitnessSource();
  const summaryPhase = summaryCardPhase({
    enabled: summaryCard.enabled,
    emptyState,
    bundleLoading: summaryLoading,
    firstReadFailed: startupFailed && engineState === 'ready',
    holdsFitness: hasFitnessSource,
    hasFilter: filtered,
  });
  // The first-sync view carries the sync's progress, so the floating pill steps
  // aside while it is in front and comes back once the first cards land.
  useSyncPillYield(standingBy && isFeedFocused);
  const { isRefreshing: pullRefreshing, onRefresh: handleRefresh } = useFeedRefresh({
    refetchSummary,
    refreshStartupData,
    snapshotRef,
  });

  // Batch-fetch section highlights (PRs) for the whole loaded feed. Keying this
  // on the filtered list would re-read the bundle on every search keystroke,
  // and each card looks its own id up in the returned map anyway. A search
  // reaches activities no loaded page holds, so only those are added to it.
  const searchActivities = search.activities;
  const highlightIds = useMemo(() => {
    const loaded = allActivities.map((a: FeedCard) => a.id);
    if (!searching) return loaded;
    const held = new Set(loaded);
    const reached = searchActivities.filter((a) => !held.has(a.id)).map((a) => a.id);
    return reached.length === 0 ? loaded : [...loaded, ...reached];
  }, [allActivities, searching, searchActivities]);
  const {
    counts: sectionCountsMap,
    routes: routeHighlightsMap,
    strengthCards: strengthCardRows,
  } = useActivitySectionHighlights(highlightIds);
  const strengthCards = useStrengthCardData(strengthCardRows);

  // Load more when scrolling to the end, from whichever read the list holds
  const {
    hasNextPage: searchHasNextPage,
    isFetchingNextPage: searchFetchingNextPage,
    fetchNextPage: fetchNextSearchPage,
  } = search;
  const handleEndReached = useCallback(() => {
    if (searching) {
      if (searchHasNextPage && !searchFetchingNextPage) fetchNextSearchPage();
      return;
    }
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [
    searching,
    searchHasNextPage,
    searchFetchingNextPage,
    fetchNextSearchPage,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  ]);

  // A search answers newest first from the whole library, so only the
  // windowed feed has newer pages to reach for.
  const handleStartReached = useCallback(() => {
    if (!searching && hasPreviousPage && !isFetchingPreviousPage) {
      fetchPreviousPage();
    }
  }, [searching, hasPreviousPage, isFetchingPreviousPage, fetchPreviousPage]);

  const refreshControl = useMemo(
    () => <ScreenRefreshControl refreshing={pullRefreshing} onRefresh={handleRefresh} />,
    [pullRefreshing, handleRefresh]
  );

  // The line itself is part of the key: a re-ingest can replace a track while
  // keeping the same activity ids in the head of the feed.
  const rawPreviewTracks = startupData?.previewTracks;
  const previewTracksKey = useMemo(
    () =>
      rawPreviewTracks
        ? JSON.stringify([...rawPreviewTracks].map(([id, track]) => [id, track.points]))
        : 'none',
    [rawPreviewTracks]
  );
  const previewTracks = useStableBy(rawPreviewTracks, previewTracksKey);
  // Every read answers a new list, and a card redraws only when the arrangement moved.
  const rawStatLayout = startupData?.feedCardBlocks;
  const statLayoutKey = useMemo(
    () => (rawStatLayout ? JSON.stringify(rawStatLayout) : 'none'),
    [rawStatLayout]
  );
  const statLayout = useStableBy(rawStatLayout, statLayoutKey);
  const renderActivity = useCallback(
    ({ item, index }: { item: FeedCard; index: number }) => (
      <ActivityCard
        activity={item}
        index={index}
        snapshotRef={snapshotRef}
        startupTrack={previewTracks?.get(item.id)}
        snapshotReady={snapshotWebViewReady}
        colorScheme={isDark}
        sectionCounts={sectionCountsMap.get(item.id)}
        routeHighlight={routeHighlightsMap.get(item.id)}
        strengthData={strengthCards.get(item.id)}
        statLayout={statLayout}
        onStatLayoutChanged={refreshStartupData}
      />
    ),
    [
      snapshotWebViewReady,
      isDark,
      sectionCountsMap,
      routeHighlightsMap,
      strengthCards,
      previewTracks,
      statLayout,
      refreshStartupData,
    ]
  );

  // The list mounts two to three screens either side of the viewport so
  // scrolling does not blank. Generation is a different question, so the cards
  // near the viewport are published and a card asks for its render only when it
  // is one of them. The identity has to stay put or the list rejects it, which
  // is what the empty dependency list is for.
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { index: number | null | undefined }[] }) => {
      const indices = viewableItems
        .map((item) => item.index)
        .filter((index): index is number => index != null);
      setVisibleRange(
        indices.length > 0 ? { first: Math.min(...indices), last: Math.max(...indices) } : null
      );
    },
    []
  );

  const navigateToHeroMetric = useCallback(() => {
    navigateTo(summaryCardTarget(summaryCard.heroMetric));
  }, [summaryCard.heroMetric]);

  const handleScrollBeginDrag = useCallback(() => {
    scrollHold.onScrollBeginDrag();
  }, [scrollHold]);

  // The record button leaves on a downward scroll and comes back on an upward one. The
  // rule lives in fabVisibility; the state is a ref so a scroll event that changes nothing
  // does not render, and the state only re-renders when the button actually moves.
  const screenReader = useScreenReaderEnabled();
  const fabStateRef = useRef<FabVisibility>(FAB_VISIBILITY_START);
  const [fabShown, setFabShown] = useState(true);
  const handleFeedScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const scrollRange = Math.max(0, contentSize.height - layoutMeasurement.height);
      const next = fabVisibility(fabStateRef.current, contentOffset.y, scrollRange, screenReader);
      fabStateRef.current = next;
      setFabShown(next.shown);
    },
    [screenReader]
  );

  const selectLabel = useCallback(
    (label: string) => setSelectedLabels((previous) => toggleFeedLabel(previous, label)),
    []
  );

  const selectTypeGroup = useCallback((group: FeedGroup) => {
    setSelectedTypeGroups((previous) => {
      const next = new Set(previous);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }, []);

  // The search field is the header's, so it is there on the first frame.
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const headerOptions = useMemo(
    () => ({
      headerSearchBarOptions: {
        ref: searchBarRef,
        // iOS 26 puts the default in the bottom toolbar, under the app's own tab bar.
        placement: 'stacked' as const,
        placeholder: t('feed.searchPlaceholder'),
        autoCapitalize: 'none' as const,
        onFocus: openPanel,
        onChangeText: (event: { nativeEvent: { text: string } }) =>
          setSearchQuery(event.nativeEvent.text),
        // Submitting keeps the query and shuts the panel; cancelling or closing clears the query.
        onSearchButtonPress: submitSearch,
        onCancelButtonPress: closeSearch,
        onClose: closeSearch,
        tintColor: themePalette(isDark).actionPrimary,
        textColor: textPrimary,
        hintTextColor: textSecondary,
        headerIconColor: textPrimary,
      },
      headerRight: () => <TabHeaderActions trailing={<BackgroundJobsHeaderItem />} />,
    }),
    [t, isDark, textPrimary, textSecondary, openPanel, submitSearch, closeSearch]
  );

  const renderFilteredEmpty = useCallback(
    () => (
      <EmptyState
        testID="home-empty-state"
        icon="filter-remove-outline"
        title={t('feed.noActivitiesFor', {
          filters: filterSummary(
            t,
            searchQuery,
            filterChips.filter((chip) => chip.kind !== 'name').map((chip) => chip.label)
          ),
        })}
        actionLabel={t('common.clearFilters')}
        onAction={clearFilters}
        actionTestID="home-clear-filters"
      />
    ),
    [searchQuery, filterChips, clearFilters, t]
  );

  const renderSkeletons = useCallback(
    () => (
      <View testID="home-loading-skeletons">
        {[0, 1, 2].map((i) => (
          <ActivityCardSkeleton key={i} />
        ))}
      </View>
    ),
    []
  );

  const renderStandby = useCallback(() => <FeedFirstSyncStandby />, []);

  const { refetch: refetchSearch, error: searchError } = search;
  const renderError = useCallback(() => {
    return (
      <ErrorState
        error={searching ? searchError : error}
        fallbackKey="feed.failedToLoad"
        onRetry={() => (searching ? refetchSearch() : refetch())}
      />
    );
  }, [searching, searchError, error, refetchSearch, refetch]);

  const renderListEmpty = useCallback(() => {
    switch (emptyState) {
      case 'error':
        return renderError();
      case 'engineUnavailable':
        return <EngineUnavailableState />;
      case 'standby':
        return renderStandby();
      case 'skeletons':
        return renderSkeletons();
      case 'paused':
      case 'authExpired':
      case 'failed':
        return <FeedEmptyLibrary state={emptyState} onRetry={handleRefresh} />;
      default:
        return filtered ? (
          renderFilteredEmpty()
        ) : (
          <FeedEmptyLibrary state="empty" onRetry={handleRefresh} />
        );
    }
  }, [
    emptyState,
    filtered,
    handleRefresh,
    renderError,
    renderStandby,
    renderSkeletons,
    renderFilteredEmpty,
  ]);

  const loadingMore = searching ? search.isFetchingNextPage : isFetchingNextPage;
  // The device's own list is the fast path. The account is offered once that list has run out.
  const remoteOffered = shouldOfferRemoteSearch({
    filter,
    searchable: startupData?.remoteSearch ?? false,
    loading: searching ? search.isLoading : isLoading,
    hasMore: searching ? searchHasNextPage : hasNextPage,
    fetchingMore: loadingMore,
    failed: searching ? search.isError : isError,
  });
  const renderFooter = useCallback(
    () => (
      <>
        {loadingMore ? (
          <View style={styles.footerLoader}>
            <Spinner label={t('common.loadingMore')} />
            <Txt role="bodySmall" tone="secondary">
              {t('common.loadingMore')}
            </Txt>
          </View>
        ) : null}
        <FeedRemoteSearch filter={filter} offered={remoteOffered} />
      </>
    ),
    [loadingMore, t, filter, remoteOffered]
  );

  // Track what changes between renders to identify unnecessary re-renders
  const prevRenderState = useRef({
    isLoading: false,
    actLen: 0,
    refetching: false,
    dataRef: null as unknown,
    filteredRef: null as unknown,
  });
  // The render-state diff is instrumentation over the render, so every read and
  // write of it is a render-time ref access by construction. `PERF_DEBUG` is
  // `__DEV__`. Scoped by region for the same reason as the timer above.
  /* eslint-disable react-hooks/refs */
  if (PERF_DEBUG) {
    const prev = prevRenderState.current;
    const changes: string[] = [];
    if (prev.isLoading !== isLoading) changes.push(`isLoading:${prev.isLoading}→${isLoading}`);
    if (prev.actLen !== allActivities.length)
      changes.push(`activities:${prev.actLen}→${allActivities.length}`);
    if (prev.refetching !== isRefetching)
      changes.push(`refetching:${prev.refetching}→${isRefetching}`);
    if (prev.dataRef !== data) changes.push('data:newRef');
    if (prev.filteredRef !== filteredActivities) changes.push('filtered:newRef');
    prev.isLoading = isLoading;
    prev.actLen = allActivities.length;
    prev.refetching = isRefetching;
    prev.dataRef = data;
    prev.filteredRef = filteredActivities;

    const jsxStart = performance.now() - renderStart;
    if (jsxStart > 30)
      log.log(
        `  ⏱ Hooks→JSX: ${jsxStart.toFixed(0)}ms | activities: ${allActivities.length} | startup: ${startupData ? 'ready' : 'pending'}`
      );
    if (changes.length > 0) log.log(`  🔄 State changes: ${changes.join(', ')}`);
  }
  /* eslint-enable react-hooks/refs */

  // The summary card and the notices that sit with it. They are the list's first
  // cards, below the filter section, and scroll away with the feed at every text size.
  const headCards = (
    <>
      <View testID="home-head-cards" style={styles.homeCards}>
        <FeedOffers />
        {summaryPhase === 'skeleton' ? (
          <SummaryCardSkeleton
            heroMetric={heroMetric}
            showSparkline={showSparkline}
            showFatigueLine={showFatigueLine}
            supportingCount={supportingMetrics.length}
          />
        ) : summaryPhase === 'card' ? (
          <SummaryCard
            heroMetric={heroMetric}
            heroValue={heroValue}
            heroLabel={heroLabel}
            heroKeyColor={heroKeyColor}
            heroZone={heroZone}
            heroTrend={heroTrend}
            heroAccessibilityLabel={heroAccessibilityLabel}
            onHeroPress={navigateToHeroMetric}
            fitnessData={fitnessData}
            fitnessDelta={fitnessDelta}
            fitnessRiseDays={fitnessRiseDays}
            fatigueData={fatigueData}
            fitnessLine={fitnessLine}
            fatigueLine={fatigueLine}
            fitnessScale={fitnessScale}
            fatigueScale={fatigueScale}
            showFatigueLine={showFatigueLine}
            period={period}
            onPeriodPress={stepSummaryCardPeriod}
            formData={formData}
            formZoneData={formZoneData}
            formTextData={formTextData}
            hrvData={hrvData}
            rhrData={rhrData}
            hrvRead={hrvRead}
            rhrRead={rhrRead}
            showSparkline={showSparkline}
            newBestEffortsDays={startupData?.newBestEffortsDays}
            supportingMetrics={supportingMetrics}
          />
        ) : null}
      </View>
    </>
  );

  // Single layout path - no separate loading tree to avoid component tree swap and layout bounce
  return (
    <ScreenSafeAreaView testID="home-screen">
      <Stack.Screen options={headerOptions} />
      <FeedFilterPanel
        filter={filter}
        span={filterBounds.data}
        expanded={panelOpen}
        matchedCount={search.matchedCount}
        onExpand={openPanel}
        onRange={setFeedRange}
        onDistance={setDistanceRange}
        onDuration={setDurationRange}
        onClimb={setClimbRange}
        onClimbPerKm={setClimbPerKmRange}
        onToggleGroup={selectTypeGroup}
        libraryLabels={libraryLabels}
        onToggleLabel={selectLabel}
        onClearName={clearName}
        onClearImport={clearImport}
      />
      <FlatList
        ref={listRef}
        focusable={false}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={VIEWABILITY_CONFIG}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={scrollHold.onScrollEndDrag}
        onScroll={handleFeedScroll}
        scrollEventThrottle={16}
        onMomentumScrollBegin={scrollHold.onMomentumScrollBegin}
        onMomentumScrollEnd={scrollHold.onMomentumScrollEnd}
        testID="home-activity-list"
        data={filteredActivities}
        renderItem={renderActivity}
        keyExtractor={(item) => item.id}
        extraData={isDark}
        ListHeaderComponent={<>{headCards}</>}
        ListEmptyComponent={renderListEmpty}
        ListFooterComponent={renderFooter}
        contentContainerStyle={listContentStyle}
        // The native header and its stacked search field draw over the list on iOS, so the
        // system insets the first card below them.
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={refreshControl}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.5}
        onStartReached={handleStartReached}
        onStartReachedThreshold={0.5}
        maintainVisibleContentPosition={
          !searching && hasPreviousPage ? { minIndexForVisible: 0 } : undefined
        }
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        maxToRenderPerBatch={Platform.OS === 'ios' ? 4 : 3}
        windowSize={Platform.OS === 'ios' ? 7 : 5}
        initialNumToRender={2}
      />

      <RecordFAB visible={screenReader || fabShown} />

      {/* Hidden WebView for generating 3D terrain snapshots - deferred to avoid startup cost */}
      {snapshotWebViewReady ? (
        <ComponentErrorBoundary
          part="terrainSnapshots"
          debugName="3D Terrain Snapshots"
          onError={rearmSnapshotWebView}
        >
          <TerrainSnapshotWebView ref={snapshotRef} suspended={!isFeedFocused} />
        </ComponentErrorBoundary>
      ) : null}
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  // The list opens with its filter section scrolled exactly past and the head
  // cards at the top, so the gap above the first activity card is this padding.
  // The side inset is the activity card's margin, so the head cards and the
  // list share one edge, and no head card adds a margin of its own.
  homeCards: {
    paddingHorizontal: CARD_MARGIN,
    paddingBottom: CARD_MARGIN,
    gap: spacing.sm,
  },

  footerLoader: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
});

export const FeedScreen = withScreenBoundary(FeedScreenContent, 'Feed');
