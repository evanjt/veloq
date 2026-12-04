import React, { useCallback, useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import type { TileCacheBudgetSheetInput } from '@/app/sheets/tile-cache-budget';
import { formatDateOrDash, formatFileSize } from '@/shared/format/format';
import { BYTES_PER_BUDGET_MB, type BasemapTileSizes, useTileCacheSettings } from '@/features/maps';
import { mapCacheTotal } from '../lib/mapCacheTotal';
import { ROUTES_LIST_ROUTE, SECTIONS_LIST_ROUTE } from '../lib/insightsListRoutes';
import { storageSegments } from '../lib/storageSegments';
import {
  colors,
  darkColors,
  layout,
  sequentialRamp,
  spacing,
  themePalette,
  stroke,
  typography,
} from '@/theme';

import { Button, composeAccessibilityLabel, ProgressBar, Row, StatTile } from '@/shared/ui';
import { ChartKey } from '@/shared/charts';
import { ABSENT } from '@/shared/format/absent';

/** Segment names are keys, never literals: this is the only chart on the screen
 * and its legend was the one thing on it that stayed in English. */
function StorageBreakdownBar({
  routesSize,
  basemapTiles,
  terrainCacheSize,
  heatmapCacheSize,
  athleteFilesSize,
  freeStorage,
  isDark,
  mapCacheAtLeast,
  showClearCache,
  onClearMapCache,
}: {
  routesSize: number;
  basemapTiles: BasemapTileSizes | null;
  terrainCacheSize: number;
  heatmapCacheSize: number | null;
  athleteFilesSize: number;
  freeStorage: number | null;
  isDark: boolean;
  /** True while a store has not answered, so the sum is a floor. */
  mapCacheAtLeast: boolean;
  showClearCache: boolean;
  onClearMapCache: () => void;
}) {
  const { t } = useTranslation();
  const segments = useMemo(() => {
    const vectorBytes = basemapTiles?.vectorBytes ?? 0;
    const groundBytes = Math.max(0, (basemapTiles?.totalBytes ?? 0) - vectorBytes);
    return storageSegments([
      { labelKey: 'settings.storageDatabase', bytes: routesSize },
      { labelKey: 'settings.storageHeatmap', bytes: heatmapCacheSize ?? 0 },
      { labelKey: 'settings.storageVector', bytes: vectorBytes },
      { labelKey: 'settings.storageGround', bytes: groundBytes },
      { labelKey: 'settings.storagePreviews', bytes: terrainCacheSize },
      { labelKey: 'settings.storageBackups', bytes: athleteFilesSize },
    ]);
  }, [routesSize, basemapTiles, terrainCacheSize, heatmapCacheSize, athleteFilesSize]);

  const totalCacheBytes = segments.reduce((sum, s) => sum + s.bytes, 0);

  if (totalCacheBytes === 0) return null;

  // The used figure is a floor while a store has not answered, the same as the
  // map cache total was before the total row went.
  const usedText = formatFileSize(totalCacheBytes);
  const usedAndFree =
    freeStorage === null
      ? ''
      : t('settings.storageUsedAndFree', {
          used: mapCacheAtLeast ? t('settings.sizeAtLeast', { size: usedText }) : usedText,
          free: formatFileSize(freeStorage),
        });

  // The bar segment and its key dot read the one step, so the two stay in step.
  const ramp = sequentialRamp[isDark ? 'dark' : 'light'];
  const stepColour = (step: number) => ramp[step - 1];
  const palette = themePalette(isDark);

  return (
    <View style={[styles.storageBarContainer, { borderTopColor: palette.border }]}>
      <View style={styles.storageBar}>
        {segments.map((seg) => {
          const pct = (seg.bytes / totalCacheBytes) * 100;
          if (pct < 0.5) return null;
          return (
            <View
              key={seg.labelKey}
              testID="storage-bar-segment"
              style={[
                styles.storageBarSegment,
                { width: `${pct}%`, backgroundColor: stepColour(seg.step) },
              ]}
            />
          );
        })}
      </View>
      <ChartKey
        isDark={isDark}
        style={styles.storageLegend}
        entries={segments.map((seg) => ({
          kind: 'dot' as const,
          color: stepColour(seg.step),
          label: [t(seg.labelKey), ' ', formatFileSize(seg.bytes)],
          markTestID: 'storage-legend-dot',
          labelTestID: 'storage-legend-label',
        }))}
      />
      {showClearCache ? (
        <View style={styles.clearCache}>
          <Button
            label={t('settings.clearCache')}
            onPress={onClearMapCache}
            variant="ghost"
            size="sm"
          />
        </View>
      ) : null}
      {freeStorage !== null && (
        <>
          <View style={styles.deviceUsageBar}>
            <ProgressBar
              testID="storage-device-usage"
              done={totalCacheBytes}
              total={totalCacheBytes + freeStorage}
              label={usedAndFree}
            />
          </View>
          <Text
            style={[
              styles.storageLegendText,
              { marginTop: spacing.xxs },
              isDark && styles.textSecondary,
            ]}
          >
            {usedAndFree}
          </Text>
        </>
      )}
    </View>
  );
}

interface StorageStatsPanelProps {
  isDark: boolean;
  totalActivities: number;
  routeGroupCount: number;
  totalSections: number;
  routeMatchingEnabled: boolean;
  dateRangeText: string;
  lastSync: string | null;
  onClearMapCache: () => void;
  routesSize: number;
  /** What the Rust tile store holds, or null until it has said. */
  basemapTiles: BasemapTileSizes | null;
  terrainCacheSize: number;
  /** Null when the heatmap walk could not say, so the total reads as a floor. */
  heatmapCacheSize: number | null;
  /** Library copies, backups, recordings and share files. */
  athleteFilesSize: number;
  freeStorage: number | null;
  /** Called once the tile store has taken a new limit and evicted to it. */
  onBudgetApplied?: () => void;
}

export function StorageStatsPanel({
  isDark,
  totalActivities,
  routeGroupCount,
  totalSections,
  routeMatchingEnabled,
  dateRangeText,
  lastSync,
  onClearMapCache,
  routesSize,
  basemapTiles,
  terrainCacheSize,
  heatmapCacheSize,
  athleteFilesSize,
  freeStorage,
  onBudgetApplied,
}: StorageStatsPanelProps) {
  const { t } = useTranslation();
  const mapCache = mapCacheTotal({
    terrainBytes: terrainCacheSize,
    heatmapBytes: heatmapCacheSize,
    tiles: basemapTiles,
  });
  const budgetMb = useTileCacheSettings((state) => state.budgetMb);
  const setBudgetMb = useTileCacheSettings((state) => state.setBudgetMb);

  const openSheet = useSheetOpener();
  const chooseBudget = useCallback(async () => {
    const result = await openSheet<TileCacheBudgetSheetInput, number>('sheets/tile-cache-budget', {
      budgetMb,
    });
    if (result.kind !== 'selected') return;
    await setBudgetMb(result.value);
    onBudgetApplied?.();
  }, [budgetMb, openSheet, setBudgetMb, onBudgetApplied]);

  // What the tiles hold against what they are allowed, which is the question
  // the control is answering. A store that has not reported is a floor, not a
  // zero, the same way the total above says so.
  const budgetBytes = budgetMb * BYTES_PER_BUDGET_MB;
  const usedBytes = basemapTiles?.totalBytes ?? 0;
  const palette = themePalette(isDark);
  const footerText = [styles.budgetFooterText, { color: palette.textSecondary }];
  const statDivider = [styles.statDivider, { backgroundColor: palette.border }];

  // With matching off the route and section counts print '-' and refuse the
  // press, so the spoken name carries the reason as well.
  const statLabel = (key: 'settings.routesCount' | 'settings.sectionsCount', count: number) =>
    composeAccessibilityLabel(
      t(key),
      routeMatchingEnabled ? count : t('settings.routeMatchingOff')
    );

  return (
    <>
      {/* Cache Stats - inline */}
      <View testID="settings-storage-stats" style={styles.statRow}>
        <View style={styles.statItem}>
          <StatTile
            size="lg"
            align="center"
            label={t('settings.activities')}
            value={totalActivities}
            accessibilityLabel={composeAccessibilityLabel(
              t('settings.activities'),
              totalActivities
            )}
            onPress={() => navigateTo('/map')}
          />
        </View>
        <View style={statDivider} />
        <View style={styles.statItem}>
          <StatTile
            testID="storage-stat-settings.routesCount"
            size="lg"
            align="center"
            label={t('settings.routesCount')}
            value={routeMatchingEnabled ? routeGroupCount : ABSENT}
            accessibilityLabel={statLabel('settings.routesCount', routeGroupCount)}
            onPress={() => navigateTo(ROUTES_LIST_ROUTE)}
            disabled={!routeMatchingEnabled}
          />
        </View>
        <View style={statDivider} />
        <View style={styles.statItem}>
          <StatTile
            testID="storage-stat-settings.sectionsCount"
            size="lg"
            align="center"
            label={t('settings.sectionsCount')}
            value={routeMatchingEnabled ? totalSections : ABSENT}
            accessibilityLabel={statLabel('settings.sectionsCount', totalSections)}
            onPress={() => navigateTo(SECTIONS_LIST_ROUTE)}
            disabled={!routeMatchingEnabled}
          />
        </View>
      </View>

      <View style={[styles.infoRow, isDark && styles.infoRowDark]}>
        <Text style={[styles.infoLabel, isDark && styles.textSecondary]}>
          {t('settings.dateRange')}
        </Text>
        <Text style={[styles.infoValue, isDark && styles.textLight]}>{dateRangeText}</Text>
      </View>

      <View style={[styles.infoRow, isDark && styles.infoRowDark]}>
        <Text style={[styles.infoLabel, isDark && styles.textSecondary]}>
          {t('settings.lastSynced')}
        </Text>
        <Text style={[styles.infoValue, isDark && styles.textLight]}>
          {formatDateOrDash(lastSync)}
        </Text>
      </View>

      {/* The one storage control the athlete has: how much of the device the
          tiles may hold, what raising it buys, and what the store holds of it. */}
      <View style={[styles.budgetBlock, isDark && styles.infoRowDark]}>
        <Row
          testID="settings-tile-cache-limit"
          behaviour="navigate"
          onPress={chooseBudget}
          value={formatFileSize(budgetBytes)}
          accessibilityLabel={composeAccessibilityLabel(
            t('settings.tileCacheLimit'),
            formatFileSize(budgetBytes)
          )}
        >
          <Text style={[styles.infoLabel, isDark && styles.textSecondary]}>
            {t('settings.tileCacheLimit')}
          </Text>
        </Row>
        <View style={styles.budgetDetail}>
          <Text
            testID="settings-tile-cache-subtitle"
            style={[styles.budgetHint, isDark && styles.textSecondary]}
          >
            {t('settings.tileCacheLimitHint')}
          </Text>
          {budgetBytes > 0 ? (
            <ProgressBar
              done={usedBytes}
              total={budgetBytes}
              label={t('settings.tileCacheLimit')}
              fillTestID="settings-tile-cache-fill"
            />
          ) : null}
          <Text testID="settings-tile-cache-used" style={footerText}>
            {basemapTiles
              ? t('settings.tileCacheUsedOfBudget', {
                  used: formatFileSize(usedBytes),
                  budget: formatFileSize(budgetBytes),
                })
              : t('settings.tileCacheUsedOfBudgetAtLeast', {
                  used: formatFileSize(usedBytes),
                  budget: formatFileSize(budgetBytes),
                })}
          </Text>
        </View>
      </View>

      {/* Storage breakdown bar */}
      <StorageBreakdownBar
        routesSize={routesSize}
        basemapTiles={basemapTiles}
        terrainCacheSize={terrainCacheSize}
        heatmapCacheSize={heatmapCacheSize}
        athleteFilesSize={athleteFilesSize}
        freeStorage={freeStorage}
        isDark={isDark}
        mapCacheAtLeast={!mapCache.complete}
        showClearCache={mapCache.bytes > 0}
        onClearMapCache={onClearMapCache}
      />
    </>
  );
}

const styles = StyleSheet.create({
  statRow: {
    flexDirection: 'row',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
  },
  statItem: {
    flex: 1,
  },
  statDivider: {
    width: 1,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderTopWidth: stroke.one,
    borderTopColor: colors.border,
  },
  infoRowDark: {
    borderTopColor: darkColors.border,
  },
  // The limit is a row of its own, and what raising it buys and what the store
  // holds against it sit under the row, at the label's inset.
  budgetBlock: {
    borderTopWidth: stroke.one,
    borderTopColor: colors.border,
    paddingBottom: spacing.sm,
  },
  budgetDetail: {
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
  },
  budgetHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  budgetFooterText: {
    ...typography.caption,
  },
  infoLabel: {
    ...typography.bodySmall,
    color: colors.textSecondary,
  },
  infoValue: {
    ...typography.bodySmallBold,
    color: colors.textPrimary,
  },
  textLight: {
    color: colors.textOnFill,
  },
  textSecondary: {
    color: darkColors.textSecondary,
  },
  storageBarContainer: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: stroke.one,
  },
  // The 2px gap between segments shows the card's surface through it.
  storageBar: {
    flexDirection: 'row',
    gap: spacing.xxs,
    height: 10,
    borderRadius: layout.borderRadiusFull,
    overflow: 'hidden',
  },
  storageBarSegment: {
    height: '100%',
  },
  deviceUsageBar: {
    marginTop: spacing.sm,
  },
  storageLegend: {
    marginTop: spacing.xs,
  },
  storageLegendText: {
    fontSize: typography.label.fontSize,
    color: colors.textSecondary,
  },
  clearCache: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
  },
});
