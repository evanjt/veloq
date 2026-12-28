/**
 * Sections list component.
 * Displays unified sections (auto-detected + custom + potential).
 *
 * Activity traces are pre-computed in Rust during section detection,
 * so no expensive on-the-fly computation is needed here.
 */

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, FlatList, Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Swipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useCutoverSummary } from '@/features/routes/hooks/useCutoverSummary';
import { useDetectionHold } from '@/features/routes/hooks/useDetectionHold';
import { CUTOVER_FAILURE_KEYS } from '@/features/routes/lib/cutoverPhaseKeys';
import { useElevationBackfill } from '@/features/routes/hooks/useElevationBackfill';
import { useTheme } from '@/shared/app';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { useTranslation } from 'react-i18next';
import { colors, darkColors, layout, opacity, spacing, themePalette, typography } from '@/theme';
import {
  DEFAULT_SECTION_HIDE_FLAGS,
  hidesBeyondDefault,
  nearbyOptionLabel,
  rowProximity,
  type SectionHideFlags,
  type SectionsSortOption,
} from '@/features/routes/lib/routesScreenQuery';
import { filterSummary } from '@/shared/format/filterSummary';
import { Button, Divider, EmptyState, ErrorState, useScrollEndInset } from '@/shared/ui';
import { ListSkeleton, RowSkeleton } from '@/features/routes/components/RowSkeleton';
import { SectionRow } from './SectionRow';
import { SectionSwipeAction, sectionSwipeAction, sectionSwipeKind } from './SectionSwipeAction';
import { SectionsListHeader } from './SectionsListHeader';
import {
  useListScrolled,
  type CatalogueWorkNotice,
  type NarrowingControl,
  type SyncedSpan,
} from './CatalogueListHeader';
import { CatalogueEmptyState } from './CatalogueEmptyState';
import { useNarrowingNames } from '@/features/routes/lib/useNarrowingNames';
import { useSectionCommands } from '@/features/routes/hooks/useCustomSections';
import { navigateTo } from '@/shared/app/navigation';
import {
  FLOW_ADD_ONE,
  FLOW_SECTION_OPEN,
  completeFlowAfterFrame,
  markFlow,
} from '@/shared/debug/flowTiming';
import { debug } from '@/shared/debug/debug';
import { engineErrorKey } from '@/shared/native/engineError';
import type { FrequentSection } from '@/types';
import {
  sections,
  type FfiCatalogueEmptyReason,
  type SectionArea,
  type SectionWithPolyline,
} from 'veloqrs';
import { Text } from 'react-native-paper';
import { useSectionAreas, useSectionRowStyle } from '@/features/routes/hooks/useSectionAreas';
import { groupByArea, ROW_STYLE_TEXT } from '@/features/routes/lib/sectionRowStyle';
import type { SectionRowStyle } from '@/features/settings';
import { convertSectionWithPolylineToApp } from '@/shared/ffi/sectionConversions';
import { rowIsUnchanged } from '@/shared/ui/rowMemo';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { isSectionRetired } from '@/features/routes/lib/sectionFacts';
import { removeSectionWithUndo, restoreSection } from '@/features/routes/lib/sectionVisibility';
import type { AccessibleAction } from '@/shared/ui/accessibleActions';
import { useScrollToTopOnReselect } from '@/shared/ui/tabReselect';

const log = debug.create('SectionsList');

/**
 * The engine's page as rows, in the order it gave them. A repeated id is shown
 * once, and a row the engine sent without its activity list or creation stamp
 * gets an empty list and the current time.
 */
function pageRows(batchSections: SectionWithPolyline[] | undefined): FrequentSection[] {
  const seenIds = new Set<string>();
  const rows: FrequentSection[] = [];
  for (const engine of batchSections ?? []) {
    const row = convertSectionWithPolylineToApp(engine);
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    rows.push({
      ...row,
      activityIds: row.activityIds || [],
      createdAt: row.createdAt || new Date().toISOString(),
    });
  }
  return rows;
}

