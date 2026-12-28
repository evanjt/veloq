import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, FlatList } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme, useMetricSystem } from '@/shared/app';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { formatDistance, formatDuration } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
// The light entry keeps the routes map components out of the recording module
// graph.
import { useRouteGroups } from '@/features/routes/light';
import { useRecordingStore } from '@/features/recording';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import type { NearbyRouteView, RouteOverlaySheetInput } from '@/features/recording';
import { engineErrorKey } from '@/shared/native/engineError';
import { EmptyState, Row, SheetHeader, sheetScrollProps } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { goBack } from '@/shared/app/navigation';
import { NameText } from '@/shared/ui/NameText';

/**
 * The saved-route picker for the live recording map, a sheet route opened with `openSheet` and
 * answered with a route group id, or null for "no route". Lists the routes near the fix first,
 * then the route groups for the current sport, ordered by their overlap with the track recorded
 * so far.
 */

export type { RouteOverlaySheetInput };

type ListEntry =
  | { kind: 'header'; key: string; title: string }
  | { kind: 'route'; id: string; name: string; meta: string[] };

const NO_OVERLAPS: Record<string, number> = {};

function RouteOverlaySheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/route-overlay'>();
  const selectedRouteId = input?.selectedRouteId ?? null;
  const {
    groups,
    error: groupsError,
    measureLiveOverlap,
  } = useRouteGroups({
    ...(input ? { type: input.activityType } : {}),
    minActivities: 2,
    sortBy: 'count',
  });
  const distanceBucket = useRecordingStore((state) =>
    Math.floor((state.streams.distance.at(-1) ?? 0) / 300)
  );
  const [result, setResult] = useState<{ bucket: number; scores: Record<string, number> }>({
    bucket: -1,
    scores: {},
  });
  const requestId = useRef(0);
  const groupIds = useMemo(() => groups.map((group) => group.id), [groups]);

  useEffect(() => {
    const id = ++requestId.current;
    if (distanceBucket > 0 && groupIds.length > 0) {
      const coordinates = useRecordingStore.getState().streams.latlng.flat();
      measureLiveOverlap(groupIds, coordinates).then(
        (results) => {
          if (id === requestId.current) {
            setResult({
              bucket: distanceBucket,
              scores: Object.fromEntries(results.map((row) => [row.groupId, row.percentage])),
            });
          }
        },
        () => {
          if (id === requestId.current) setResult({ bucket: distanceBucket, scores: {} });
        }
      );
    }
    return () => {
      requestId.current += 1;
    };
  }, [distanceBucket, groupIds, measureLiveOverlap]);

  const overlaps = result.bucket === distanceBucket ? result.scores : NO_OVERLAPS;
  const allNearby = input?.nearby;
  const fitting = input?.fitting;
  const rows = useMemo<ListEntry[]>(() => {
    const fitIds = new Set((fitting ?? []).map((route) => route.id));
    // A route listed as a fit is not listed again as nearby.
    const nearby = (allNearby ?? []).filter((route) => !fitIds.has(route.id));
    const describe = (route: NearbyRouteView): ListEntry => ({
      kind: 'route',
      id: route.id,
      name: route.name,
      meta: [
        ...(route.distanceMeters > 0 ? [formatDistance(route.distanceMeters, isMetric)] : []),
        ...(route.bestTimeSeconds != null && route.bestTimeSeconds > 0
          ? [t('recording.routeOverlay.pr', { time: formatDuration(route.bestTimeSeconds) })]
          : []),
      ],
    });
    const fitRows = (fitting ?? []).map(describe);
    const nearbyRows = nearby.map(describe);
    const listed = new Set([...fitIds, ...nearby.map((route) => route.id)]);
    const others = groups.filter((group) => !listed.has(group.id));
    const sorted =
      distanceBucket === 0 || Object.keys(overlaps).length === 0
        ? others
        : [...others].sort(
            (a, b) =>
              (overlaps[b.id] ?? 0) - (overlaps[a.id] ?? 0) || b.activityCount - a.activityCount
          );
    const otherRows: ListEntry[] = sorted.map((group) => ({
      kind: 'route',
      id: group.id,
      name: group.name,
      meta: [
        ...(group.distance != null ? [formatDistance(group.distance, isMetric)] : []),
        t('recording.routeOverlay.activities', { count: group.activityCount }),
      ],
    }));
    const sections: [string, string, ListEntry[]][] = [
      ['fits', t('recording.routeOverlay.fitsPlan'), fitRows],
      ['nearby', t('recording.routeOverlay.nearby'), nearbyRows],
      ['all', t('recording.routeOverlay.allRoutes'), otherRows],
    ];
    // With nothing above them the rest need no heading.
    if (fitRows.length === 0 && nearbyRows.length === 0) return otherRows;
    return sections.flatMap(([key, title, list]) =>
      list.length > 0 ? [{ kind: 'header' as const, key, title }, ...list] : []
    );
  }, [groups, allNearby, fitting, distanceBucket, overlaps, isMetric, t]);

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <View style={styles.sheet}>
      <SheetHeader
        title={t('recording.routeOverlay.title', 'Follow a route')}
        onCancel={() => goBack()}
        cancelTestID="route-overlay-cancel"
      />

      <Row
        behaviour="select"
        selected={selectedRouteId == null}
        accessibilityLabel={t('recording.routeOverlay.none', 'No route')}
        testID="route-overlay-none"
        onPress={() => resolve(null)}
      >
        <Text style={[styles.rowTitle, { color: textPrimary }]}>
          {t('recording.routeOverlay.none', 'No route')}
        </Text>
      </Row>

      {groupsError !== undefined ? (
        <View style={styles.failureLine}>
          <Icon
            name="alert-circle-outline"
            size={iconSize.sm}
            color={isDark ? darkColors.warningText : colors.warningText}
          />
          <Text
            testID="route-groups-failure"
            style={[styles.failureText, { color: textSecondary }]}
          >
            {t(engineErrorKey(groupsError, 'engine.failure.database'))}
          </Text>
        </View>
      ) : rows.length === 0 ? (
        <EmptyState
          variant="inline"
          title={t('recording.routeOverlay.empty', 'No saved routes for this sport yet.')}
        />
      ) : (
        <FlatList
          testID="route-overlay-list"
          data={rows}
          keyExtractor={(row) => (row.kind === 'header' ? `header-${row.key}` : row.id)}
          style={styles.list}
          {...sheetScrollProps}
          renderItem={({ item }) => {
            if (item.kind === 'header') {
              return (
                <Text style={[styles.sectionHeader, { color: textSecondary }]}>{item.title}</Text>
              );
            }
            const isSelected = item.id === selectedRouteId;
            // Only a measured overlap is a figure; before the first measurement, after a
            // failed one, or for a route the measurement left out, there is none to print.
            const overlap = overlaps[item.id];
            const overlapText =
              overlap != null && Number.isFinite(overlap)
                ? t('sections.overlapPercent', { percent: formatPercent(overlap) })
                : undefined;
            const meta = item.meta.join(' · ');
            return (
              <Row
                behaviour="select"
                selected={isSelected}
                accessibilityLabel={[item.name, ...item.meta, overlapText]
                  .filter((part) => part !== undefined && part !== '')
                  .join(', ')}
                testID={`route-overlay-option-${item.id}`}
                value={overlapText}
                valueTestID={`route-overlay-overlap-${item.id}`}
                onPress={() => resolve(item.id)}
              >
                <View style={styles.rowBody}>
                  <NameText style={[styles.rowTitle, { color: textPrimary }]}>{item.name}</NameText>
                  {meta !== '' ? (
                    <Text style={[styles.rowMeta, { color: textSecondary }]}>{meta}</Text>
                  ) : null}
                </View>
              </Row>
            );
          }}
        />
      )}
    </View>
  );
}

export default withScreenBoundary(RouteOverlaySheetContent, 'Route overlay');

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
    paddingBottom: spacing.lg,
  },
  list: {
    flexGrow: 0,
  },
  sectionHeader: {
    ...typography.caption,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  rowBody: {
    flex: 1,
  },
  rowTitle: {
    ...typography.bodyBold,
  },
  rowMeta: {
    ...typography.caption,
    marginTop: spacing.xxs,
  },
  failureLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  failureText: {
    ...typography.bodySmall,
    flex: 1,
  },
});
