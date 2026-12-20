/**
 * Routes list component.
 * Main list showing all route groups.
 *
 * Uses lightweight GroupSummary for list display (no activity IDs array).
 * Full group data is only loaded on detail page.
 */

import { listCountLabel, ROUTE_COUNT_KEYS } from '@/features/routes/lib/listCountLabel';
import React, { memo, useMemo, useRef } from 'react';
import { View, StyleSheet, FlatList } from 'react-native';
import type { FfiCatalogueEmptyReason, GroupWithPolyline } from 'veloqrs';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { filterSummary } from '@/shared/format/filterSummary';
import { Divider, EmptyState, ErrorState } from '@/shared/ui';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';
import { ListSkeleton, RowSkeleton } from '@/features/routes/components/RowSkeleton';
import { RouteRow } from './RouteRow';
import { CatalogueEmptyState } from './CatalogueEmptyState';
import {
  CatalogueListHeader,
  useListScrolled,
  type CatalogueWorkNotice,
  type NarrowingControl,
  type SyncedSpan,
} from './CatalogueListHeader';
import type { RouteGroup } from '@/types';
import { useNarrowingNames } from '@/features/routes/lib/useNarrowingNames';
import { batchGroupToRouteGroup } from '@/features/routes/lib/batchGroupToRouteGroup';
import {
  narrowingChips,
  NO_NARROWING,
  nearbyOptionLabel,
  rowProximity,
  type RoutesSortOption,
} from '@/features/routes/lib/routesScreenQuery';

export type { RoutesSortOption };

interface RoutesListProps {
  /** Callback when list is pulled to refresh */
  onRefresh?: () => void;
  /** Whether refresh is in progress */
  isRefreshing?: boolean;
  /** Pre-loaded groups with representative polylines from batch FFI call */
  batchGroups: GroupWithPolyline[];
  /** Callback to load more groups (pagination) */
  onLoadMore?: () => void;
  /** Whether more groups are available to load */
  hasMore?: boolean;
  /** When the position behind the Nearby order was taken, epoch milliseconds; null without one */
  positionAt?: number | null | undefined;
  /** Total routes count for the header summary */
  totalGroupCount?: number;
  /** Routes the search leaves, for the header beside the list. */
  shownGroupCount?: number;
  /** Active sort option */
  sortOption: RoutesSortOption;
  /** Called when sort changes */
  onSortChange: (next: RoutesSortOption) => void;
  /** The search term the engine filtered on */
  searchQuery: string;
  /** Called when the search term changes */
  onSearchChange: (next: string) => void;
  /** The sports the athlete has activities in, offered in the sport menu */
  sportOptions?: string[] | undefined;
  /** The sport the list is narrowed to, if any */
  sportType?: string | undefined;
  /** Called with the sport chosen, or undefined for all sports */
  onSportChange?: (next: string | undefined) => void;
  /** The narrowing controls and what they hold; absent offers none */
  narrow?: NarrowingControl | undefined;
  /** Clears the search and the sport together, from a list they have emptied */
  onClearFilters?: (() => void) | undefined;
  /** Engine data still loading - show skeletons instead of an empty state */
  isLoading?: boolean;
  /** The page read failed: shown with a retry, never as skeletons or an empty library */
  loadError?: unknown;
  /** Reads the page again after a failure */
  onRetry?: (() => void) | undefined;
  /** Why the engine holds no route at all, or null while it holds one */
  emptyReason?: FfiCatalogueEmptyReason | null | undefined;
  /** The span of activities synced, shown under the count */
  span?: SyncedSpan | null | undefined;
  /** The sync or held line, while it holds */
  workNotice?: CatalogueWorkNotice | null | undefined;
}

