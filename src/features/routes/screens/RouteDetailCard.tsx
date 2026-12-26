/**
 * A route's card in its map sheet: the name, the date line and one line of numbers at Peek, then
 * the charts under their sport and range row, the attempts and the export below. The map the sheet sits over draws the route, and
 * reads what the card picks (the attempt, the sport on show, the line the delta plot colours)
 * from the host's entry, so a scrub renders the map and not the card.
 */
import React, { useCallback, useMemo, useEffect, useRef, useState } from 'react';
import { View, ScrollView } from 'react-native';
import { logScreenRender } from '@/shared/debug/renderTimer';
import { useTranslation } from 'react-i18next';
import {
  DetailFallback,
  RouteDetailDebugPanel,
  routeDetailScreenStyles as styles,
} from '../components';
import {
  DetailCardLinks,
  DirectionLines,
  SectionContentArea,
  sectionStreamsState,
} from '../components/section';
import { attemptBasis } from '../lib/attemptBasis';
import { openRenameSheet } from '../lib/renameSheet';
import { useRouteDetailData } from '../hooks/useRouteDetailData';
import { useRouteDetailPerformance } from '../hooks/useSectionDetailData';
import { bumpDetailRefresh, useDetailRefreshKey } from '../lib/sharedDetailRead';
import {
  useRouteReference,
  useExcludedActivities,
  useRouteRenaming,
  useSectionChartData,
  useSectionChartDataEnriched,
} from '../hooks';
import {
  EMPTY_PERFORMANCE_VIEW,
  toPerformanceView,
  useSectionTimeStreamSync,
} from '../hooks/useSectionPerformances';
import {
  buildFinalRouteGroup,
  buildRouteGroupBase,
  representativePointsOf,
} from '../lib/buildRouteGroup';
import { routeHeadline } from '../lib/routeHeadline';
import {
  ROUTE_LAYOUT_SCREEN,
  routeHeroShown,
  routeHiddenCount,
  routeLinkRows,
} from '../lib/routeLayout';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { detailDateLine, detailPeekStats } from '../lib/detailPeek';
import { detailCardWriter } from '../lib/detailCardState';
import { isSportOffered, sportCountFor, sportMenuOptions } from '../lib/sectionSport';
import { RANGE_DAYS, type SectionTimeRange } from '../constants';
import { toActivityType } from '../types';
import type { SectionDeltaLine } from '../lib/deltaLayout';
import { useDebugStore } from '@/features/settings';
import { useTheme, useMetricSystem } from '@/shared/app';
import { openExportSheet } from '@/shared/app/exportSheet';
import { openLayoutSheet } from '@/shared/app/layoutSheet';
import { useMapSheetCardAddress, useMapSheetHostHeader } from '@/shared/app/MapSheetHost';
import { MapSheetCardCloseSpace, detailHref, useOpenDetail } from '@/shared/app/MapSheetCards';
import { heroChrome, overMapHeaderOptions } from '@/shared/app/screenHeaders';
import {
  Button,
  ErrorState,
  HeroNameRow,
  HeroStatsRow,
  IconButton,
  useBottomClearance,
} from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { focusOnMap } from '@/shared/app/mapSelection';
import { replaceTo } from '@/shared/app/navigation';
import { HeroDateLine, HeroPeek } from '@/shared/ui/DetailHero';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';

import { useFFITimer } from '@/shared/debug/useFFITimer';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import type {
  FfiAttemptHistograms,
  FfiSectionChartPoint,
  FfiSectionSportCount,
  FfiSectionTrendCurves,
} from 'veloqrs';
import { controlHeight, iconSize, spacing } from '@/theme';

const EMPTY_SPORT_COUNTS: FfiSectionSportCount[] = [];
const EMPTY_EXCLUDED_POINTS: FfiSectionChartPoint[] = [];
/** Until the attempt times are read there is no trend to draw. */
const NO_TREND_CURVES: FfiSectionTrendCurves = {};
const NO_HISTOGRAMS: FfiAttemptHistograms = {};
const NO_ACTIVITY_IDS: string[] = [];

/** A route opens on every attempt it has, whatever its age. */
const ROUTE_DEFAULT_RANGE: SectionTimeRange = 'all';

interface RouteDetailCardProps {
  /** The route's group id. */
  id: string;
  /** The activity the route was opened from, which the chart and the map key mark. */
  activityId?: string | undefined;
}

