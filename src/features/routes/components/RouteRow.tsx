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
import { getActivityIcon } from '@/shared/activity/activityUtils';
import { SportIcons } from '@/shared/activity/SportIcons';
import { formatDistance } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { toActivityType } from '@/features/routes/types';
import type { DiscoveredRouteInfo, RouteGroup } from '@/types';
import { rowIsUnchanged } from '@/shared/ui/rowMemo';
import { normaliseTrackPoints } from '@/shared/ui/TrackPreview';
import { TrackMetaText, TrackRow } from '@/shared/ui/TrackRow';

interface RouteRowProps {
  /** Route data - can be either DiscoveredRouteInfo (during processing) or RouteGroup (saved) */
  route: DiscoveredRouteInfo | RouteGroup;
  /** If true, tapping navigates to route detail. If false/undefined, just expands. */
  navigable?: boolean | undefined;
  /** Distance from user's current location in meters */
  distanceFromUser?: number | undefined;
}

/** Check if route is a RouteGroup (has signature property) */
function isRouteGroup(route: DiscoveredRouteInfo | RouteGroup): route is RouteGroup {
  return 'signature' in route;
}

function RouteRowComponent({ route, navigable = false, distanceFromUser }: RouteRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const isMetric = useMetricSystem();

  // The routes screen read carries the row's line, already strided to the
  // thumbnail, falling back to the representative's stored track when it has
  // no signature. An empty line means the engine has none to draw.
  const representativePoints = isRouteGroup(route) ? route.representativePoints : null;

  // Display name comes from parent via route.name (which includes custom name from useRouteGroups)
  // This ensures reactivity when names change via the hook chain
  const displayName = route.name;

  // Get preview points from the route's representative.
  const previewPoints = useMemo(() => {
    if (isRouteGroup(route)) {
      return representativePoints ? normaliseTrackPoints(representativePoints) : [];
    } else {
      // DiscoveredRouteInfo - use previewPoints directly
      return route.previewPoints || [];
    }
  }, [route, representativePoints]);

  // Get distance from either type
  const distance = isRouteGroup(route) ? route.distance : route.distance;

  // Get match percentage (only available on DiscoveredRouteInfo)
  const avgMatchPercentage = isRouteGroup(route)
    ? route.averageMatchQuality
    : route.avgMatchPercentage;

  const distanceText = distance && distance > 0 ? formatDistance(distance, isMetric) : null;
  const proximityText =
    distanceFromUser != null && Number.isFinite(distanceFromUser)
      ? formatDistance(distanceFromUser, isMetric)
      : null;
  const matchText =
    avgMatchPercentage !== undefined && avgMatchPercentage > 0
      ? t('routes.matchPercent', { percent: formatPercent(avgMatchPercentage) })
      : null;
  const countLabel = t('routes.activitiesCount', { count: route.activityCount });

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
        countLabel
      )}
      points={previewPoints}
      placeholderIcon={getActivityIcon(toActivityType(route.type))}
      name={displayName}
      nameMarks={
        // Every sport type the route's activities were recorded as.
        isRouteGroup(route) && route.sportTypes && route.sportTypes.length > 0 ? (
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
      extras: [prevProps.navigable, prevProps.distanceFromUser],
    },
    {
      record: nextProps.route,
      extras: [nextProps.navigable, nextProps.distanceFromUser],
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