export const RoutesList = memo(function RoutesList({
  onRefresh,
  isRefreshing = false,
  batchGroups,
  onLoadMore,
  hasMore = false,
  totalGroupCount,
  shownGroupCount,
  sortOption,
  positionAt,
  onSortChange,
  isLoading = false,
  loadError,
  onRetry,
  emptyReason = null,
  span,
  workNotice,
  searchQuery,
  onSearchChange,
  sportOptions = [],
  sportType,
  onSportChange,
  onClearFilters,
  narrow,
}: RoutesListProps) {
  const { t } = useTranslation();
  const { scrolled, onScroll } = useListScrolled();
  const listRef = useRef<FlatList<RouteGroup>>(null);
  useScrollToTopOnReselect('/insights', listRef);

  // The engine searched and ordered the catalogue before it paged it, so the
  // rows arrive ready to render. Searching or sorting again here would read one
  // page and call it the library.
  const allGroups = useMemo(() => {
    return batchGroups.map(batchGroupToRouteGroup);
  }, [batchGroups]);
  const groups = allGroups;

  // Note: useFocusEffect refresh removed - useGroupSummaries subscribes to engine events
  // and automatically refreshes when data changes (e.g., after renaming on detail page)

  const sortOptions: { value: RoutesSortOption; label: string }[] = useMemo(
    () => [
      { value: 'nearby', label: nearbyOptionLabel(positionAt) },
      { value: 'activities', label: t('routes.sortActivities' as never) as string },
      { value: 'distance', label: t('routes.sortDistance' as never) as string },
      { value: 'name', label: t('routes.sortNameAZ' as never) as string },
    ],
    [t, positionAt]
  );

  const routeTotal = totalGroupCount ?? allGroups.length;
  const narrowNames = useNarrowingNames(narrow, 'routes');
  const usualTimeSet = narrowingChips(narrow?.value ?? NO_NARROWING, 'routes').includes(
    'usualTime'
  );
  const filtered =
    searchQuery.trim().length > 0 || sportType !== undefined || narrowNames.length > 0;
  const routeCountLabel = listCountLabel(
    t,
    ROUTE_COUNT_KEYS,
    shownGroupCount ?? routeTotal,
    routeTotal
  );

  const renderEmpty = () => {
    if (loadError && onRetry) {
      return <ErrorState error={loadError} onRetry={onRetry} testID="routes-load-failure" />;
    }

    if (isLoading) {
      return (
        <View style={styles.skeletonList}>
          <ListSkeleton rows={5} />
        </View>
      );
    }

    if (emptyReason) {
      return <CatalogueEmptyState reason={emptyReason} kind="routes" />;
    }

    if (filtered) {
      return (
        <EmptyState
          icon="filter-remove-outline"
          title={t('routes.noRoutesFor', {
            filters: filterSummary(t, searchQuery, [
              ...(sportType === undefined
                ? []
                : [t(`activityTypes.${sportType}` as never, sportType)]),
              ...narrowNames,
            ]),
          })}
          actionLabel={t('common.clearFilters')}
          onAction={onClearFilters}
          actionTestID="routes-clear-filters"
        />
      );
    }

    return (
      <EmptyState
        icon="map-marker-question-outline"
        title={t('routes.noMatchingRoutes')}
        description={t('routes.routesWithTwoPlus')}
      />
    );
  };

  const renderFooter = () => {
    if (groups.length === 0) return null;
    return <View>{hasMore ? <RowSkeleton /> : null}</View>;
  };

  return (
    <View style={styles.outerContainer}>
      {/* Search and sport filters - outside FlatList to prevent keyboard dismissal */}
      {((routeTotal > 0 && !emptyReason) ||
        searchQuery.length > 0 ||
        sportType !== undefined ||
        narrowNames.length > 0) && (
        <View style={styles.filterHeader}>
          <CatalogueListHeader
            kind="routes"
            searchQuery={searchQuery}
            onSearchChange={onSearchChange}
            searchPlaceholder={t('routes.searchRoutes' as never) as string}
            searchLabel={t('routes.searchRoutesLabel' as never) as string}
            countLabel={routeCountLabel}
            span={span}
            workNotice={workNotice}
            scrolled={scrolled}
            sportOptions={sportOptions}
            sportType={sportType}
            onSportChange={onSportChange}
            narrow={narrow}
            sort={
              groups.length > 1
                ? { value: sortOption, options: sortOptions, onChange: onSortChange }
                : null
            }
          />
        </View>
      )}
      <FlatList
        ref={listRef}
        testID="routes-list"
        data={groups}
        keyExtractor={(item) => item.id}
        renderItem={({ item, index }) => (
          <View testID={`route-row-${index}`}>
            <RouteRow
              route={item}
              navigable
              distanceFromUser={rowProximity(sortOption, item.nearbyDistance)}
              showUsualTime={usualTimeSet}
            />
          </View>
        )}
        ItemSeparatorComponent={RowSeparator}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        contentContainerStyle={groups.length === 0 ? styles.emptyList : styles.list}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onEndReached={hasMore ? onLoadMore : undefined}
        onEndReachedThreshold={0.5}
        // Performance optimisations
        removeClippedSubviews
        maxToRenderPerBatch={10}
        windowSize={5}
        initialNumToRender={8}
        refreshControl={
          onRefresh ? (
            <ScreenRefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />
          ) : undefined
        }
      />
    </View>
  );
});

/** The hairline between two rows, starting where their words do. */
function RowSeparator() {
  return <Divider inset="thumbnail" />;
}

const styles = StyleSheet.create({
  outerContainer: {
    flex: 1,
  },
  filterHeader: {
    marginBottom: 0,
  },
  list: {
    paddingTop: spacing.md,
    paddingBottom: spacing.xxl,
  },
  emptyList: {
    flexGrow: 1,
    paddingTop: spacing.md,
  },
  skeletonList: {
    paddingTop: spacing.md,
  },
});
