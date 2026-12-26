import { useTabFirstFrame } from '@/shared/debug/tabSwitchTiming';
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { settings, type FfiLayoutBlock } from 'veloqrs';
import { layoutBlockLabels, layoutReorders } from '@/shared/app/layoutBlockLabels';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  InfoButton,
  InlineNotice,
  ScreenSafeAreaView,
  type SwipeableTab,
  SwipeableTabs,
} from '@/shared/ui';
import { TabHeaderActions } from '@/shared/ui/TabHeaderActions';
import { BackgroundJobsHeaderItem } from '@/features/settings';
import { Badge } from '@/shared/ui/Badge';
import {
  aboutInsights,
  InsightsPanel,
  StrengthTab,
  useInsights,
  useReopenInsightOnFocus,
} from '@/features/insights';
import {
  RoutesList,
  type RoutesSortOption,
  SectionsList,
  type SectionsSortOption,
  useRoutesScreenData,
  DEFAULT_SECTION_HIDE_FLAGS,
  groupSortFor,
  routesBannerOf,
  sectionCountsOf,
  sectionFiltersFor,
  routeFiltersFor,
  NO_NARROWING,
  narrowingSortAfterWithin,
  type Narrowing,
  sectionSortFor,
  type SectionHideFlags,
  useRouteSettings,
  useWellnessLinksShown,
} from '@/features/routes';
import { useTheme } from '@/shared/app';
import { useSetOwnParams } from '@/shared/app/useSetOwnParams';
import { recentRecordWindow } from '../lib/insightsParamsFor';
import { useUserLocation } from '@/shared/app/useUserLocation';
import { strengthPeriodOf, useStrengthTabState } from '@/features/strength';
import type { StrengthPeriod } from '@/types';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { isExtendedFetchRunning } from '@/shared/app/extendedFetch';
import { formatTrackStage } from '@/shared/format/syncProgress';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useSyncRefreshNotice } from '@/shared/native/useSyncRefreshNotice';
import { useTrackStage } from '@/shared/native/useSyncStatus';
import { spacing } from '@/theme';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { trendSourceKind, useWellnessSource, wellnessSourceKind } from '@/features/wellness';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';

type TabType = 'insights' | 'strength' | 'routes' | 'sections';

function strengthPeriodLinkOf(param: string | undefined): { period: StrengthPeriod } | undefined {
  const period = strengthPeriodOf(param);
  return period ? { period } : undefined;
}

