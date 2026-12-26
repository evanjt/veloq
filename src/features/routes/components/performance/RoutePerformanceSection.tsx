/**
 * Route progression for the activity-detail Route tab.
 * Opens with the activity's standing on the route, then a tappable header
 * (route name + best time) and the performance panel over the route's
 * history, its card opening on this activity.
 */

import React, { useMemo, useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme } from '@/shared/app';
import { Card, GoldTrophy, InfoButton, Row, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { Text } from 'react-native-paper';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { rowIsMarked, useRowPress } from '@/shared/app/rowFocus';
import { useTranslation } from 'react-i18next';
import { useExperimental } from '@/features/settings/light';
import { gradeAdjustedInfoKey } from '@/features/routes/lib/gradeAdjusted';
import { useRoutePerformances } from '@/features/routes/hooks/useRoutePerformances';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { useRouteDetailPerformance } from '@/features/routes/hooks/useSectionDetailData';
import { useSectionChartData } from '@/features/routes/hooks/useSectionChartData';
import { formatDuration, formatDurationDelta } from '@/shared/format/format';
import {
  colors,
  darkColors,
  iconSize,
  spacing,
  typography,
  colorWithOpacity,
  opacity,
} from '@/theme';
import type { ActivityType } from '@/types';
import { PerformanceChartPanel } from '@/features/routes/components/section';
import { formatRouteStanding } from '@/features/routes/lib/routeStanding';
import { ErrorState } from '@/shared/ui/ErrorState';
import type { RouteGroup as EngineRouteGroup } from 'veloqrs';
import { NameText } from '@/shared/ui/NameText';

/** The engine's day count for the whole history. */
const ALL_TIME_DAYS = 0;

interface RoutePerformanceSectionProps {
  activityId: string;
  activityType: ActivityType;
  /** Seconds this activity's route record beat the previous best by, from the engine's route highlight. */
  improvementSeconds?: number | null;
  /** Seconds this activity was off the route best, from the same highlight the feed card reads. */
  gapToBestSeconds?: number | null;
  /** Seconds this activity beat its usual time by, from the same highlight the push states. */
  usualGapSeconds?: number | null;
  /** The groups the activity detail read holds for this activity. */
  routeGroups: readonly EngineRouteGroup[];
}

export function RoutePerformanceSection({
  activityId,
  activityType,
  improvementSeconds = null,
  gapToBestSeconds = null,
  usualGapSeconds = null,
  routeGroups,
}: RoutePerformanceSectionProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const { isDark } = useTheme();

  const {
    routeGroup,
    bestForwardRecord,
    bestReverseRecord,
    bestForwardIsRecord,
    bestReverseIsRecord,
    currentDirectionBest,
    forwardStats,
    reverseStats,
    currentRank,
    attemptCount,
    percentileRank,
    trendCurves,
    error,
    retry,
  } = useRoutePerformances(activityId, { groups: routeGroups }, undefined, activityType);

  const activityColor = sportMarkColour(activityType, isDark);

  // The chart points and the record flag are the engine's route read, the one
  // the route card draws, so both surfaces show the same attempts and times.
  // Both reads take the activity's own sport: a record is held within one
  // sport, so the bests, trend and rank describe the attempts the chart draws.
  const { data: routeRead } = useRouteDetailPerformance(
    routeGroup?.id,
    ALL_TIME_DAYS,
    activityType,
    0,
    true,
    activityId
  );
  const { chartData } = useSectionChartData({ preComputedChart: routeRead?.chartData ?? null });
  const adjustedKey = gradeAdjustedInfoKey(
    useExperimental('gradeAdjusted'),
    routeRead?.gradeAdjusted,
    routeRead?.gradeAdjustedWithheld
  );
  const isRecord = chartData.some((p) => p.activityId === activityId && p.isBest === true);
  const isRecentRecord = chartData.some(
    (p) => p.activityId === activityId && p.isBest === true && p.isRecentBest === true
  );

  // The exact times are the route highlight's, so the page spells out the
  // number the feed card's chip shows; the rank and percentile are the page's.
  const standing = useMemo(
    () => ({ currentRank, attemptCount, percentileRank, gapToBestSeconds, improvementSeconds }),
    [currentRank, attemptCount, percentileRank, gapToBestSeconds, improvementSeconds]
  );

  const { selection, press: pressRow } = useRowPress();
  const routeMarked = !!routeGroup && rowIsMarked(selection, { kind: 'route', id: routeGroup.id });

  const handleRouteOpen = useCallback(() => {
    if (routeGroup) {
      openDetail({ kind: 'route', id: routeGroup.id, params: { activityId } });
    }
  }, [routeGroup, activityId, openDetail]);

  // The row shows its route on the map first, and opens its card once it is marked.
  const handleRoutePress = useCallback(() => {
    if (routeGroup) pressRow({ kind: 'route', id: routeGroup.id }, handleRouteOpen);
  }, [routeGroup, pressRow, handleRouteOpen]);

  if (error !== undefined) {
    return (
      <ErrorState
        variant="inline"
        error={error}
        onRetry={retry}
        testID="route-performance-failure"
      />
    );
  }

  if (!routeGroup) {
    return null;
  }

  const bestTimeDisplay =
    currentDirectionBest &&
    Number.isFinite(currentDirectionBest.bestTime) &&
    currentDirectionBest.bestTime > 0
      ? formatDuration(Math.round(currentDirectionBest.bestTime))
      : null;
  const isCurrentBest = !!currentDirectionBest && isRecord;
  const standingText = formatRouteStanding(standing, t);
  const usualText =
    usualGapSeconds !== null && Math.round(usualGapSeconds) > 0
      ? (t('routes.fasterThanUsual', { delta: formatDurationDelta(usualGapSeconds) }) as string)
      : null;

  return (
    <View style={styles.frame}>
      {standingText ? (
        <Text testID="route-standing" style={[styles.standing, isDark && styles.textLight]}>
          {standingText}
        </Text>
      ) : null}
      {usualText ? (
        <Text
          testID="route-faster-than-usual"
          style={[styles.standing, isDark && styles.textLight]}
        >
          {usualText}
        </Text>
      ) : null}
      <Card variant="flat" padding="none">
        <View style={routeMarked ? styles.headerMarked : undefined}>
          <Row
            behaviour="navigate"
            onPress={handleRoutePress}
            accessibilityLabel={routeGroup.name}
            testID="route-row"
          >
            <Icon
              name="map-marker-path"
              size={iconSize.sm}
              color={activityColor}
              style={styles.leadingIcon}
            />
            <View style={styles.headerInfo}>
              <NameText style={[styles.routeName, isDark && styles.textLight]}>
                {routeGroup.name}
              </NameText>
              <View style={styles.metaRow}>
                <Txt role="caption" tone="secondary">
                  {t('maps.activitiesCount', { count: attemptCount })}
                </Txt>
                {bestTimeDisplay ? (
                  <>
                    <Txt role="caption" tone="secondary">
                      {' · '}
                    </Txt>
                    <Txt role="caption" tone="secondary">
                      {t('activityDetail.routeBest')}
                    </Txt>
                    <Txt role="caption" style={styles.bestTime}>
                      {bestTimeDisplay}
                    </Txt>
                    {isCurrentBest ? (
                      <GoldTrophy
                        testID="route-performance-record"
                        size={iconSize.xs}
                        shine={isRecentRecord}
                        label={t(isRecentRecord ? 'a11y.newPersonalRecord' : 'a11y.personalRecord')}
                        style={{ marginLeft: spacing.xxs }}
                      />
                    ) : null}
                  </>
                ) : null}
              </View>
            </View>
          </Row>
        </View>

        {chartData.length >= 1 && (
          <View style={styles.chartWrap}>
            <PerformanceChartPanel
              chartData={chartData}
              trendCurves={trendCurves}
              activityType={activityType}
              isDark={isDark}
              useTimeAxis
              bestForwardRecord={bestForwardRecord}
              bestReverseRecord={bestReverseRecord}
              bestForwardIsRecord={bestForwardIsRecord}
              bestReverseIsRecord={bestReverseIsRecord}
              forwardStats={forwardStats}
              reverseStats={reverseStats}
              highlightedActivityId={activityId}
              scatterFocus={routeRead?.scatterFocus}
              recordProgression={routeRead?.recordProgression}
              gradeAdjusted={routeRead?.gradeAdjusted}
              gradeAdjustedWithheld={routeRead?.gradeAdjustedWithheld}
              rangeMenu={
                adjustedKey ? (
                  <InfoButton
                    testID="route-tab-grade-adjusted-info"
                    title={t('sections.gradeAdjusted')}
                    message={t(adjustedKey)}
                  />
                ) : undefined
              }
            />
          </View>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
  },
  headerMarked: {
    backgroundColor: colorWithOpacity(colors.markCyan, opacity.tint2),
  },
  leadingIcon: {
    marginRight: spacing.sm,
  },
  headerInfo: {
    flex: 1,
  },
  routeName: {
    ...typography.bodyBold,
    color: colors.textPrimary,
    marginBottom: spacing.xxs,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  bestTime: {
    marginLeft: spacing.xxs,
  },
  standing: {
    ...typography.body,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  chartWrap: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  textLight: {
    color: darkColors.textPrimary,
  },
});