interface SectionsListProps {
  /** Pre-loaded engine sections with polylines from batch FFI call */
  batchSections?: SectionWithPolyline[] | undefined;
  /** Callback to load more sections (pagination) */
  onLoadMore?: (() => void) | undefined;
  /** Whether more sections are available to load */
  hasMore?: boolean | undefined;
  /** Total section count from engine (for accurate filter badge counts) */
  totalSectionCount?: number | undefined;
  /** Sections the search and filters leave, for the header beside the list. */
  shownSectionCount?: number | undefined;
  /** When the position behind the Nearby order was taken, epoch milliseconds; null without one */
  positionAt?: number | null | undefined;
  /** Active sort option */
  sortOption: SectionsSortOption;
  /** Called when sort changes */
  onSortChange: (next: SectionsSortOption) => void;
  /** The search term the engine filtered on */
  searchQuery: string;
  /** Called when the search term changes */
  onSearchChange: (next: string) => void;
  /** The sports the athlete has activities in, offered as the sport chips */
  sportOptions?: string[] | undefined;
  /** The sport the list is narrowed to, if any */
  sportType?: string | undefined;
  /** Called with the sport chosen, or undefined for all sports */
  onSportChange?: (next: string | undefined) => void;
  /** Which kinds the engine is hiding */
  hiddenFilters: SectionHideFlags;
  /** The narrowing controls and what they hold; absent offers none */
  narrow?: NarrowingControl | undefined;
  /** Called when a filter chip is pressed */
  onHiddenFiltersChange: (next: SectionHideFlags) => void;
  /** The days a record counts as recent over, which offers the recent record filter */
  recentRecordDays?: number | undefined;
  /** Clears the search, the sport and the hide flags together, from a list they have emptied */
  onClearFilters?: (() => void) | undefined;
  /** Auto sections awaiting review, over the catalogue rather than the page */
  unacceptedAutoCount: number;
  /** Auto sections already accepted, over the catalogue rather than the page */
  acceptedAutoCount: number;
  /** Custom sections over the catalogue rather than the page */
  customSectionCount: number;
  /** Removed auto sections over the catalogue rather than the page */
  removedSectionCount: number;
  /** Sections the ledger retired, which gates the link to the retired screen */
  retiredSectionCount?: number | undefined;
  /** The page read failed: shown with a retry, never as an empty library */
  /** The engine page has not answered yet: show the skeleton, not the empty state. */
  isLoading?: boolean;
  loadError?: unknown;
  /** Reads the page again after a failure */
  onRetry?: (() => void) | undefined;
  /** Why the engine holds no section of any kind, or null while it holds one */
  emptyReason?: FfiCatalogueEmptyReason | null | undefined;
  /** Called when the athlete pulls the page down; without it the page offers no refresh */
  onRefresh?: (() => unknown) | undefined;
  /** A refresh or the sync it asked for is running */
  refreshing?: boolean | undefined;
  /** The span of activities synced, shown under the count */
  span?: SyncedSpan | null | undefined;
  /** The sync or held line, while it holds */
  workNotice?: CatalogueWorkNotice | null | undefined;
}

export type { SectionsSortOption };

/** A region header between rows, drawn only under the grouped row style. */
interface SectionListHeaderRow {
  header: true;
  id: string;
  label: string;
}

type SectionListRow = FrequentSection | SectionListHeaderRow;

function isHeaderRow(row: SectionListRow): row is SectionListHeaderRow {
  return 'header' in row;
}

interface SectionListItemProps {
  rowStyle?: SectionRowStyle | undefined;
  area?: SectionArea | undefined;
  index: number;
  item: FrequentSection;
  isDark: boolean;
  isDisabled: boolean;
  distanceFromUser?: number | null | undefined;
  onPress: (id: string) => void;
  onSwipeableOpen: (id: string) => void;
  onDelete: (item: FrequentSection) => void;
  onToggleHide: (item: FrequentSection) => void;
  swipeableRefs: React.MutableRefObject<Map<string, SwipeableMethods | null>>;
  t: (key: string) => string;
}