function InsightsScreenContent() {
  useTabFirstFrame('/insights');
  const { requestRefresh } = useSyncRefreshNotice();
  const perfEndRef = useRef<(() => void) | null>(null);
  perfEndRef.current = logScreenRender('InsightsScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { t } = useTranslation();
  const libraryWellnessKind = wellnessSourceKind(useWellnessSource());
  const intervalsServed = useLibraryOrigin().intervals;
  const { isDark } = useTheme();
  const {
    tab,
    insightId,
    period,
    sectionSport: linkedSport,
    recentRecords,
  } = useLocalSearchParams<{
    tab?: string;
    insightId?: string;
    period?: string;
    sectionSport?: string;
    recentRecords?: string;
  }>();
  const setParams = useSetOwnParams();
  const {
    insights,
    failed,
    retry,
    recentPrCounts,
    markAsSeen,
    hrvWithheldSince,
    servedRides,
    libraryEmpty,
    hrvSources,
  } = useInsights();
  // The about text names the sources of the readings the HRV trend used, the library's only
  // when the read carried no trend.
  const wellnessKind = trendSourceKind(hrvSources, libraryWellnessKind);
  const [layoutBlocks, setLayoutBlocks] = useState<FfiLayoutBlock[]>(() =>
    settings.screenLayout('insights')
  );
  const editLayout = useCallback(() => {
    void openLayoutSheet({
      screen: 'insights',
      title: t('layout.editTitle'),
      blocks: layoutBlocks,
      labels: layoutBlockLabels('insights', t),
      reorder: layoutReorders('insights'),
    }).then((changed) => {
      if (changed) {
        setLayoutBlocks(settings.screenLayout('insights'));
        retry();
      }
    });
  }, [layoutBlocks, t, retry]);
  const strengthTab = useStrengthTabState();
  const hasStrength = strengthTab !== 'hidden';
  const { location: userLocation, locationAt, requestPermission } = useUserLocation();
  const routeSortTouchedRef = useRef(false);
  const sectionSortTouchedRef = useRef(false);
  const [routeSort, setRouteSort] = useState<RoutesSortOption>(
    userLocation ? 'nearby' : 'activities'
  );
  const [sectionSort, setSectionSort] = useState<SectionsSortOption>(
    userLocation ? 'nearby' : 'visits'
  );

  // The sort, the search and the hide flags are the engine's query, not the
  // list's own state: it orders, filters and counts the catalogue before it
  // pages it.
  const [routeSearch, setRouteSearch] = useState('');
  const [sectionSearch, setSectionSearch] = useState('');
  const [routeSport, setRouteSport] = useState<string | undefined>(undefined);
  const [sectionSport, setSectionSport] = useState<string | undefined>(undefined);
  const [sectionHidden, setSectionHidden] = useState<SectionHideFlags>(DEFAULT_SECTION_HIDE_FLAGS);
  const wellnessLinksShown = useWellnessLinksShown();
  const recentWindow = useMemo(() => recentRecordWindow(), []);
  const [routeNarrowing, setRouteNarrowing] = useState<Narrowing>(NO_NARROWING);
  const [sectionNarrowing, setSectionNarrowing] = useState<Narrowing>(NO_NARROWING);
  const sectionFilters = useMemo(
    () => sectionFiltersFor(sectionHidden, wellnessLinksShown, recentWindow, sectionNarrowing),
    [sectionHidden, wellnessLinksShown, recentWindow, sectionNarrowing]
  );
  const routeFilters = useMemo(() => routeFiltersFor(routeNarrowing), [routeNarrowing]);
  const clearRouteFilters = useCallback(() => {
    setRouteSearch('');
    setRouteSport(undefined);
    setRouteNarrowing(NO_NARROWING);
  }, []);
  const clearSectionFilters = useCallback(() => {
    setSectionSearch('');
    setSectionSport(undefined);
    setSectionHidden(DEFAULT_SECTION_HIDE_FLAGS);
    setSectionNarrowing(NO_NARROWING);
  }, []);

  const routeSettings = useRouteSettings((s) => s.settings);
  const isRouteMatchingEnabled = routeSettings.enabled;

  const {
    data: routesData,
    status: routesStatus,
    error: routesReadError,
    retry: retryRoutesRead,
    loadMoreGroups,
    loadMoreSections,
    hasMoreGroups,
    hasMoreSections,
  } = useRoutesScreenData({
    groupLimit: 50,
    sectionLimit: 100,
    groupSort: groupSortFor(routeSort),
    groupSearch: routeSearch,
    sectionSort: sectionSortFor(sectionSort),
    sectionSearch,
    sectionFilters,
    routeFilters,
    groupSportType: routeSport,
    sectionSportType: sectionSport,
    userLocation,
  });

  const routesLoadError = routesStatus === 'error' ? routesReadError : null;
  const routeGroupCount = routesData?.groupCount ?? 0;
  const groupsDirty = routesData?.groupsDirty ?? false;
  const groupsHold = routesData?.groupsHold;

  const {
    total: totalSections,
    shown: shownSections,
    custom: customSectionCount,
  } = sectionCountsOf(routesData);

  const syncOldest = useSyncDateRange((s) => s.oldest);
  const syncNewest = useSyncDateRange((s) => s.newest);
  const isFetchingExtended = useSyncDateRange((s) => isExtendedFetchRunning(s.extendedFetch));
  const trackStage = useTrackStage();
  const isDataSyncing = trackStage !== null;

  const tabs = useMemo<SwipeableTab[]>(() => {
    const result: SwipeableTab[] = [
      {
        key: 'insights',
        label: t('insights.title', 'Insights'),
      },
    ];

    if (hasStrength) {
      result.push({
        key: 'strength',
        label: t('insights.strength', 'Strength'),
      });
    }

    if (isRouteMatchingEnabled) {
      result.push({
        key: 'routes',
        label: t('trainingScreen.routes'),
      });

      result.push({
        key: 'sections',
        label: t('trainingScreen.sections'),
      });
    }

    return result;
  }, [hasStrength, isRouteMatchingEnabled, t]);

  const availableTabKeys = useMemo(() => new Set(tabs.map((entry) => entry.key)), [tabs]);
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    // Deep-link from home insight chip - always lands on insights tab.
    if (insightId) return 'insights';
    if (tab === 'strength' && hasStrength) return 'strength';
    if (tab === 'routes' || tab === 'sections' || tab === 'insights') {
      return tab;
    }
    return 'insights';
  });

  // When the insightId param is present, ensure the insights tab is active.
  useEffect(() => {
    if (insightId) {
      setActiveTab('insights');
    }
  }, [insightId]);

  // Clear the insightId URL param after the panel reports it has opened the
  // matching insight, so back-nav doesn't reopen the sheet.
  const handleInsightOpened = useCallback(() => {
    setParams({ insightId: undefined });
  }, [setParams]);

  // Back from a tab screen an insight's sheet linked to reopens that sheet.
  const reopenInsight = useCallback((id: string) => setParams({ insightId: id }), [setParams]);
  useReopenInsightOnFocus(reopenInsight);

  // The list is marked seen when the tab loses focus, so a new row stays new
  // while the athlete is looking at it.
  useFocusEffect(
    useCallback(
      () => () => {
        markAsSeen();
      },
      [markAsSeen]
    )
  );

  // A category or sport family switched off from a card's sheet or a category page changes the
  // layout while this screen is behind it.
  useFocusEffect(
    useCallback(() => {
      const next = settings.screenLayout('insights');
      setLayoutBlocks((prev) => {
        const same =
          prev.length === next.length &&
          prev.every(
            (b, i) =>
              b.shown === next[i]?.shown &&
              b.sportFamilies.length === next[i]?.sportFamilies.length &&
              b.sportFamilies.every((f, j) => f.on === next[i]?.sportFamilies[j]?.on)
          );
        if (!same) retry();
        return same ? prev : next;
      });
    }, [retry])
  );

  // The param is cleared once applied, so a later push of the same tab changes
  // it again and the effect runs after the athlete has swiped elsewhere.
  useEffect(() => {
    if (!tab) return;
    if (availableTabKeys.has(tab)) {
      setActiveTab(tab as TabType);
      setParams({ tab: undefined });
    }
  }, [availableTabKeys, setParams, tab]);

  // The count row on Insights opens the Sections list narrowed to its sport and
  // its recent records, newest first. The params are read once and cleared, so
  // setting the filter by hand afterwards leaves the order alone.
  useEffect(() => {
    if (linkedSport === undefined && recentRecords === undefined) return;
    if (linkedSport !== undefined) setSectionSport(linkedSport);
    if (recentRecords === '1') {
      setSectionHidden((hidden) => ({ ...hidden, recentRecords: true }));
      sectionSortTouchedRef.current = true;
      setSectionSort('recent');
    }
    setParams({ sectionSport: undefined, recentRecords: undefined });
  }, [linkedSport, recentRecords, setParams]);

  // A link's period goes to the strength tab as a new object each time the
  // param arrives, so a second link naming the same period still applies. It is
  // taken during render so the tab's first read is the linked period, and an
  // unknown period leaves the tab's own choice alone.
  const [periodParam, setPeriodParam] = useState(period);
  const [strengthPeriodLink, setStrengthPeriodLink] = useState<
    { period: StrengthPeriod } | undefined
  >(() => strengthPeriodLinkOf(period));
  if (period !== periodParam) {
    setPeriodParam(period);
    const link = strengthPeriodLinkOf(period);
    if (link) setStrengthPeriodLink(link);
  }

  useEffect(() => {
    if (period !== undefined) setParams({ period: undefined });
  }, [period, setParams]);

  // A tab that is no longer offered falls back to insights, which is always
  // offered, so this converges on the render it runs in rather than committing
  // a frame with nothing selected.
  if (!availableTabKeys.has(activeTab)) {
    setActiveTab('insights');
  }

  useEffect(() => {
    if (userLocation && !routeSortTouchedRef.current) {
      setRouteSort('nearby');
    }
  }, [userLocation]);

  useEffect(() => {
    if (userLocation && !sectionSortTouchedRef.current) {
      setSectionSort('nearby');
    }
  }, [userLocation]);

  // Without a position the engine has nothing to rank by, so a list left on
  // Nearby falls back to its own default order.
  useEffect(() => {
    if (userLocation) return;
    setRouteSort((sort) => (sort === 'nearby' ? 'activities' : sort));
    setSectionSort((sort) => (sort === 'nearby' ? 'visits' : sort));
  }, [userLocation]);

  // The hook answers with the held position while it is fresh and asks for a new
  // one once it has expired, so Nearby always goes through it.
  const handleRouteSortChange = useCallback(
    async (next: RoutesSortOption) => {
      routeSortTouchedRef.current = true;
      if (next === 'nearby') {
        const loc = await requestPermission();
        if (!loc) return;
      }
      setRouteSort(next);
    },
    [requestPermission]
  );

  const handleSectionSortChange = useCallback(
    async (next: SectionsSortOption) => {
      sectionSortTouchedRef.current = true;
      if (next === 'nearby') {
        const loc = await requestPermission();
        if (!loc) return;
      }
      setSectionSort(next);
    },
    [requestPermission]
  );

  // Setting Within moves the order to Nearby until the athlete picks another;
  // any other control leaves the order alone.
  const narrowRoutes = useCallback(
    (next: Narrowing) => {
      if (next.withinKm !== undefined && next.withinKm !== routeNarrowing.withinKm) {
        routeSortTouchedRef.current = false;
        setRouteSort((sort) => narrowingSortAfterWithin(sort, false));
      }
      setRouteNarrowing(next);
    },
    [routeNarrowing.withinKm]
  );
  const narrowSections = useCallback(
    (next: Narrowing) => {
      if (next.withinKm !== undefined && next.withinKm !== sectionNarrowing.withinKm) {
        sectionSortTouchedRef.current = false;
        setSectionSort((sort) => narrowingSortAfterWithin(sort, false));
      }
      setSectionNarrowing(next);
    },
    [sectionNarrowing.withinKm]
  );
  const routeNarrow = useMemo(
    () => ({
      value: routeNarrowing,
      onChange: narrowRoutes,
      hasPosition: userLocation !== null && userLocation !== undefined,
      onNeedPosition: (km: number) => {
        void requestPermission().then((loc) => {
          if (loc) narrowRoutes({ ...routeNarrowing, withinKm: km });
        });
      },
      bounds: {
        lengthMinM: routesData?.routeLengthMinM,
        lengthMaxM: routesData?.routeLengthMaxM,
        usualTimeMinS: routesData?.routeUsualTimeMinS,
        usualTimeMaxS: routesData?.routeUsualTimeMaxS,
        climbPerKmMin: routesData?.routeClimbPerKmMin,
        climbPerKmMax: routesData?.routeClimbPerKmMax,
      },
    }),
    [routeNarrowing, narrowRoutes, userLocation, requestPermission, routesData]
  );
  const sectionNarrow = useMemo(
    () => ({
      value: sectionNarrowing,
      onChange: narrowSections,
      hasPosition: userLocation !== null && userLocation !== undefined,
      onNeedPosition: (km: number) => {
        void requestPermission().then((loc) => {
          if (loc) narrowSections({ ...sectionNarrowing, withinKm: km });
        });
      },
      bounds: {
        lengthMinM: routesData?.sectionLengthMinM,
        lengthMaxM: routesData?.sectionLengthMaxM,
      },
    }),
    [sectionNarrowing, narrowSections, userLocation, requestPermission, routesData]
  );

  const { oldestSyncedDate, newestSyncedDate } = useMemo(() => {
    const count = routesData?.activityCount ?? 0;
    if (count === 0) {
      return { oldestSyncedDate: null, newestSyncedDate: null };
    }
    return {
      oldestSyncedDate: syncOldest,
      newestSyncedDate: syncNewest,
    };
  }, [routesData?.activityCount, syncOldest, syncNewest]);

  const timelineSyncProgress = useMemo(() => {
    // The track work the engine reports, then the window download before it.
    const line = trackStage ? formatTrackStage(trackStage, t) : null;
    if (line) {
      return { message: line.countText ? `${line.text} (${line.countText})` : line.text };
    }
    if (isFetchingExtended) {
      return { message: t('mapScreen.loadingActivities') as string };
    }
    return null;
  }, [trackStage, isFetchingExtended, t]);

  // A regroup held behind the section rebuild is named still: the routes on
  // screen are the old catalogue's, and nothing is computing new ones yet.
  const routesBanner = useMemo(
    () =>
      routesBannerOf(
        { progress: timelineSyncProgress?.message ?? null, groupsDirty, groupsHold },
        t
      ),
    [timelineSyncProgress?.message, groupsDirty, groupsHold, t]
  );

  // The sync and held line, and the synced span, are the lists' own header
  // content: both pages read the same catalogue.
  const syncedSpan = useMemo(
    () => ({ oldestDate: oldestSyncedDate, newestDate: newestSyncedDate }),
    [oldestSyncedDate, newestSyncedDate]
  );
  const workNotice = useMemo(
    () => (routesBanner ? { text: routesBanner.text, busy: routesBanner.busy } : null),
    [routesBanner]
  );

  // Routes and sections are off, so their tabs are gone: this row on the list
  // is the way back on.
  const routesNotice = useMemo(
    () =>
      isRouteMatchingEnabled ? null : (
        <View style={styles.disabledHintRow}>
          <InlineNotice
            testID="routes-disabled-hint"
            tone="neutral"
            icon="map-marker-off-outline"
            title={t('insights.routesDisabledLine1', 'Routes & sections disabled')}
            detail={t('insights.routesDisabledLine2', 'Turn on routes and sections')}
            onPress={() => useRouteSettings.getState().setEnabled(true)}
            announce={false}
          />
        </View>
      ),
    [isRouteMatchingEnabled, t]
  );

  // Per-tab memos isolate re-render blast radius: changing insights
  // doesn't recreate routes/sections JSX and vice versa.
  const insightsPage = useMemo(
    () => (
      <InsightsPanel
        key="insights"
        insights={insights}
        libraryEmpty={libraryEmpty}
        failed={failed}
        onRetry={retry}
        hrvWithheldSince={hrvWithheldSince}
        recentPrCounts={recentPrCounts}
        recentRecordDays={recentWindow.days}
        initialInsightId={insightId}
        onInsightOpened={handleInsightOpened}
        onRefresh={requestRefresh}
        refreshing={isDataSyncing}
        routesNotice={routesNotice}
        layoutBlocks={layoutBlocks}
        onEditLayout={editLayout}
      />
    ),
    [
      insights,
      libraryEmpty,
      failed,
      retry,
      hrvWithheldSince,
      recentPrCounts,
      recentWindow,
      insightId,
      handleInsightOpened,
      requestRefresh,
      isDataSyncing,
      routesNotice,
      layoutBlocks,
      editLayout,
    ]
  );

  const routesPage = useMemo(
    () => (
      <View key="routes" style={styles.routeTabPage}>
        <RoutesList
          span={syncedSpan}
          workNotice={workNotice}
          onRefresh={requestRefresh}
          isRefreshing={isDataSyncing}
          batchGroups={routesData?.groups ?? []}
          onLoadMore={loadMoreGroups}
          hasMore={hasMoreGroups}
          totalGroupCount={routeGroupCount}
          shownGroupCount={routesData?.filteredGroupCount ?? routeGroupCount}
          sortOption={routeSort}
          positionAt={userLocation ? locationAt : null}
          onSortChange={handleRouteSortChange}
          searchQuery={routeSearch}
          onSearchChange={setRouteSearch}
          sportOptions={routesData?.availableSportTypes}
          sportType={routeSport}
          onSportChange={setRouteSport}
          onClearFilters={clearRouteFilters}
          narrow={routeNarrow}
          isLoading={!routesData}
          loadError={routesLoadError}
          onRetry={retryRoutesRead}
          emptyReason={routesData?.groupEmptyReason}
        />
      </View>
    ),
    [
      syncedSpan,
      workNotice,
      requestRefresh,
      isDataSyncing,
      routesData,
      routesLoadError,
      retryRoutesRead,
      loadMoreGroups,
      hasMoreGroups,
      routeGroupCount,
      routeSort,
      userLocation,
      locationAt,
      routeSearch,
      routeSport,
      handleRouteSortChange,
      clearRouteFilters,
      routeNarrow,
    ]
  );

  const sectionsPage = useMemo(
    () => (
      <View key="sections" style={styles.routeTabPage}>
        <SectionsList
          span={syncedSpan}
          workNotice={workNotice}
          batchSections={routesData?.sections}
          onLoadMore={loadMoreSections}
          hasMore={hasMoreSections}
          totalSectionCount={totalSections}
          shownSectionCount={shownSections}
          sortOption={sectionSort}
          positionAt={userLocation ? locationAt : null}
          onSortChange={handleSectionSortChange}
          searchQuery={sectionSearch}
          onSearchChange={setSectionSearch}
          sportOptions={routesData?.availableSportTypes}
          sportType={sectionSport}
          onSportChange={setSectionSport}
          hiddenFilters={sectionHidden}
          onHiddenFiltersChange={setSectionHidden}
          onClearFilters={clearSectionFilters}
          narrow={sectionNarrow}
          recentRecordDays={recentWindow.days}
          unacceptedAutoCount={routesData?.unacceptedAutoCount ?? 0}
          acceptedAutoCount={routesData?.acceptedAutoCount ?? 0}
          customSectionCount={customSectionCount}
          removedSectionCount={routesData?.removedCount ?? 0}
          retiredSectionCount={routesData?.ledgerRetiredCount ?? 0}
          isLoading={!routesData && !routesLoadError}
          loadError={routesLoadError}
          onRetry={retryRoutesRead}
          emptyReason={routesData?.sectionEmptyReason}
          onRefresh={requestRefresh}
          refreshing={isDataSyncing}
        />
      </View>
    ),
    [
      syncedSpan,
      workNotice,
      routesData,
      loadMoreSections,
      hasMoreSections,
      totalSections,
      shownSections,
      sectionSort,
      userLocation,
      locationAt,
      sectionSearch,
      sectionHidden,
      sectionSport,
      recentWindow,
      customSectionCount,
      handleSectionSortChange,
      clearSectionFilters,
      sectionNarrow,
      routesLoadError,
      retryRoutesRead,
      requestRefresh,
      isDataSyncing,
    ]
  );

  // The title is the native header's. Its trailing items say the screen is a beta, a 2026-04-11
  // decision, and open what the active page is about, then the jobs mark last, as on every tab.
  const headerOptions = useMemo(
    () => ({
      headerRight: () => (
        <TabHeaderActions trailing={<BackgroundJobsHeaderItem />}>
          <Badge
            tone="neutral"
            text={t('insights.beta')}
            isDark={isDark}
            testID="insights-beta-marker"
          />
          <InfoButton
            testID="insights-about-button"
            title={t('insights.aboutTitle')}
            explanation={aboutInsights(t, activeTab, wellnessKind, intervalsServed, servedRides)}
          />
        </TabHeaderActions>
      ),
    }),
    [isDark, t, activeTab, wellnessKind, intervalsServed, servedRides]
  );

  // One page per tab, in the tabs' own order. The strip renders page N for
  // tab N, so pages built on conditions of their own land under the wrong tab.
  const tabPages = useMemo(
    () =>
      tabs.map((tab) => {
        switch (tab.key as TabType) {
          case 'strength':
            return (
              <StrengthTab
                key="strength"
                awaitingDownload={strengthTab === 'awaiting' || strengthTab === 'downloading'}
                linkedPeriod={strengthPeriodLink}
                onRefresh={requestRefresh}
                refreshing={isDataSyncing}
              />
            );
          case 'routes':
            return routesPage;
          case 'sections':
            return sectionsPage;
          default:
            return insightsPage;
        }
      }),
    [
      tabs,
      insightsPage,
      routesPage,
      sectionsPage,
      strengthTab,
      strengthPeriodLink,
      requestRefresh,
      isDataSyncing,
    ]
  );

  return (
    <ScreenSafeAreaView testID="routes-screen">
      <Stack.Screen options={headerOptions} />
      <SwipeableTabs
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={(key) => setActiveTab(key as TabType)}
        isDark={isDark}
        lazy
      >
        {tabPages}
      </SwipeableTabs>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  disabledHintRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  routeTabPage: {
    flex: 1,
  },
});

export const InsightsScreen = withScreenBoundary(InsightsScreenContent, 'Insights');
