import React, { useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, type ScrollViewInstance, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { ErrorState, Txt } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { DetailFallback } from '../components';
import { isLapped, SectionLapList, SectionStreamsNotice } from '../components/section';
import { RANGE_DAYS, type SectionTimeRange } from '../constants';
import { useSectionDetailData, useSectionDetailPerformance } from '../hooks/useSectionDetailData';
import { useSectionLaps } from '../hooks/useSectionLaps';
import {
  toPerformanceRecord,
  useSectionTimeStreamSync,
  withoutRecordMarks,
} from '../hooks/useSectionPerformances';
import { portionActivityIds } from '../lib/sectionFacts';
import { scopeLabels } from '../lib/heroStats';
import { type CardPlacement } from './cardPlacement';
import { SheetCardScroll } from './SheetCardScroll';

interface SectionLapsCardProps {
  /** The section's id. */
  id: string;
  /** The range the section's card was on, a key of `RANGE_DAYS`, every lap when absent. */
  range?: string | undefined;
  /** The sport the section's card was on, the engine's choice when empty. */
  sport?: string | undefined;
  /** The activity the laps were opened for, scrolled to and marked. */
  activityId?: string | undefined;
  /** Where the card sits: a map sheet names it, a route's stack header does. */
  placement?: CardPlacement;
  /** The route screen's scroll, which the focus scroll drives. A sheet's card keeps its own. */
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
}

/** Scrolls the ref's scroll to `target` a frame after the layout that reports it, false when there is no scroll yet. */
function scrollRowIntoView(
  scrollRef: React.RefObject<ScrollViewInstance | null>,
  target: ViewInstance,
  animated: boolean
): boolean {
  const scroll = scrollRef.current;
  const content = scroll?.getInnerViewRef?.();
  if (!scroll || !content) return false;
  target.measureLayout(content, (_x: number, y: number) => {
    requestAnimationFrame(() => scroll.scrollTo({ y: Math.max(0, y - spacing.sm), animated }));
  });
  return true;
}

/** A section's laps: every activity that rode it more than once, lap by lap. */
export function SectionLapsCard({
  id,
  range,
  sport,
  activityId,
  placement = 'sheet',
  scrollRef: screenScrollRef,
}: SectionLapsCardProps) {
  const { t } = useTranslation();
  const titled = placement === 'sheet';
  const { isDark } = useTheme();
  const [refreshKey, setRefreshKey] = useState(0);
  const { data: detail, status } = useSectionDetailData(id, refreshKey);
  const timeRange: SectionTimeRange =
    range && range in RANGE_DAYS ? (range as SectionTimeRange) : 'all';
  const activityIds = useMemo(() => portionActivityIds(detail?.section), [detail]);
  const {
    ready,
    error: streamsError,
    outstanding,
    refetch: refetchStreams,
  } = useSectionTimeStreamSync(activityIds, detail?.missingTimeStreamIds);
  const { data: performance, error: performanceError } = useSectionDetailPerformance(
    id,
    RANGE_DAYS[timeRange],
    sport || undefined,
    ready,
    refreshKey
  );
  const records = useMemo(() => {
    const read = performance?.lapRecords.map(toPerformanceRecord) ?? [];
    return outstanding > 0 ? withoutRecordMarks(read) : read;
  }, [performance, outstanding]);
  const scope = scopeLabels(
    {
      sport: performance?.sportType ?? (sport || undefined),
      sportsOffered: performance?.sportCounts.length ?? 0,
      range: timeRange,
    },
    t
  );
  const laps = useSectionLaps(id);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);
  const ownScrollRef = useRef<ScrollViewInstance>(null);
  const scrollRef = screenScrollRef ?? ownScrollRef;
  // Once only, so a re-read after an exclusion leaves the athlete where they scrolled to.
  const scrolledToFocus = useRef(false);
  const scrollToFocus = useCallback(
    (target: ViewInstance) => {
      if (scrolledToFocus.current) return;
      scrolledToFocus.current = scrollRowIntoView(scrollRef, target, false);
    },
    [scrollRef]
  );
  // The row the map's selection marks is scrolled to each time it changes.
  const scrollToMarked = useCallback(
    (target: ViewInstance) => scrollRowIntoView(scrollRef, target, true),
    [scrollRef]
  );
  const excludeLap = useCallback(
    (activityId: string, startIndex: number) => {
      laps.excludeLap(activityId, startIndex);
      refresh();
    },
    [laps, refresh]
  );
  const includeLap = useCallback(
    (activityId: string, startIndex: number) => {
      laps.includeLap(activityId, startIndex);
      refresh();
    },
    [laps, refresh]
  );

  if (!detail?.section) {
    return (
      <DetailFallback
        isDark={isDark}
        status={status}
        onRetry={refresh}
        notFoundMessage={t('sections.sectionNotFound')}
      />
    );
  }

  const body = (
    <>
      {scope.length > 0 ? (
        <Text
          testID="section-laps-scope"
          accessibilityLabel={scope.join(', ')}
          style={[styles.scope, isDark && styles.scopeDark]}
        >
          {scope.join(' · ')}
        </Text>
      ) : null}
      {streamsError ? (
        <ErrorState
          variant="inline"
          error={streamsError}
          onRetry={refetchStreams}
          testID="section-laps-stream-failure"
        />
      ) : null}
      {!streamsError && ready && outstanding > 0 ? (
        <SectionStreamsNotice outstanding={outstanding} onRetry={refetchStreams} />
      ) : null}
      {performanceError !== undefined && (
        <ErrorState
          variant="inline"
          error={performanceError}
          onRetry={refresh}
          testID="section-laps-performance-failure"
        />
      )}
      <SectionLapList
        isDark={isDark}
        showTitle={titled}
        records={records}
        focusActivityId={activityId}
        onFocusLayout={activityId ? scrollToFocus : undefined}
        onMarkedRow={scrollToMarked}
        onExcludeLap={excludeLap}
        onIncludeLap={includeLap}
      />
      {ready && performance != null && !records.some(isLapped) ? (
        <Txt role="bodySmall" tone="secondary" testID="section-laps-empty">
          {t('sections.lapsEmpty')}
        </Txt>
      ) : null}
    </>
  );

  // A route's screen holds the scroll, so the card sits in it without one of its own.
  return placement === 'screen' ? (
    body
  ) : (
    <SheetCardScroll scrollRef={scrollRef} reserveClose>
      {body}
    </SheetCardScroll>
  );
}

const styles = StyleSheet.create({
  scope: { ...typography.bodySmall, color: colors.textSecondary, marginBottom: spacing.sm },
  scopeDark: { color: darkColors.textSecondary },
});