export const SectionListItem = memo(
  function SectionListItem({
    rowStyle,
    area,
    index,
    item,
    isDark,
    isDisabled,
    distanceFromUser,
    onPress,
    onSwipeableOpen,
    onDelete,
    onToggleHide,
    swipeableRefs,
    t,
  }: SectionListItemProps) {
    // The swipe button and the screen reader's action are one action, so the
    // label and the handler cannot drift apart.
    const swipeKind = sectionSwipeKind(item.sectionType, isDisabled);
    const rowAction = useMemo<AccessibleAction>(
      () =>
        sectionSwipeAction(swipeKind, t, () =>
          swipeKind === 'delete' ? onDelete(item) : onToggleHide(item)
        ),
      [swipeKind, item, onDelete, onToggleHide, t]
    );
    const rowActions = useMemo(() => [rowAction], [rowAction]);

    const renderRightActions = useCallback(
      (_progress: SharedValue<number>, drag: SharedValue<number>) => (
        <SectionSwipeAction kind={swipeKind} action={rowAction} drag={drag} />
      ),
      [swipeKind, rowAction]
    );

    return (
      <Swipeable
        ref={(ref) => {
          if (ref) {
            swipeableRefs.current.set(item.id, ref);
          } else {
            swipeableRefs.current.delete(item.id);
          }
        }}
        renderRightActions={renderRightActions}
        onSwipeableOpen={() => onSwipeableOpen(item.id)}
        overshootRight={false}
        friction={2}
      >
        <View
          testID={`section-row-${index}`}
          style={[
            styles.swipeableContent,
            isDark && styles.swipeableContentDark,
            isDisabled && styles.disabledSection,
          ]}
        >
          <SectionRow
            section={item}
            isDisabled={isDisabled}
            distanceFromUser={distanceFromUser}
            onPress={onPress}
            actions={rowActions}
            rowStyle={rowStyle}
            area={area}
          />
        </View>
      </Swipeable>
    );
  },
  (prev, next) =>
    rowIsUnchanged(
      {
        record: prev.item,
        extras: [prev.isDisabled, prev.isDark, prev.distanceFromUser, prev.rowStyle, prev.area],
      },
      {
        record: next.item,
        extras: [next.isDisabled, next.isDark, next.distanceFromUser, next.rowStyle, next.area],
      }
    )
);

