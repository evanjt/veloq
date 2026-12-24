/**
 * The calendar of a section or a route, a card its card opens in the same sheet: the attempts by
 * year and month, the experimental cards that read the same attempts, and the span of history the
 * app holds. It reads the range and the sport the opening card was on, so it describes the
 * attempts that card showed.
 */
import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { useCacheDays } from '@/shared/app/useCacheDays';
import { useExperimental } from '@/features/settings/light';
import { spacing } from '@/theme';
import { Txt } from '@/shared/ui';
import type { SectionPerformanceData } from 'veloqrs';
import { DataRangeFooter, DetailFallback } from '../components';
import {
  SectionCorrelationCard,
  SectionEfficiencyCard,
  SectionReadFailures,
  SectionStatsCards,
} from '../components/section';
import { RANGE_DAYS, type SectionTimeRange } from '../constants';
import { useRouteDetailData } from '../hooks/useRouteDetailData';
import { bumpDetailRefresh, useDetailRefreshKey } from '../lib/sharedDetailRead';
import { useSectionCardReads } from '../hooks/useSectionCardReads';
import { useRouteDetailPerformance } from '../hooks/useSectionDetailData';
import { attemptBasis } from '../lib/attemptBasis';
import { scopeLabels } from '../lib/heroStats';
import { sportCountFor } from '../lib/sectionSport';
import { SheetCardScroll, type CardScrollProps } from './SheetCardScroll';

interface DetailCalendarCardProps {
  /** The section's id, or the route's group id. */
  id: string;
  /** The range the opening card was on, a key of `RANGE_DAYS`, every attempt when absent. */
  range?: string | undefined;
  /** The sport the opening card was on, the engine's choice when empty. */
  sport?: string | undefined;
  /** The scroll the body sits in: the sheet's. */
  Scroll?: React.ComponentType<CardScrollProps>;
}

function rangeOf(range: string | undefined): SectionTimeRange {
  return range && range in RANGE_DAYS ? (range as SectionTimeRange) : 'all';
}

interface CalendarBodyProps {
  subject: 'section' | 'route';
  performance: SectionPerformanceData | null;
  range: SectionTimeRange;
  sport: string | undefined;
  /** Every time stream is read, so the bests drawn are the record. */
  recordsSettled: boolean;
  /** Days of history the app holds, for the footer. */
  days: number;
  /** The attempt the subject takes its line from, marked in the calendar. */
  referenceActivityId?: string | undefined;
  /** The reads that failed, each drawn with its own Retry beside the figures. */
  readFailures?: React.ReactNode;
  Scroll: React.ComponentType<CardScrollProps>;
}

export function CalendarBody({
  subject,
  performance,
  range,
  sport,
  recordsSettled,
  days,
  referenceActivityId,
  readFailures,
  Scroll,
}: CalendarBodyProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  // A section's efficiency card sits on its card under Best efforts. A route has no Best efforts
  // block, so its calendar keeps the card.
  const correlationsOn = useExperimental('sectionCorrelations');
  const sportOnShow = performance?.sportType ?? sport;
  const scope = scopeLabels(
    { sport: sportOnShow, sportsOffered: performance?.sportCounts.length ?? 0, range },
    t
  );
  // A route's chart plots moving time, so every figure beside it is a time.
  const basis = attemptBasis(sportOnShow, subject === 'route');

  return (
    <Scroll scrollRef={scrollRef} reserveClose>
      <View testID={`${subject}-calendar-card`} style={styles.body}>
        {scope.length > 0 ? (
          <Txt
            role="bodySmall"
            tone="secondary"
            testID={`${subject}-calendar-scope`}
            accessibilityLabel={scope.join(', ')}
          >
            {scope.join(' · ')}
          </Txt>
        ) : null}
        {readFailures}
        {performance?.calendarSummary ? (
          <SectionStatsCards
            calendarSummary={performance.calendarSummary}
            isDark={isDark}
            subject={subject}
            basis={basis}
            referenceActivityId={referenceActivityId}
            rangeCount={
              sportCountFor(performance.sportCounts, sportOnShow) ??
              performance.chartData?.points.length
            }
            recordsSettled={recordsSettled}
            scrollRef={scrollRef}
          />
        ) : null}
        {subject === 'route' ? (
          <SectionEfficiencyCard trend={performance?.efficiencyTrend} isDark={isDark} />
        ) : null}
        {correlationsOn ? (
          <SectionCorrelationCard
            correlations={performance?.correlations ?? []}
            floor={performance?.correlationFloor ?? 0}
            isDark={isDark}
          />
        ) : null}
        <DataRangeFooter days={days} isDark={isDark} />
      </View>
    </Scroll>
  );
}

/** A section's calendar, read for the range and sport its card was on. */
export function SectionCalendarCard({
  id,
  range,
  sport,
  Scroll = SheetCardScroll,
}: DetailCalendarCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [refreshTick, setRefreshTick] = useState(0);
  const refresh = useCallback(() => setRefreshTick((tick) => tick + 1), []);
  const timeRange = rangeOf(range);
  const { detail, status, streamSync, performance, performanceError } = useSectionCardReads(
    id,
    timeRange,
    sport || undefined,
    refreshTick
  );
  const days = useCacheDays(detail?.activityCount);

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
  return (
    <CalendarBody
      subject="section"
      performance={performance}
      range={timeRange}
      sport={sport || undefined}
      recordsSettled={streamSync.outstanding === 0}
      days={days}
      referenceActivityId={detail.section.representativeActivityId ?? undefined}
      readFailures={
        <SectionReadFailures
          testIDPrefix="section-calendar"
          streams={{ error: streamSync.error, retry: streamSync.refetch }}
          performance={{ error: performanceError, retry: refresh }}
        />
      }
      Scroll={Scroll}
    />
  );
}

/** A route's calendar, read for the range and sport its card was on. */
export function RouteCalendarCard({
  id,
  range,
  sport,
  Scroll = SheetCardScroll,
}: DetailCalendarCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const refreshKey = useDetailRefreshKey(id);
  const { data: detail, status } = useRouteDetailData(id);
  const timeRange = rangeOf(range);
  const { data: performance, error: performanceError } = useRouteDetailPerformance(
    id,
    RANGE_DAYS[timeRange],
    sport || undefined,
    refreshKey
  );
  const days = useCacheDays(detail?.activityCount);

  if (!detail?.group) {
    return (
      <DetailFallback
        isDark={isDark}
        status={status}
        onRetry={() => bumpDetailRefresh(id)}
        notFoundMessage={t('routeDetail.routeNotFound')}
      />
    );
  }
  return (
    <CalendarBody
      subject="route"
      performance={performance}
      range={timeRange}
      sport={sport || undefined}
      recordsSettled
      days={days}
      referenceActivityId={detail.group.representativeId ?? undefined}
      readFailures={
        <SectionReadFailures
          testIDPrefix="route-calendar"
          performance={{ error: performanceError, retry: () => bumpDetailRefresh(id) }}
        />
      }
      Scroll={Scroll}
    />
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
});
