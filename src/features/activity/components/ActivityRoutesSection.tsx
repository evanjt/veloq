import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { RoutePerformanceSection, DataRangeFooter } from '@/features/routes';
import { ComponentErrorBoundary, EmptyState, useBottomClearance } from '@/shared/ui';
import type { ActivityRouteChange, RouteGroup as EngineRouteGroup } from 'veloqrs';
import { ActivityRouteChanges } from './ActivityRouteChanges';
import type { ActivityType } from '@/types';
import { spacing } from '@/theme';
import { useHistoryRangeOffered } from '@/shared/app/historyRange';
import { usePagerPageScrollProps } from '@/shared/ui/pagerPageScroll';

interface ActivityRoutesSectionProps {
  activityId: string;
  activityType: ActivityType;
  hasMatchedRoute: boolean;
  /** Seconds this activity's route record beat the previous best by, when it is one. */
  routeImprovementSeconds: number | null;
  /** Seconds this activity was off the route best, from the engine's route highlight. */
  routeGapSeconds: number | null;
  /** Seconds this activity beat its usual time on the route by, from the same highlight. */
  routeUsualGapSeconds: number | null;
  cacheDays: number;
  isDark: boolean;
  routeGroups: readonly EngineRouteGroup[];
  /** Route changes whose history rows name this activity, drawn with or without a route now. */
  routeChanges?: readonly ActivityRouteChange[] | undefined;
}

const NO_ROUTE_CHANGES: readonly ActivityRouteChange[] = [];

export const ActivityRoutesSection = React.memo(function ActivityRoutesSection({
  activityId,
  activityType,
  hasMatchedRoute,
  routeImprovementSeconds,
  routeGapSeconds,
  routeUsualGapSeconds,
  cacheDays,
  isDark,
  routeGroups,
  routeChanges = NO_ROUTE_CHANGES,
}: ActivityRoutesSectionProps) {
  const { t } = useTranslation();
  const rangeOffered = useHistoryRangeOffered();
  const pageScroll = usePagerPageScrollProps();
  const bottomClearance = useBottomClearance();

  return (
    <ScrollView
      style={styles.tabScrollView}
      contentContainerStyle={[
        styles.tabScrollContent,
        { paddingBottom: spacing.xl + bottomClearance },
      ]}
      showsVerticalScrollIndicator={false}
      testID="activity-routes-list"
      {...pageScroll}
    >
      {hasMatchedRoute ? (
        <ComponentErrorBoundary part="routePerformance" debugName="Route Performance">
          <RoutePerformanceSection
            activityId={activityId}
            activityType={activityType}
            improvementSeconds={routeImprovementSeconds}
            gapToBestSeconds={routeGapSeconds}
            usualGapSeconds={routeUsualGapSeconds}
            routeGroups={routeGroups}
          />
        </ComponentErrorBoundary>
      ) : (
        <EmptyState
          icon="map-marker-question"
          title={t('activityDetail.noRouteMatch')}
          description={t(
            rangeOffered
              ? 'activityDetail.noRouteMatchDescription'
              : 'activityDetail.noRouteMatchDescriptionLocal'
          )}
          variant="compact"
        />
      )}

      <ActivityRouteChanges changes={routeChanges} isDark={isDark} />

      <DataRangeFooter days={cacheDays} isDark={isDark} />
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  tabScrollView: {
    flex: 1,
  },
  tabScrollContent: {
    paddingTop: spacing.md,
  },
});
