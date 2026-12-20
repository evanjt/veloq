/**
 * Row showing a route (during processing or from saved groups).
 * Displays the route with activity count and preview polyline.
 */

import React, { memo, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { Text } from 'react-native-paper';
import { navigateTo } from '@/shared/app/navigation';
import { useTranslation } from 'react-i18next';
import { iconSize, spacing, typography, themePalette } from '@/theme';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { SportIcons } from '@/shared/activity/SportIcons';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { toActivityType } from '@/features/routes/types';
import type { RouteGroup } from '@/types';
import { rowIsUnchanged } from '@/shared/ui/rowMemo';
import { normaliseTrackPoints } from '@/shared/ui/TrackPreview';
import { TrackMetaText, TrackRow } from '@/shared/ui/TrackRow';

interface RouteRowProps {
  /** The route group the row draws */
  route: RouteGroup;
  /** If true, tapping navigates to route detail. If false/undefined, just expands. */
  navigable?: boolean | undefined;
  /** Distance from user's current location in meters */
  distanceFromUser?: number | null | undefined;
  /** Draws the route's usual time on its own line, for a list narrowed by it */
  showUsualTime?: boolean | undefined;
}

function RouteRowComponent({
  route,
  navigable = false,
  distanceFromUser,
  showUsualTime = false,
}: RouteRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const isMetric = useMetricSystem();

  // The routes screen read carries the row's line, already strided to the
  // thumbnail. An empty line means the engine has none to draw.
  const representativePoints = route.representativePoints;

  // Display name comes from parent via route.name (which includes custom name from useRouteGroups)
  // This ensures reactivity when names change via the hook chain
  const displayName = route.name;

  // Get preview points from the route's representative.
  const previewPoints = useMemo(
    () => (representativePoints ? normaliseTrackPoints(representativePoints) : []),
    [representativePoints]
  );

  const distance = route.distance;
  const avgMatchPercentage = route.averageMatchQuality;

  const distanceText = distance && distance > 0 ? formatDistance(distance, isMetric) : null;
  const proximityText =
    distanceFromUser != null && Number.isFinite(distanceFromUser)
      ? t('sections.distanceAway', { distance: formatDistance(distanceFromUser, isMetric) })
      : null;
  const matchText =
    avgMatchPercentage !== undefined && avgMatchPercentage > 0
      ? t('routes.matchPercent', { percent: formatPercent(avgMatchPercentage) })
      : null;
  const usualTimeText =
    showUsualTime && route.usualTimeS !== undefined
      ? t('narrow.usualTimeRow', { time: formatDuration(route.usualTimeS) })
      : undefined;
  const countLabel = t('routes.activitiesCount', {
    count: route.activityCount,
  });

  // The expandable form is gone: its activity list was fed by `activityIds`,
  // which `batchGroupToRouteGroup` always builds empty, so it never had a row
  // to draw. Every row the list renders is navigable.
  const handlePress = () => {
    if (navigable) navigateTo(`/route/${route.id}`);
  };

  return (
    <TrackRow
      testID={`route-row-${route.id}`}
      pressTestID={`route-row-${route.id}-touch`}
      onPress={handlePress}
      accessibilityLabel={composeAccessibilityLabel(
        displayName,
        distanceText,
        proximityText,
        matchText,
        usualTimeText,
        countLabel
      )}
      points={previewPoints}
      placeholderIcon={{ sport: toActivityType(route.type) }}
      name={displayName}
      nameMarks={
        // Every sport type the route's activities were recorded as.
        route.sportTypes && route.sportTypes.length > 0 ? (
          <View style={styles.sportTypeIcons}>
            <SportIcons
              sportTypes={route.sportTypes}
              size={iconSize.xs}
              color={palette.textSecondary}
            />
          </View>
        ) : null
      }
      meta={distanceText ? <TrackMetaText>{distanceText}</TrackMetaText> : null}
      proximity={proximityText}
      contextLine={usualTimeText}
      badges={
        matchText ? (
          <Text style={[styles.matchPercent, { color: palette.successText }]}>{matchText}</Text>
        ) : null
      }
      count={{
        value: route.activityCount,
        label: countLabel,
        icon: 'map-marker-multiple',
        testID: `route-row-${route.id}-count`,
      }}
      chevron={navigable ? 'right' : 'down'}
    />
  );
}

// Memoize - only re-render if route data changes
export const RouteRow = memo(RouteRowComponent, (prevProps, nextProps) =>
  rowIsUnchanged(
    {
      record: prevProps.route,
      extras: [prevProps.navigable, prevProps.distanceFromUser, prevProps.showUsualTime],
    },
    {
      record: nextProps.route,
      extras: [nextProps.navigable, nextProps.distanceFromUser, nextProps.showUsualTime],
    }
  )
);

const styles = StyleSheet.create({
  sportTypeIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: spacing.xs,
  },
  matchPercent: {
    ...typography.badge,
  },
});