export const SectionsList = memo(function SectionsList({
  batchSections,
  onLoadMore,
  hasMore = false,
  totalSectionCount,
  shownSectionCount,
  sortOption,
  positionAt,
  onSortChange,
  searchQuery,
  onSearchChange,
  sportOptions = [],
  sportType,
  onSportChange,
  hiddenFilters,
  narrow,
  onHiddenFiltersChange,
  onClearFilters,
  recentRecordDays,
  unacceptedAutoCount,
  acceptedAutoCount,
  customSectionCount,
  removedSectionCount,
  retiredSectionCount = 0,
  isLoading = false,
  loadError,
  onRetry,
  emptyReason = null,
  onRefresh,
  refreshing = false,
  span,
  workNotice,
}: SectionsListProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { scrolled, onScroll } = useListScrolled();
  const scrollEndInset = useScrollEndInset();
  const listRef = useRef<FlatList<SectionListRow>>(null);
  useScrollToTopOnReselect('/insights', listRef);

  // The engine ordered, searched, filtered and counted the catalogue before it
  // paged it, so the rows arrive ready to render and the two review counts come
  // with them. Doing any of it again here would read one page and call it the
  // library.
  // The list record already carries its polyline, so a row needs no call of
  // its own.
  const regularSections = useMemo(() => pageRows(batchSections), [batchSections]);

  const rowStyle = useSectionRowStyle();
  const sectionIds = useMemo(() => regularSections.map((row) => row.id), [regularSections]);
  const areas = useSectionAreas(sectionIds, rowStyle);
  const listRows = useMemo<SectionListRow[]>(() => {
    if (rowStyle !== 'grouped' || areas.size === 0) return regularSections;
    // The first band leads, then the regions by traversals.
    const band = regularSections.filter((row) => areas.get(row.id)?.inFirstBand);
    const rest = regularSections.filter((row) => !areas.get(row.id)?.inFirstBand);
    const { unplaced, groups } = groupByArea(rest, areas);
    const rows: SectionListRow[] = [];
    if (band.length > 0) {
      rows.push({ header: true, id: 'band', label: ROW_STYLE_TEXT.firstBand }, ...band);
    }
    rows.push(...unplaced);
    for (const group of groups) {
      rows.push(
        {
          header: true,
          id: `area-${group.rank}`,
          label: ROW_STYLE_TEXT.areaHeader(group.label, group.sections),
        },
        ...group.items
      );
    }
    return rows;
  }, [rowStyle, areas, regularSections]);

  const { removeSection } = useSectionCommands();
  const detectionHold = useDetectionHold();
  // A rebuild that failed leaves the old sections or the new ones in place and
  // owes itself again, so the list says so rather than reading as settled.
  const { phase: cutoverPhase } = useCutoverSummary();
  const cutoverFailure =
    CUTOVER_FAILURE_KEYS[cutoverPhase as keyof typeof CUTOVER_FAILURE_KEYS] ?? null;
  const elevationBackfill = useElevationBackfill();

  // Track open swipeable refs to close them when another opens
  const swipeableRefs = useRef<Map<string, SwipeableMethods | null>>(new Map());
  const openSwipeableRef = useRef<string | null>(null);

  // Toggle filter - pressing hides/shows that type
  const handleFilterPress = useCallback(
    (filterType: keyof SectionHideFlags) => {
      onHiddenFiltersChange({ ...hiddenFilters, [filterType]: !hiddenFilters[filterType] });
    },
    [hiddenFilters, onHiddenFiltersChange]
  );

  const handleClearKinds = useCallback(
    () => onHiddenFiltersChange({ ...DEFAULT_SECTION_HIDE_FLAGS }),
    [onHiddenFiltersChange]
  );

  useEffect(() => {
    if (!isLoading) completeFlowAfterFrame(FLOW_ADD_ONE);
  }, [isLoading, regularSections]);

  // Note: Activity traces are no longer pre-loaded to reduce memory usage
  // Each row draws the polyline its page carries

  // Navigate to section detail page
  const handleSectionPress = useCallback((id: string) => {
    markFlow(FLOW_SECTION_OPEN);
    navigateTo(`/section/${id}`);
  }, []);

  // Handle accepting all auto sections
  const [acceptAllResult, setAcceptAllResult] = useState<number | null>(null);
  useEffect(() => {
    if (acceptAllResult === null) return undefined;
    const timer = setTimeout(() => setAcceptAllResult(null), 3000);
    return () => clearTimeout(timer);
  }, [acceptAllResult]);
  const handleAcceptAll = useCallback(() => {
    confirmAction({
      title: t('sections.acceptAllSections'),
      message: t('sections.acceptAllConfirm', { count: unacceptedAutoCount }),
      confirmLabel: t('sections.acceptAllSections'),
      cancelLabel: t('common.cancel'),
      onConfirm: () => {
        // A null is a write that never ran, so it is said as a failure and never as a count.
        try {
          const count = sections.acceptAllSections() ?? null;
          if (count === null) {
            inform({
              title: t('sections.acceptAllFailedTitle'),
              message: t('engine.failure.database'),
            });
            return;
          }
          setAcceptAllResult(count);
        } catch (error) {
          inform({
            title: t('sections.acceptAllFailedTitle'),
            message: t(engineErrorKey(error, 'engine.failure.database')),
          });
        }
      },
    });
  }, [t, unacceptedAutoCount]);

  // The catalogue's own count, not the page's: a page the filters emptied is
  // not a library with no sections.
  const catalogueCount = totalSectionCount ?? regularSections.length;
  const narrowNames = useNarrowingNames(narrow, 'sections');
  const filtered =
    searchQuery.trim().length > 0 ||
    sportType !== undefined ||
    hidesBeyondDefault(hiddenFilters) ||
    narrowNames.length > 0;

  const renderEmpty = () => {
    if (loadError && onRetry) {
      return <ErrorState error={loadError} onRetry={onRetry} testID="sections-load-failure" />;
    }

    if (isLoading) {
      return (
        <View style={styles.skeletonList}>
          <ListSkeleton rows={5} />
        </View>
      );
    }

    if (emptyReason) {
      return <CatalogueEmptyState reason={emptyReason} kind="sections" />;
    }

    if (filtered) {
      const named = filterSummary(t, searchQuery, [
        ...(sportType === undefined ? [] : [t(`activityTypes.${sportType}` as never, sportType)]),
        ...narrowNames,
      ]);
      return (
        <EmptyState
          icon="filter-remove-outline"
          title={
            named
              ? t('routes.noSectionsFor', { filters: named })
              : t('routes.noSectionsMatchFilter')
          }
          actionLabel={t('common.clearFilters')}
          onAction={onClearFilters}
          actionTestID="sections-clear-filters"
        />
      );
    }

    // Every section the catalogue holds is one the default hides, the retired ones.
    return <EmptyState icon="filter-remove-outline" title={t('routes.noSectionsMatchFilter')} />;
  };

  const sortOptions: { value: SectionsSortOption; label: string }[] = useMemo(
    () => [
      { value: 'nearby', label: nearbyOptionLabel(positionAt) },
      { value: 'signature', label: t('routes.sortRelevance' as never) as string },
      { value: 'visits', label: t('routes.sortMostVisited' as never) as string },
      { value: 'recent', label: t('routes.sortRecent' as never) as string },
      { value: 'gain', label: t('routes.sortGain' as never) as string },
      { value: 'grade', label: t('routes.sortGrade' as never) as string },
      { value: 'distance', label: t('routes.sortDistance' as never) as string },
      { value: 'name', label: t('routes.sortNameAZ' as never) as string },
    ],
    [t, positionAt]
  );

  const displaySectionCount = catalogueCount;

  // Close any open swipeable when another opens
  const handleSwipeableOpen = useCallback((id: string) => {
    if (openSwipeableRef.current && openSwipeableRef.current !== id) {
      const previousSwipeable = swipeableRefs.current.get(openSwipeableRef.current);
      previousSwipeable?.close();
    }
    openSwipeableRef.current = id;
  }, []);

  // Remove or restore an auto section. Removal keeps it, so it runs at once with Undo.
  const handleToggleHide = useCallback(
    (item: FrequentSection) => {
      const swipeable = swipeableRefs.current.get(item.id);
      swipeable?.close();

      if (isSectionRetired(item)) {
        restoreSection(item.id, t);
      } else {
        removeSectionWithUndo(item.id, t);
      }
    },
    [t]
  );

  // Handle delete action for custom sections
  const handleDelete = useCallback(
    (item: FrequentSection) => {
      const swipeable = swipeableRefs.current.get(item.id);
      swipeable?.close();

      confirmAction({
        title: t('sections.deleteSection'),
        message: t('sections.deleteSectionConfirm', { name: item.name || item.id }),
        confirmLabel: t('common.delete'),
        cancelLabel: t('common.cancel'),
        destructive: true,
        onConfirm: async () => {
          try {
            await removeSection(item.id);
          } catch (error) {
            log.error('Failed to delete section:', error);
            inform({ title: t('sections.deleteFailedTitle'), message: t('sections.deleteFailed') });
          }
        },
      });
    },
    [removeSection, t]
  );

  const renderItem = useCallback(
    ({ item, index }: { item: SectionListRow; index: number }) =>
      isHeaderRow(item) ? (
        <Text
          testID={`sections-area-header-${item.id}`}
          style={[styles.areaHeader, { color: themePalette(isDark).textSecondary }]}
        >
          {item.label}
        </Text>
      ) : (
        <SectionListItem
          rowStyle={rowStyle}
          area={areas.get(item.id)}
          item={item}
          index={index}
          isDark={isDark}
          isDisabled={isSectionRetired(item)}
          distanceFromUser={rowProximity(sortOption, item.nearbyDistanceMeters)}
          onPress={handleSectionPress}
          onSwipeableOpen={handleSwipeableOpen}
          onDelete={handleDelete}
          onToggleHide={handleToggleHide}
          swipeableRefs={swipeableRefs}
          t={t as unknown as (key: string) => string}
        />
      ),
    [
      rowStyle,
      areas,
      isDark,
      sortOption,
      handleSectionPress,
      handleSwipeableOpen,
      handleDelete,
      handleToggleHide,
      t,
    ]
  );

  // Offered only once the ledger holds a retired section, and kept on an empty list since a
  // cutover can leave the list empty while its sections sit in the retired screen.
  const retiredLink =
    retiredSectionCount > 0 ? (
      <Button
        testID="sections-retired-link"
        variant="ghost"
        style={styles.retiredLink}
        onPress={() => navigateTo('/detection-preview?layer=retired')}
        icon="history"
        label={t('sectionHistory.seeRetired')}
      />
    ) : null;

  const renderFooter = () => {
    if (regularSections.length === 0) {
      return retiredLink ? <View>{retiredLink}</View> : null;
    }
    return (
      <View>
        {hasMore ? <RowSkeleton /> : null}
        {retiredLink}
        <Button
          testID="sections-named-corridors-link"
          variant="ghost"
          style={styles.retiredLink}
          onPress={() => navigateTo('/named-corridors')}
          icon="tag-outline"
          label={t('namedCorridors.link')}
        />
      </View>
    );
  };

  return (
    <View style={styles.outerContainer}>
      <View style={styles.header}>
        <SectionsListHeader
          span={span}
          workNotice={workNotice}
          scrolled={scrolled}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          displaySectionCount={displaySectionCount}
          shownSectionCount={shownSectionCount ?? displaySectionCount}
          unacceptedAutoCount={unacceptedAutoCount}
          acceptedAutoCount={acceptedAutoCount}
          acceptAllResult={acceptAllResult}
          detectionHold={detectionHold}
          cutoverFailure={cutoverFailure}
          elevationBackfill={elevationBackfill}
          onAcceptAll={handleAcceptAll}
          sportOptions={sportOptions}
          sportType={sportType}
          onSportChange={onSportChange}
          sort={
            regularSections.length > 1
              ? { value: sortOption, options: sortOptions, onChange: onSortChange }
              : null
          }
          customCount={customSectionCount}
          removedCount={removedSectionCount}
          hiddenFilters={hiddenFilters}
          onFilterPress={handleFilterPress}
          onClearKinds={handleClearKinds}
          recentRecordDays={recentRecordDays}
          narrow={narrow}
        />
      </View>

      <FlatList
        ref={listRef}
        testID={regularSections.length > 0 ? 'sections-list' : 'sections-list-empty'}
        style={styles.flatList}
        data={listRows}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ItemSeparatorComponent={RowSeparator}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        contentContainerStyle={[
          regularSections.length === 0 && styles.emptyList,
          { paddingBottom: layout.screenPadding + scrollEndInset },
        ]}
        ListHeaderComponentStyle={{ margin: 0, padding: 0 }}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        onEndReached={hasMore ? onLoadMore : undefined}
        onEndReachedThreshold={0.5}
        // Android clipping can leave this list resting off its top, with no way back
        removeClippedSubviews={Platform.OS === 'ios'}
        maxToRenderPerBatch={10}
        windowSize={5}
        initialNumToRender={8}
        refreshControl={
          onRefresh ? (
            <ScreenRefreshControl refreshing={refreshing} onRefresh={onRefresh} />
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
  flatList: {
    marginTop: 0,
  },
  emptyList: {
    flexGrow: 1,
  },
  header: {
    marginBottom: 0,
  },
  areaHeader: {
    ...typography.captionBold,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  retiredLink: {
    alignSelf: 'center',
    marginVertical: spacing.xs,
  },
  disabledSection: {
    opacity: opacity.dim,
  },
  swipeableContent: {
    backgroundColor: colors.surface,
  },
  swipeableContentDark: {
    backgroundColor: darkColors.surfacePage,
  },
  skeletonList: {
    paddingTop: spacing.md,
  },
});
