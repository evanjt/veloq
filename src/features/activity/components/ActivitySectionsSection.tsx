import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import type { ActivityLedgerChange, SectionEncounter } from 'veloqrs';
import type { SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import * as haptics from '@/shared/ui/haptics';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { useTranslation } from 'react-i18next';
import { SectionInlinePlot } from './SectionInlinePlot';
import { ActivityLedgerChanges } from './ActivityLedgerChanges';
import { findRowIndexAtPageY } from './scrubHitTest';
import {
  DataRangeFooter,
  removeSectionWithUndo,
  SectionSwipeAction,
  sectionSwipeAction,
  sectionSwipeKind,
} from '@/features/routes';
import { EmptyState, useBottomClearance, type AccessibleAction } from '@/shared/ui';
import { ChartKey } from '@/shared/charts';
import {
  groupSectionEncounters,
  hiddenListHeight,
  sectionFocusViewPosition,
  sectionGroupIndex,
  type SectionEncounterGroup,
} from '@/features/activity/lib/groupSectionEncounters';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { useRowPress } from '@/shared/app/rowFocus';
import { useSheetWindow } from '@/shared/app/TopSafeAreaContext';
import { spacing } from '@/theme';
import { debug } from '@/shared/debug/debug';
import type { SectionScrubHandlers } from '@/features/activity/lib/sectionScrubGesture';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';
import { Txt } from '@/shared/ui/Txt';
import {
  sectionsSummaryParts,
  type SectionsSummaryCounts,
} from '@/features/activity/lib/sectionsSummaryParts';

const log = debug.create('ActivitySectionsSection');

interface ActivitySectionsSectionProps {
  activityId: string;
  /** The activity's sport. Lap units follow it, not the section's label. */
  sportType?: string;
  encounters: SectionEncounter[];
  /** The summary line's counts, from the activity's detail read. Absent draws no line. */
  summaryCounts?: SectionsSummaryCounts | null;
  /** Section changes whose ledger rows name this activity */
  ledgerChanges?: readonly ActivityLedgerChange[] | undefined;
  isDark: boolean;
  isMetric: boolean;
  cacheDays: number;
  highlightedSectionId: string | null;
  onHighlightedSectionIdChange: (id: string | null) => void;
  removeSection: (sectionId: string) => Promise<void>;
  /** A section to bring into view and mark, such as one whose map marker was tapped */
  focusSectionId?: string | null;
  /** Called once the focus has been taken, so the same section can be focused again */
  onFocusHandled?: () => void;
}

const NO_LEDGER_CHANGES: readonly ActivityLedgerChange[] = [];

export const ActivitySectionsSection = React.memo(function ActivitySectionsSection({
  activityId,
  sportType,
  encounters,
  summaryCounts = null,
  ledgerChanges = NO_LEDGER_CHANGES,
  isDark,
  isMetric,
  cacheDays,
  highlightedSectionId,
  onHighlightedSectionIdChange,
  removeSection,
  focusSectionId = null,
  onFocusHandled,
}: ActivitySectionsSectionProps) {
  const { t } = useTranslation();
  const pageScroll = usePagerPageScrollProps();
  const openDetail = useOpenDetail();
  const bottomClearance = useBottomClearance();
  const sheetWindow = useSheetWindow();
  // The part of the list below the sheet's visible part at the stop it rests at, read when a
  // marker tap scrolls. It pads the list's foot so a card near the end can still reach the
  // visible part.
  const [hiddenBelow, setHiddenBelow] = useState(0);
  const { selection, press: pressRow } = useRowPress();
  // A scrub marks its row while it lasts, and the section a tap holds otherwise.
  const markedSectionId =
    highlightedSectionId ?? (selection?.kind === 'section' ? selection.id : null);

  // Track open swipeable refs to close them when another opens
  const swipeableRefs = useRef<Map<string, SwipeableMethods | null>>(new Map());
  const openSwipeableRef = useRef<string | null>(null);

  // One card per section, however many directions the activity crossed it in.
  const groups = useMemo(() => groupSectionEncounters(encounters), [encounters]);

  // Close any open swipeable when another opens
  const handleSwipeableOpen = useCallback((sectionId: string) => {
    if (openSwipeableRef.current && openSwipeableRef.current !== sectionId) {
      const previousSwipeable = swipeableRefs.current.get(openSwipeableRef.current);
      previousSwipeable?.close();
    }
    openSwipeableRef.current = sectionId;
  }, []);

  const handleDisable = useCallback(
    (sectionId: string) => {
      swipeableRefs.current.get(sectionId)?.close();
      removeSectionWithUndo(sectionId, t);
    },
    [t]
  );

  const handleDelete = useCallback(
    (group: SectionEncounterGroup) => {
      confirmAction({
        title: t('sections.deleteSection'),
        message: t('sections.deleteSectionConfirm', { name: group.sectionName }),
        confirmLabel: t('common.delete'),
        cancelLabel: t('common.cancel'),
        destructive: true,
        onConfirm: async () => {
          swipeableRefs.current.get(group.sectionId)?.close();
          try {
            await removeSection(group.sectionId);
          } catch (error) {
            if (__DEV__) console.error('Failed to delete section:', error);
            inform({ title: t('sections.deleteFailedTitle'), message: t('sections.deleteFailed') });
          }
        },
      });
    },
    [removeSection, t]
  );

  // ----- Drag-to-scrub state -----
  // After a hold on a row's plot, pan-drag up/down moves the highlight through rows.
  // FlatList scroll is disabled while scrubbing, and auto-scrolls near the edges.
  //
  // Hit testing is pure arithmetic against row 0's measured pageY and one
  // row-height sample: index = floor((fingerY - firstRowTopY + scrollOffset) / rowHeight).
  // Anchoring on the first row (rather than listTop + paddingTop) removes
  // off-by-one drift caused by parent transforms / safe-area insets / etc.
  const [isScrubbing, setIsScrubbing] = useState(false);
  // Shared value mirror of isScrubbing - gesture worklets run on the UI thread
  // where JS refs aren't visible, so we need a SharedValue they can read.
  const isScrubbingSV = useSharedValue(false);

  const flatListRef = useRef<FlatList<SectionEncounterGroup> | null>(null);
  const listContainerRef = useRef<ViewInstance | null>(null);
  // Window-Y of the list container - only used for the auto-scroll edge
  // detection (am I near the top/bottom of the visible list area?).
  const listTopYRef = useRef(0);
  const listHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  // The anchor point for hit-testing: row 0's window-Y at scroll offset zero,
  // measured directly at scrub start. The measure returns the window-Y at the
  // offset the list had then, so the offset is added back to make the anchor
  // hold as the list scrolls. Null until a measure has set it.
  const firstRowRef = useRef<ViewInstance | null>(null);
  const firstRowTopYRef = useRef<number | null>(null);
  // The list's laid-out content height, which bounds how far auto-scroll may go.
  const contentHeightRef = useRef(0);
  // Every card's measured height, keyed by section id. A section crossed both ways
  // renders one row per direction, so cards are not all the same height. A card
  // reports only when its layout changes, so these heights outlive a re-read that
  // hands back the same sections in a new array: only a section that left the list
  // is dropped. The first card's height is kept as a uniform fallback for the
  // frames before every card has reported.
  const rowHeightsRef = useRef<Map<string, number>>(new Map());
  const rowHeightRef = useRef(0);
  const autoScrollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoScrollDirectionRef = useRef<0 | 1 | -1>(0);

  const handleRowHeight = useCallback((sectionId: string, height: number) => {
    if (height <= 0) return;
    rowHeightsRef.current.set(sectionId, height);
    if (rowHeightRef.current === 0) {
      rowHeightRef.current = height;
    }
  }, []);

  const handleFirstRowRef = useCallback((ref: ViewInstance | null) => {
    firstRowRef.current = ref;
  }, []);

  // Resolve row 0's current window-Y via measureInWindow and store it as the
  // content anchor. Called at scrub start so any outer-page scroll or layout
  // change since mount is picked up. The list's own scroll offset is read
  // with the measure: the measured y already has that offset applied, so it
  // is added back, or the hit test would count the scroll twice.
  const remeasureFirstRow = useCallback((): Promise<void> => {
    return new Promise((resolve) => {
      const ref = firstRowRef.current;
      if (!ref?.measureInWindow) {
        resolve();
        return;
      }
      const offsetAtMeasure = scrollOffsetRef.current;
      ref.measureInWindow((_x: number, y: number) => {
        firstRowTopYRef.current = y + offsetAtMeasure;
        resolve();
      });
    });
  }, []);

  const handleListLayout = useCallback((e: LayoutChangeEvent) => {
    listHeightRef.current = e.nativeEvent.layout.height;
  }, []);

  const handleContentSizeChange = useCallback((_width: number, height: number) => {
    contentHeightRef.current = height;
  }, []);

  // Map a finger window-Y to a card index by walking the measured card
  // heights. A card is one section, so its id identifies the row to the
  // upstream consumers that key off sectionId - the map among them.
  const nullMatchLoggedRef = useRef(false);
  const findRowAtPageY = useCallback(
    (pageY: number): { sectionId: string } | null => {
      const anchor = firstRowTopYRef.current;
      if (anchor === null) return null;
      const idx = findRowIndexAtPageY({
        pageY,
        firstRowTopY: anchor,
        rowHeight: rowHeightRef.current,
        rowHeights: groups.map((group) => rowHeightsRef.current.get(group.sectionId) ?? 0),
        scrollOffset: scrollOffsetRef.current,
        rowCount: groups.length,
      });
      if (idx === null) {
        if (!nullMatchLoggedRef.current) {
          nullMatchLoggedRef.current = true;
          log.log('[scrub] no-match pageY=', Math.round(pageY));
        }
        return null;
      }
      return { sectionId: groups[idx].sectionId };
    },
    [groups]
  );

  // Only log when the resolved row actually changes - keeps drag output readable.
  const lastLoggedRowRef = useRef<string | null>(null);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollIntervalRef.current != null) {
      clearInterval(autoScrollIntervalRef.current);
      autoScrollIntervalRef.current = null;
    }
    autoScrollDirectionRef.current = 0;
  }, []);

  // A card is one section, so the section id identifies the row on its own.
  const applyRow = useCallback(
    (row: { sectionId: string } | null) => {
      onHighlightedSectionIdChange(row?.sectionId ?? null);
    },
    [onHighlightedSectionIdChange]
  );

  const ensureAutoScroll = useCallback(
    (direction: 0 | 1 | -1, lastPageY: number) => {
      if (direction === 0) {
        stopAutoScroll();
        return;
      }
      if (autoScrollDirectionRef.current === direction) return;
      stopAutoScroll();
      autoScrollDirectionRef.current = direction;
      autoScrollIntervalRef.current = setInterval(() => {
        const delta = direction * 6; // slow, readable drift
        // Bounded by the content, so the offset stops at the end of the list
        // rather than running on while nothing moves. Until the content has
        // been laid out there is no bound to apply.
        const contentHeight = contentHeightRef.current;
        const furthest =
          contentHeight > 0 ? Math.max(0, contentHeight - listHeightRef.current) : Infinity;
        const next = Math.min(furthest, Math.max(0, scrollOffsetRef.current + delta));
        scrollOffsetRef.current = next;
        flatListRef.current?.scrollToOffset({ offset: next, animated: false });
        const row = findRowAtPageY(lastPageY);
        if (row) applyRow(row);
      }, 16);
    },
    [applyRow, findRowAtPageY, stopAutoScroll]
  );

  const handleScrubMove = useCallback(
    (pageY: number) => {
      const row = findRowAtPageY(pageY);
      const sectionId = row?.sectionId ?? null;
      if (sectionId !== lastLoggedRowRef.current) {
        log.log('[scrub] move → row', sectionId, 'pageY=', Math.round(pageY));
        lastLoggedRowRef.current = sectionId;
      }
      if (row) applyRow(row);
      const relY = pageY - listTopYRef.current;
      const edge = 70;
      if (relY < edge) ensureAutoScroll(-1, pageY);
      else if (relY > listHeightRef.current - edge) ensureAutoScroll(1, pageY);
      else ensureAutoScroll(0, pageY);
    },
    [applyRow, ensureAutoScroll, findRowAtPageY]
  );
  const scrubMoveOnJS = useGestureCallback(handleScrubMove);

  const handleScrubEnd = useCallback(() => {
    log.log('[scrub] end');
    lastLoggedRowRef.current = null;
    nullMatchLoggedRef.current = false;
    stopAutoScroll();
    setIsScrubbing(false);
    isScrubbingSV.value = false;
    applyRow(null);
  }, [applyRow, stopAutoScroll, isScrubbingSV]);
  const scrubEndOnJS = useGestureCallback(handleScrubEnd);

  useEffect(() => () => stopAutoScroll(), [stopAutoScroll]);

  // A re-read hands back new group objects for the same sections, and their rows
  // do not re-layout, so the heights stay. Only the sections that left are dropped.
  // With none left, a new activity's first card measures the uniform fallback again.
  useEffect(() => {
    const present = new Set(groups.map((group) => group.sectionId));
    for (const sectionId of rowHeightsRef.current.keys()) {
      if (!present.has(sectionId)) rowHeightsRef.current.delete(sectionId);
    }
    if (rowHeightsRef.current.size === 0) rowHeightRef.current = 0;
    // The anchor is re-measured at the next scrub start.
    firstRowTopYRef.current = null;
  }, [groups]);

  // ----- Focus from a map marker -----
  // The tapped section's card scrolls to the middle; the held selection marks it. The scroll
  // waits a frame, since the tab may mount with the tap. The focus is reported handled only once
  // the scroll has been issued: a sheet that re-presents unmounts the list in between, and the
  // held focus is what makes the remounted list scroll.
  const focusFrameRef = useRef<number | null>(null);
  const focusRetriesRef = useRef(0);

  // The list is laid out at the sheet's full height, and its top part shows at the stop the sheet
  // rests at. The card is centred in that visible part, read from the list's window position,
  // which is refreshed as a focus starts and so is current by the frame the scroll runs in.
  const refreshListTop = useCallback(() => {
    listContainerRef.current?.measureInWindow?.((_x: number, y: number) => {
      listTopYRef.current = y;
    });
  }, []);

  const scrollToGroup = useCallback(
    (index: number) => {
      const listHeight = listHeightRef.current;
      const visibleHeight = sheetWindow.height - listTopYRef.current - sheetWindow.bottomInset;
      setHiddenBelow(hiddenListHeight(listHeight, visibleHeight));
      const sectionId = groups[index]?.sectionId;
      const ownHeight = sectionId === undefined ? undefined : rowHeightsRef.current.get(sectionId);
      flatListRef.current?.scrollToIndex({
        index,
        viewPosition: sectionFocusViewPosition({
          listHeight,
          visibleHeight,
          rowHeight: ownHeight ?? rowHeightRef.current,
        }),
        animated: true,
      });
    },
    [groups, sheetWindow.height, sheetWindow.bottomInset]
  );

  useEffect(() => {
    if (!focusSectionId) return;
    const index = sectionGroupIndex(groups, focusSectionId);
    if (index === null) return;
    focusRetriesRef.current = 0;
    refreshListTop();
    if (focusFrameRef.current != null) cancelAnimationFrame(focusFrameRef.current);
    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;
      scrollToGroup(index);
      onFocusHandled?.();
    });
  }, [focusSectionId, groups, onFocusHandled, refreshListTop, scrollToGroup]);

  useEffect(
    () => () => {
      if (focusFrameRef.current != null) cancelAnimationFrame(focusFrameRef.current);
    },
    []
  );

  // Cards differ in height and only the first few are rendered, so a card
  // further down has no measured offset yet. Jump to its estimated offset,
  // which renders it, then scroll to it on the next frame.
  const handleScrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      if (focusRetriesRef.current >= 8) return;
      focusRetriesRef.current += 1;
      flatListRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      focusFrameRef.current = requestAnimationFrame(() => {
        focusFrameRef.current = null;
        scrollToGroup(index);
      });
    },
    [scrollToGroup]
  );

  // Start scrub from a page-Y position (invoked from Pan onStart after activateAfterLongPress).
  const startScrubAt = useCallback(
    (pageY: number) => {
      // Refresh row 0's window-Y once - the outer activity page may have
      // scrolled since mount. Single measureInWindow round-trip, not one per row.
      remeasureFirstRow().then(() => {
        const row = findRowAtPageY(pageY);
        log.log(
          '[scrub] onStart pageY=',
          Math.round(pageY),
          'firstRowTopY=',
          firstRowTopYRef.current === null ? 'unmeasured' : Math.round(firstRowTopYRef.current),
          'rowH=',
          Math.round(rowHeightRef.current),
          'scrollOffset=',
          Math.round(scrollOffsetRef.current),
          'row=',
          row
        );
        if (!row) return;
        haptics.light();
        applyRow(row);
        setIsScrubbing(true);
        isScrubbingSV.value = true;
      });
    },
    [applyRow, findRowAtPageY, isScrubbingSV, remeasureFirstRow]
  );
  const startScrubAtOnJS = useGestureCallback(startScrubAt);

  // The scrub lives on each row's plot, which builds its own gesture from these
  // handlers. Relays keep them stable, so a scrub tick re-renders no row.
  const scrubHandlers = useMemo<SectionScrubHandlers>(
    () => ({ start: startScrubAtOnJS, move: scrubMoveOnJS, end: scrubEndOnJS }),
    [startScrubAtOnJS, scrubMoveOnJS, scrubEndOnJS]
  );

  const handleContainerLayout = useCallback((_e: LayoutChangeEvent) => {
    // Capture the list container's window-Y on mount. Scrub start re-measures
    // only the first row, so an outer-page scroll since this fired leaves it stale.
    listContainerRef.current?.measureInWindow?.((_x: number, y: number) => {
      listTopYRef.current = y;
    });
  }, []);

  const handleSectionOpen = useCallback(
    (sectionId: string) => {
      openDetail({ kind: 'section', id: sectionId, params: { activityId } });
    },
    [activityId, openDetail]
  );

  // A row shows its section on the map first, and opens its card once it is marked.
  const handleSectionPress = useCallback(
    (sectionId: string) =>
      pressRow({ kind: 'section', id: sectionId }, () => handleSectionOpen(sectionId)),
    [pressRow, handleSectionOpen]
  );

  // The swipe button and the screen reader's action are one action, so the
  // label and the handler cannot drift apart.
  const sectionAction = useCallback(
    (group: SectionEncounterGroup): AccessibleAction => {
      const kind = sectionSwipeKind(group.sectionType, false);
      return sectionSwipeAction(kind, t, () =>
        kind === 'delete' ? handleDelete(group) : handleDisable(group.sectionId)
      );
    },
    [handleDelete, handleDisable, t]
  );
  const sectionActions = useCallback(
    (group: SectionEncounterGroup) => [sectionAction(group)],
    [sectionAction]
  );

  // Render swipe actions for section cards
  const renderSectionSwipeActions = useCallback(
    (group: SectionEncounterGroup, _progress: SharedValue<number>, drag: SharedValue<number>) => (
      <SectionSwipeAction
        kind={sectionSwipeKind(group.sectionType, false)}
        action={sectionAction(group)}
        drag={drag}
      />
    ),
    [sectionAction]
  );

  // The newest change of each section the activity has a row for, which the row draws. The
  // changes arrive newest first. What has no row is left for the footer.
  const { rowChanges, footerChanges } = useMemo(() => {
    const onRow = new Set(groups.map((group) => group.sectionId));
    const newest = new Map<string, ActivityLedgerChange>();
    const rest: ActivityLedgerChange[] = [];
    for (const change of ledgerChanges) {
      if (!onRow.has(change.sectionId)) rest.push(change);
      else if (!newest.has(change.sectionId)) newest.set(change.sectionId, change);
    }
    return { rowChanges: newest, footerChanges: rest };
  }, [groups, ledgerChanges]);

  const handleChangeOpen = useCallback(
    (change: ActivityLedgerChange) => {
      openDetail({
        kind: 'section-history',
        id: change.sectionId,
        params: { event: String(change.eventId) },
      });
    },
    [openDetail]
  );

  // FlatList key extractor
  const keyExtractor = useCallback((item: SectionEncounterGroup) => item.sectionId, []);

  // FlatList render item
  const renderEncounterItem = useCallback(
    ({ item, index }: { item: SectionEncounterGroup; index: number }) => {
      return (
        <SectionInlinePlot
          group={item}
          activityId={activityId}
          sportType={sportType}
          index={index}
          isHighlighted={markedSectionId === item.sectionId}
          isDark={isDark}
          isMetric={isMetric}
          onPress={handleSectionPress}
          onOpen={handleSectionOpen}
          onSwipeableOpen={handleSwipeableOpen}
          onRowHeight={handleRowHeight}
          firstRowRef={handleFirstRowRef}
          renderRightActions={renderSectionSwipeActions}
          actionsFor={sectionActions}
          scrubHandlers={scrubHandlers}
          swipeableRefs={swipeableRefs}
          change={rowChanges.get(item.sectionId)}
          onOpenChange={handleChangeOpen}
        />
      );
    },
    [
      activityId,
      sportType,
      markedSectionId,
      isDark,
      isMetric,
      handleSectionPress,
      handleSectionOpen,
      handleSwipeableOpen,
      handleRowHeight,
      handleFirstRowRef,
      renderSectionSwipeActions,
      sectionActions,
      scrubHandlers,
      swipeableRefs,
      rowChanges,
      handleChangeOpen,
    ]
  );

  // Render empty state for section list
  const renderSectionsListEmpty = useCallback(() => {
    return (
      <EmptyState
        variant="compact"
        icon="road-variant"
        title={t('activityDetail.noMatchedSections')}
        description={t('activityDetail.noMatchedSectionsDescription')}
      />
    );
  }, [t]);

  // One caption line of what the activity's sections came to, then the reticle that marks this
  // activity on each row's sparkline, keyed once above the rows.
  const summaryLine = useMemo(() => {
    const parts = summaryCounts ? sectionsSummaryParts(summaryCounts) : [];
    return parts
      .map((part) => {
        switch (part.kind) {
          case 'total':
            return t('sections.summaryTotal', { count: part.n });
          case 'prs':
            return t('sections.summaryPrs', { count: part.n });
          case 'faster':
            return t('sections.summaryFaster', { count: part.n });
          case 'changed':
            return t('sections.summaryChanged', { count: part.n });
          case 'unchanged':
            return t('sections.summaryUnchanged');
          case 'checking':
            return t('sections.summaryChecking');
          default:
            return t('sections.summarySlower', { count: part.n });
        }
      })
      .join(' · ');
  }, [summaryCounts, t]);

  const renderSectionsListHeader = useCallback(() => {
    if (groups.length === 0) return null;
    return (
      <View style={styles.listKey}>
        {summaryLine ? (
          <Txt role="caption" tone="secondary" testID="sections-tab-summary">
            {summaryLine}
          </Txt>
        ) : null}
        <ChartKey
          isDark={isDark}
          testID="sections-tab-key"
          entries={[
            {
              kind: 'mark',
              mark: 'reticle',
              label: t('sections.legendThisActivity'),
              testID: 'sections-tab-key-this-activity',
            },
          ]}
        />
      </View>
    );
  }, [groups.length, isDark, summaryLine, t]);

  // Render footer for section list
  const renderSectionsListFooter = useCallback(() => {
    return (
      <>
        <ActivityLedgerChanges changes={footerChanges} isDark={isDark} />

        <DataRangeFooter days={cacheDays} isDark={isDark} />
      </>
    );
  }, [isDark, cacheDays, footerChanges]);

  return (
    <View
      ref={listContainerRef}
      style={styles.tabScrollView}
      onLayout={handleContainerLayout}
      testID="activity-sections-list"
    >
      <FlatList
        ref={flatListRef}
        data={groups}
        keyExtractor={keyExtractor}
        renderItem={renderEncounterItem}
        ListEmptyComponent={renderSectionsListEmpty}
        ListHeaderComponent={renderSectionsListHeader}
        ListFooterComponent={renderSectionsListFooter}
        contentContainerStyle={[
          groups.length === 0 ? styles.tabScrollContentEmpty : styles.tabScrollContent,
          { paddingBottom: spacing.xl + bottomClearance + hiddenBelow },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={3}
        removeClippedSubviews
        onLayout={handleListLayout}
        onContentSizeChange={handleContentSizeChange}
        onScroll={(e) => {
          scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        scrollEnabled={!isScrubbing}
        {...pageScroll}
        onScrollToIndexFailed={handleScrollToIndexFailed}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  tabScrollView: {
    flex: 1,
  },
  tabScrollContent: {
    paddingTop: spacing.md,
  },
  tabScrollContentEmpty: {
    flexGrow: 1,
  },
  listKey: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xs,
  },
});