export function RouteDetailCard({ id, activityId: navActivityId }: RouteDetailCardProps) {
  // Performance timing
  const perfEndRef = useRef<(() => void) | null>(null);
  perfEndRef.current = logScreenRender('RouteDetailScreen');
  useEffect(() => {
    perfEndRef.current?.();
  });

  const { t } = useTranslation();
  const { isDark } = useTheme();
  const bottomClearance = useBottomClearance();
  const pageScroll = usePagerPageScrollProps();
  const isMetric = useMetricSystem();
  const { hostKey, index: cardIndex } = useMapSheetCardAddress('route', id);
  const card = useMemo(() => detailCardWriter(hostKey, cardIndex), [hostKey, cardIndex]);
  const openDetail = useOpenDetail();

  // One engine call covering the route and its shown name, the representative
  // polyline, exclusions and signatures, shared with the route's map and
  // calendar. Attempt times are a read of their own.
  const detailRefreshKey = useDetailRefreshKey(id);
  const refreshDetail = useCallback(() => bumpDetailRefresh(id), [id]);
  const { data: detail, status: detailStatus, retirement } = useRouteDetailData(id);

  const debugEnabled = useDebugStore((s) => s.enabled);
  const { getPageMetrics } = useFFITimer();

  const engineGroup = detail?.group;
  const layoutBlocks = useMemo(() => detail?.blocks ?? [], [detail?.blocks]);
  const editLayout = useCallback(() => {
    void openLayoutSheet({
      screen: ROUTE_LAYOUT_SCREEN,
      title: t('layout.editTitle'),
      blocks: layoutBlocks,
      labels: layoutBlockLabels(ROUTE_LAYOUT_SCREEN, t),
    }).then((changed) => {
      if (changed) refreshDetail();
    });
  }, [layoutBlocks, t, refreshDetail]);

  // The delta curves are drawn from the attempts' time streams, so the gap the
  // detail read reported is fetched while the chart draws from moving times.
  const streamSync = useSectionTimeStreamSync(
    engineGroup?.activityIds ?? NO_ACTIVITY_IDS,
    detail?.missingTimeStreamIds
  );
  // With none missing there is nothing to wait for, so the read is made once.
  const noneMissing = !detail?.missingTimeStreamIds.length;
  const streams = sectionStreamsState(noneMissing ? { ...streamSync, ready: true } : streamSync);
  // A curve is measured on every attempt's stream, so a wait that ended with
  // streams outstanding loads none: the plot waits for the retry that lands them.
  const streamsSettled = streams.status === 'ready';
  // The line the delta plot colours is the map's to draw, so the card hands it over.
  const setDeltaLine = useCallback(
    (deltaLine: SectionDeltaLine | null) => card.setDeltaLine(deltaLine),
    [card]
  );

  // The attempt times for one sport and one range, in one read. With no pill
  // picked, the engine answers for the sport with the most attempts and says
  // which.
  const [routeTimeRange, setRouteTimeRange] = useState<SectionTimeRange>(ROUTE_DEFAULT_RANGE);
  const [selectedSportType, setSelectedSportType] = useState<string | undefined>(undefined);
  const { data: performance, error: performanceReadError } = useRouteDetailPerformance(
    id,
    RANGE_DAYS[routeTimeRange],
    selectedSportType,
    detailRefreshKey,
    streamsSettled,
    navActivityId
  );
  if (
    performance &&
    selectedSportType &&
    !isSportOffered(selectedSportType, performance.sportCounts)
  ) {
    setSelectedSportType(undefined);
  }
  const effectiveSportType = performance?.sportType ?? selectedSportType;
  const sportCounts = performance?.sportCounts ?? EMPTY_SPORT_COUNTS;
  const sportOptions = useMemo(() => sportMenuOptions(sportCounts), [sportCounts]);

  const { bestForwardRecord, bestReverseRecord, forwardStats, reverseStats } = useMemo(
    () => (performance ? toPerformanceView(performance.performances) : EMPTY_PERFORMANCE_VIEW),
    [performance]
  );
  const bestForwardIsRecord = performance?.bestForwardIsRecord ?? false;
  const bestReverseIsRecord = performance?.bestReverseIsRecord ?? false;

  // Representative route points, decoded from the bundle.
  const representativePoints = useMemo(() => representativePointsOf(detail), [detail]);

  // Create a compatible routeGroup object with expected properties
  // Native RouteGroup uses groupId and customName.
  // Names are stored in Rust (user-set or auto-generated on creation/migration)
  const routeGroupBase = useMemo(() => buildRouteGroupBase(engineGroup), [engineGroup]);

  const { effectiveRepresentativeId, handleSetAsReference } = useRouteReference(
    id,
    engineGroup?.representativeId,
    t
  );

  const { customName, saveName } = useRouteRenaming(id, engineGroup?.customName, t);
  const startRename = useCallback(
    () =>
      void openRenameSheet({
        title: t('routes.renameTitle'),
        label: t('routes.routeNamePlaceholder'),
        initial: customName || engineGroup?.customName || '',
        save: saveName,
      }),
    [customName, engineGroup?.customName, saveName, t]
  );

  // The representative's length and climbing describe the line on the map,
  // so the sport chip and the range do not move them.
  const routeStats = useMemo(() => routeHeadline(detail), [detail]);

  const { showExcluded, handleExcludeActivity, handleIncludeActivity, handleToggleShowExcluded } =
    useExcludedActivities(id, refreshDetail);

  const { chartData, bestTimeValue, firstActivityDate, lastActivityDate } = useSectionChartData({
    preComputedChart: performance?.chartData ?? null,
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

  // The count the sport dropdown shows for the sport on screen, so the hero and
  // the dropdown never count different things. Absent until the attempt times
  // are read.
  const attemptCount = performance
    ? (sportCountFor(sportCounts, effectiveSportType) ?? chartData.length)
    : undefined;

  // Final routeGroup with signature populated from representative points.
  const routeGroup = useMemo(
    () => buildFinalRouteGroup(routeGroupBase, representativePoints, routeStats.distance),
    [routeGroupBase, representativePoints, routeStats.distance]
  );

  const heroTitle = routeGroup ? customName || routeGroup.name : undefined;

  // The header floats over the map the sheet leaves, named after the route.
  const showOnMap = useCallback(
    () => focusOnMap(hostKey, cardIndex, { kind: 'route', id }),
    [hostKey, cardIndex, id]
  );
  const headerOptions = useMemo(() => {
    const options = overMapHeaderOptions({ title: heroTitle, isDark });
    const chip = heroChrome({ ground: 'map', scrolledPastHero: false, isDark }).controlGround;
    return {
      ...options,
      headerRight: () => (
        <IconButton
          testID="route-show-on-map"
          accessibilityLabel={t('sections.showOnMap')}
          onPress={showOnMap}
          {...(chip !== null && {
            round: controlHeight.button,
            ground: chip,
            ink: options.headerTintColor,
          })}
        >
          <Icon name="map-outline" size={iconSize.md} color={options.headerTintColor} />
        </IconButton>
      ),
    };
  }, [heroTitle, isDark, showOnMap, t]);
  useMapSheetHostHeader(headerOptions);

  // The sport on screen colours and styles the map as well as the card.
  useEffect(() => {
    card.setSport(effectiveSportType);
  }, [card, effectiveSportType]);

  const openHistory = () => openDetail({ kind: 'route-history', id });

  if (!routeGroup) {
    return (
      <DetailFallback
        isDark={isDark}
        status={detailStatus}
        onRetry={refreshDetail}
        notFoundMessage={t('routeDetail.routeNotFound')}
        peek="route"
        retired={
          retirement
            ? {
                title: t(`routeHistory.retired_${retirement.kind}` as never),
                linkLabel: retirement.into
                  ? t('routeHistory.retiredInto', {
                      name: retirement.intoName ?? t('routeHistory.otherRoute'),
                    })
                  : undefined,
                onOpenLink: retirement.into
                  ? () => replaceTo(detailHref({ kind: 'route', id: retirement.into as string }))
                  : undefined,
                onOpenHistory: openHistory,
              }
            : undefined
        }
      />
    );
  }

  const displayName = customName || routeGroup.name;

  const { above, below } = routeLinkRows(layoutBlocks);
  const hidden = routeHiddenCount(layoutBlocks);
  const cardLinks = (rows: ReturnType<typeof routeLinkRows>['above']) =>
    rows.length > 0 ? (
      <DetailCardLinks
        subject="route"
        rows={rows}
        onOpenCalendar={() =>
          openDetail({
            kind: 'route-calendar',
            id,
            params: { range: routeTimeRange, sport: effectiveSportType ?? '' },
          })
        }
        onOpenHistory={openHistory}
        historyCount={detail?.historyCount}
        onOpenExport={
          representativePoints && representativePoints.length > 0
            ? () =>
                openExportSheet({
                  subject: 'route',
                  id,
                  sport: effectiveSportType,
                })
            : undefined
        }
      />
    ) : null;

  // The sport on screen colours the icon and the map placeholder. Forward is drawn
  // in one colour of its own on every view of the page.
  const displayType = toActivityType(effectiveSportType);
  const activityColor = sportMarkColour(displayType, isDark);

  const peekInput = {
    kind: 'route' as const,
    distanceMeters: routeStats.distance,
    scope: {
      count: attemptCount,
      sport: effectiveSportType,
      sportsOffered: sportCounts.length,
      range: routeTimeRange,
    },
    firstDate: firstActivityDate,
    lastDate: lastActivityDate,
  };
  const dateLine = detailDateLine(peekInput, t);

  return (
    <View testID="route-detail-screen" style={styles.scrollView}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: spacing.xl + bottomClearance }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        {...pageScroll}
      >
        {/* Peek: what the lowest stop shows. */}
        <HeroPeek testID="route-card-peek">
          <HeroNameRow
            onSurface
            name={displayName}
            nameTestID="route-detail-name"
            accessory={<MapSheetCardCloseSpace />}
            icon={{
              sport: displayType,
              color: activityColor,
            }}
            editable={{ testIDPrefix: 'route', onStartEdit: startRename }}
          />
          {dateLine ? <HeroDateLine testID="route-card-date-line">{dateLine}</HeroDateLine> : null}
          {routeHeroShown(layoutBlocks, 'stats') ? (
            <HeroStatsRow
              onSurface
              testID="route-detail-stats"
              stats={detailPeekStats(peekInput, t, isMetric)}
            />
          ) : null}
          {routeHeroShown(layoutBlocks, 'directions') ? (
            <DirectionLines
              forwardLine={performance?.forwardLine}
              reverseLine={performance?.reverseLine}
              basis={attemptBasis(effectiveSportType, true)}
            />
          ) : null}
        </HeroPeek>

        {performanceReadError !== undefined ? (
          <ErrorState
            variant="inline"
            error={performanceReadError}
            onRetry={refreshDetail}
            testID="route-performance-failure"
            style={styles.readFailure}
          />
        ) : null}

        {!!engineGroup?.activityIds.length && (
          <SectionContentArea
            performance={{
              subject: 'route',
              isDark,
              sportType: effectiveSportType,
              chartData: combinedChartData,
              trendCurves: performance?.trendCurves ?? NO_TREND_CURVES,
              histograms: performance?.histograms ?? NO_HISTOGRAMS,
              gradeAdjusted: performance?.gradeAdjusted,
              gradeAdjustedWithheld: performance?.gradeAdjustedWithheld,
              scatterFocus: performance?.scatterFocus,
              recordProgression: performance?.recordProgression,
              curves: performance?.curves,
              onDeltaLineChange: setDeltaLine,
              onShownDirectionChange: card.setShownDirection,
              onScrubDistanceChange: card.setScrubDistance,
              streams,
              forwardStats,
              reverseStats,
              bestForwardRecord,
              bestReverseRecord,
              bestForwardIsRecord,
              bestReverseIsRecord,
              highlightedActivityId: navActivityId,
              referenceActivityId: effectiveRepresentativeId,
              referenceChosen: engineGroup?.representativeChosen,
              showExcluded,
              excludedCount: excludedPoints.length,
              sectionTimeRange: routeTimeRange,
              onActivitySelect: card.selectAttempt,
              onExcludeActivity: handleExcludeActivity,
              onIncludeActivity: handleIncludeActivity,
              onSetAsReference: handleSetAsReference,
              onToggleShowExcluded: handleToggleShowExcluded,
              onTimeRangeChange: setRouteTimeRange,
              sportOptions,
              onSelectSport: setSelectedSportType,
            }}
            above={cardLinks(above)}
          >
            {cardLinks(below)}
            <Button
              testID="route-layout-edit"
              label={hidden > 0 ? t('layout.hiddenEdit', { count: hidden }) : t('layout.editTitle')}
              variant="ghost"
              size="sm"
              onPress={editLayout}
              style={styles.hiddenBlocks}
            />
          </SectionContentArea>
        )}

        <View style={styles.listFooterContainer}>
          {debugEnabled && engineGroup ? (
            <RouteDetailDebugPanel
              engineGroup={engineGroup}
              routeStats={routeStats}
              bestTime={bestTimeValue}
              pageMetrics={getPageMetrics()}
              isDark={isDark}
              isMetric={isMetric}
            />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
