import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatDateOrDash, formatFileSize } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { BYTES_PER_BUDGET_MB, type BasemapTileSizes, useTileCacheSettings } from '@/features/maps';
import { deviceUsage } from '../lib/deviceUsage';
import { mapCacheTotal } from '../lib/mapCacheTotal';
import { navigateTab } from '@/shared/app/navigation';
import { ROUTES_LIST_ROUTE, SECTIONS_LIST_ROUTE } from '@/shared/app/insightsListRoutes';
import { libraryCaption } from '../lib/libraryCaption';
import { useScreenLock } from '../hooks/useScreenLock';
import { storageSegments } from '../lib/storageSegments';
import {
  type StorageLabelKey,
  layout,
  spacing,
  storagePalette,
  themePalette,
  stroke,
  typography,
} from '@/theme';

import {
  composeAccessibilityLabel,
  Divider,
  progressValue,
  Row,
  SwitchRow,
  Txt,
} from '@/shared/ui';
import { ChartKey } from '@/shared/charts';

interface StackPart {
  key: string;
  bytes: number;
  colour: string;
  /** A drawn width no narrower than this, for a part whose true share is under a pixel. */
  minWidth?: number;
}

interface DrawnPart {
  key: string;
  colour: string;
  percent: number;
  minWidth: number | undefined;
}

/**
 * The parts of a stack with the width each takes of `total`, in the order given.
 * A part the total has no room left for is cut to what is left, so parts over
 * the total end at its width. A part under half a percent is not drawn, unless
 * it sets a minimum width, in which case any part with bytes is.
 */
function stackWidths(parts: readonly StackPart[], total: number) {
  if (!(total > 0)) return [];
  let room = total;
  const drawn: DrawnPart[] = [];
  for (const part of parts) {
    const taken = Math.min(Math.max(0, part.bytes), room);
    room -= taken;
    const percent = (taken / total) * 100;
    if (percent >= 0.5 || (part.minWidth !== undefined && taken > 0)) {
      drawn.push({ key: part.key, colour: part.colour, percent, minWidth: part.minWidth });
    }
  }
  return drawn;
}

/**
 * Parts laid end to end against a total, each in its own colour, so a part is
 * the same colour wherever its category is drawn.
 */
function StorageStackBar({
  parts,
  total,
  partTestID,
  testID,
  fillTestID,
  trackColour,
  progress,
}: {
  parts: readonly StackPart[];
  total: number;
  partTestID: string;
  testID?: string;
  fillTestID?: string;
  /** Behind the parts, so the room they do not take reads as the track. */
  trackColour?: string;
  /** Set where the bar is read as a progress bar: its label and the bytes used. */
  progress?: { label: string; done: number };
}) {
  return (
    <View
      testID={testID}
      accessible={progress !== undefined}
      accessibilityRole={progress ? 'progressbar' : undefined}
      accessibilityLabel={progress?.label}
      accessibilityValue={progress ? progressValue(progress.done, total) : undefined}
      style={[styles.storageBar, trackColour ? { backgroundColor: trackColour } : null]}
    >
      <View testID={fillTestID} style={styles.storageBarFill}>
        {stackWidths(parts, total).map(({ key, colour, percent, minWidth }) => (
          <View
            key={key}
            testID={partTestID}
            style={[
              styles.storageBarSegment,
              { width: `${percent}%`, backgroundColor: colour },
              minWidth !== undefined ? { minWidth } : null,
            ]}
          />
        ))}
      </View>
    </View>
  );
}

/** The segments the map cache holds, which the legend lists under one heading. */
const MAP_CACHE_KEYS: ReadonlySet<StorageLabelKey> = new Set([
  'settings.storageHeatmap',
  'settings.storageVector',
  'settings.storageGround',
  'settings.storagePreviews',
]);

/**
 * Says whether the phone has a screen lock, which is what keeps Veloq's library from anyone who
 * picks the phone up. Nothing shows while the lock cannot be read, rather than a guess.
 */
function DeviceLockLine() {
  const { t } = useTranslation();
  const lock = useScreenLock();
  if (lock === null || lock === 'unknown') return null;
  return (
    <Txt
      testID="storage-device-lock"
      role="caption"
      tone="secondary"
      style={styles.storageLegendText}
    >
      {t(lock === 'none' ? 'settings.storageDeviceNoLock' : 'settings.storageDeviceLock')}
    </Txt>
  );
}

/** Segment names are keys, never literals: this is the only chart on the screen
 * and its legend was the one thing on it that stayed in English. */
function StorageBreakdownBar({
  originalFilesBytes,
  workingDataBytes,
  vectorBytes,
  groundBytes,
  terrainCacheSize,
  heatmapCacheSize,
  athleteFilesSize,
  appStorageBytes,
  freeStorage,
  deviceCapacity,
  isDark,
  mapCacheAtLeast,
}: {
  /** The kept originals and the files set aside beside them, as the engine counts them. */
  originalFilesBytes: number;
  /** The rest of the library file, which the engine rebuilds from the originals. */
  workingDataBytes: number;
  /** The tile bytes the panel splits once for both bars. */
  vectorBytes: number;
  groundBytes: number;
  terrainCacheSize: number;
  heatmapCacheSize: number | null;
  athleteFilesSize: number;
  /** The app's total as the settings hub reads it, or null until it has answered. */
  appStorageBytes: number | null;
  freeStorage: number | null;
  /** The phone's total capacity, or null when the platform did not say. */
  deviceCapacity: number | null;
  isDark: boolean;
  /** True while a store has not answered, so the sum is a floor. */
  mapCacheAtLeast: boolean;
}) {
  const { t } = useTranslation();
  const segments = useMemo(() => {
    return storageSegments(
      [
        { labelKey: 'settings.storageOriginals', bytes: originalFilesBytes },
        { labelKey: 'settings.storageWorkingData', bytes: workingDataBytes },
        { labelKey: 'settings.storageHeatmap', bytes: heatmapCacheSize ?? 0 },
        { labelKey: 'settings.storageVector', bytes: vectorBytes },
        { labelKey: 'settings.storageGround', bytes: groundBytes },
        { labelKey: 'settings.storagePreviews', bytes: terrainCacheSize },
        { labelKey: 'settings.storageBackups', bytes: athleteFilesSize },
      ],
      appStorageBytes
    );
  }, [
    originalFilesBytes,
    workingDataBytes,
    vectorBytes,
    groundBytes,
    terrainCacheSize,
    heatmapCacheSize,
    athleteFilesSize,
    appStorageBytes,
  ]);

  // The segments sum to the app's total when the platform reports one that is
  // above the stores, so the headline is the figure the settings hub prints.
  const totalCacheBytes = segments.reduce((sum, s) => sum + s.bytes, 0);

  if (totalCacheBytes === 0) return null;

  // The used figure is a floor while a store has not answered, the same as the
  // map cache total was before the total row went.
  const usedText = formatFileSize(totalCacheBytes);
  const usedFigure = mapCacheAtLeast ? t('settings.sizeAtLeast', { size: usedText }) : usedText;
  const usage = deviceUsage({
    appBytes: totalCacheBytes,
    freeBytes: freeStorage,
    capacityBytes: deviceCapacity,
  });
  // A share under a hundredth of a percent is printed as a bound, since its
  // digits would round to zero.
  const shareText = (fraction: number) =>
    fraction * 100 < 0.01
      ? t('settings.storageShareBelow', { percent: formatPercent(0.01, 2) })
      : formatPercent(fraction * 100, 2);
  const caption = usage
    ? t('settings.storageDeviceShare', {
        app: usedFigure,
        capacity: formatFileSize(usage.capacity),
        share: shareText(usage.app.fraction),
        free: formatFileSize(usage.free.bytes),
      })
    : freeStorage === null
      ? ''
      : t('settings.storageUsedAndFree', {
          used: usedFigure,
          free: formatFileSize(freeStorage),
        });

  // The bar segment and its key dot read the one hue for the category, so the
  // two stay in step.
  const hues = storagePalette[isDark ? 'dark' : 'light'];
  const palette = themePalette(isDark);
  const mapSegments = segments.filter((seg) => MAP_CACHE_KEYS.has(seg.labelKey));
  const legendEntries = (rows: typeof segments) =>
    rows.map((seg) => ({
      kind: 'dot' as const,
      color: hues[seg.labelKey],
      label: [t(seg.labelKey), ' ', formatFileSize(seg.bytes)],
      markTestID: 'storage-legend-dot',
      labelTestID: 'storage-legend-label',
    }));

  return (
    <View style={[styles.storageBarContainer, { borderTopColor: palette.border }]}>
      <StorageStackBar
        parts={segments.map((seg) => ({
          key: seg.labelKey,
          bytes: seg.bytes,
          colour: hues[seg.labelKey],
        }))}
        total={totalCacheBytes}
        partTestID="storage-bar-segment"
      />
      <ChartKey
        isDark={isDark}
        style={styles.storageLegend}
        entries={legendEntries(segments.filter((seg) => !MAP_CACHE_KEYS.has(seg.labelKey)))}
      />
      {mapSegments.length > 0 ? (
        <>
          <Txt testID="storage-map-cache-group" role="caption" tone="secondary">
            {t('settings.storageMapCache')}
          </Txt>
          <ChartKey
            isDark={isDark}
            style={styles.storageLegend}
            entries={legendEntries(mapSegments)}
          />
        </>
      ) : null}
      <Txt
        testID="storage-layers-note"
        role="caption"
        tone="secondary"
        style={styles.storageLegendText}
      >
        {t('settings.storageLayersNote')}
      </Txt>
      <DeviceLockLine />
      {usage ? (
        <>
          <View style={styles.deviceUsageBar}>
            <StorageStackBar
              testID="storage-device-usage"
              partTestID="storage-device-segment"
              parts={[
                {
                  key: 'app',
                  bytes: usage.app.bytes,
                  colour: palette.controlOn,
                  minWidth: spacing.xxs,
                },
                { key: 'other', bytes: usage.other.bytes, colour: palette.fillNeutral },
              ]}
              total={usage.capacity}
              trackColour={palette.track}
              progress={{ label: caption, done: usage.app.bytes }}
            />
          </View>
          <Txt role="caption" tone="secondary" style={styles.storageLegendText}>
            {caption}
          </Txt>
        </>
      ) : (
        freeStorage !== null && (
          <Txt role="caption" tone="secondary" style={styles.storageLegendText}>
            {caption}
          </Txt>
        )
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
  /** The synced range as read, or null while the library has none. */
  dateRangeText: string | null;
  lastSync: string | null;
  onClearMapCache: () => void;
  /** Kept originals and the files set aside beside them, from the engine's cache read. */
  originalFilesBytes: number;
  /** The rest of the library file, from the same read. */
  workingDataBytes: number;
  /** What the Rust tile store holds, or null until it has said. */
  basemapTiles: BasemapTileSizes | null;
  terrainCacheSize: number;
  /** Null when the heatmap walk could not say, so the total reads as a floor. */
  heatmapCacheSize: number | null;
  /** Library copies, backups, recordings and share files. */
  athleteFilesSize: number;
  /**
   * The app's total storage, from the same read the settings hub shows. Null,
   * or absent, until it has answered: the bar then totals the stores alone.
   */
  appStorageBytes?: number | null;
  freeStorage: number | null;
  /** The phone's total capacity, or null until the platform has said. */
  deviceCapacity?: number | null;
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
  originalFilesBytes,
  workingDataBytes,
  basemapTiles,
  terrainCacheSize,
  heatmapCacheSize,
  athleteFilesSize,
  appStorageBytes = null,
  freeStorage,
  deviceCapacity = null,
  onBudgetApplied,
}: StorageStatsPanelProps) {
  const { t } = useTranslation();
  const mapCache = mapCacheTotal({
    terrainBytes: terrainCacheSize,
    heatmapBytes: heatmapCacheSize,
    tiles: basemapTiles,
  });
  // The size the clear row frees, read as a floor while a store has not answered.
  const mapCacheText = formatFileSize(mapCache.bytes);
  const mapCacheSize = (
    mapCache.complete ? mapCacheText : t('settings.sizeAtLeast', { size: mapCacheText })
  ).replace(/(\d) (?=[A-Za-z]+$)/, '$1\u00a0');
  const budgetMb = useTileCacheSettings((state) => state.budgetMb);
  const setBudgetMb = useTileCacheSettings((state) => state.setBudgetMb);
  const keepAreas = useTileCacheSettings((state) => state.keepAreas);
  const setKeepAreas = useTileCacheSettings((state) => state.setKeepAreas);

  const openSheet = useSheetOpener();
  const chooseBudget = useCallback(async () => {
    const result = await openSheet('sheets/tile-cache-budget', {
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
  // The tile bytes split into Vector and Ground, once, for the limit bar and the
  // breakdown below.
  const vectorBytes = basemapTiles?.vectorBytes ?? 0;
  const groundBytes = Math.max(0, usedBytes - vectorBytes);
  const palette = themePalette(isDark);
  const hues = storagePalette[isDark ? 'dark' : 'light'];
  const footerText = [styles.budgetFooterText, { color: palette.textSecondary }];

  const caption = libraryCaption(
    t,
    {
      activities: totalActivities,
      routes: null,
      sections: null,
    },
    dateRangeText
  );

  const countRows = [
    { key: 'settings.routesCount', route: ROUTES_LIST_ROUTE, count: routeGroupCount },
    { key: 'settings.sectionsCount', route: SECTIONS_LIST_ROUTE, count: totalSections },
  ] as const;

  return (
    <>
      {/* The one storage control the athlete has: how much of the device the
          tiles may hold, what raising it buys, and what the store holds of it. */}
      <View style={styles.budgetBlock}>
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
          <Txt role="bodySmall" tone="secondary">
            {t('settings.tileCacheLimit')}
          </Txt>
        </Row>
        <View style={styles.budgetDetail}>
          <Txt testID="settings-tile-cache-subtitle" role="caption" tone="secondary">
            {t('settings.tileCacheLimitHint')}
          </Txt>
          {budgetBytes > 0 ? (
            <StorageStackBar
              testID="settings-tile-cache-bar"
              fillTestID="settings-tile-cache-fill"
              partTestID="settings-tile-cache-part"
              parts={[
                {
                  key: 'settings.storageVector',
                  bytes: vectorBytes,
                  colour: hues['settings.storageVector'],
                },
                {
                  key: 'settings.storageGround',
                  bytes: groundBytes,
                  colour: hues['settings.storageGround'],
                },
              ]}
              total={budgetBytes}
              trackColour={palette.track}
              progress={{ label: t('settings.tileCacheLimit'), done: usedBytes }}
            />
          ) : null}
          <Txt testID="settings-tile-cache-used" style={footerText}>
            {basemapTiles
              ? t('settings.tileCacheUsedOfBudget', {
                  used: formatFileSize(usedBytes),
                  budget: formatFileSize(budgetBytes),
                })
              : t('settings.tileCacheUsedOfBudgetAtLeast', {
                  used: formatFileSize(usedBytes),
                  budget: formatFileSize(budgetBytes),
                })}
          </Txt>
        </View>
      </View>
      <SwitchRow
        testID="settings-tile-cache-keep-areas"
        title={t('settings.tileCacheKeepAreas')}
        description={t('settings.tileCacheKeepAreasHint')}
        value={keepAreas}
        onValueChange={(on) => void setKeepAreas(on)}
      />

      {/* Storage breakdown bar */}
      <StorageBreakdownBar
        originalFilesBytes={originalFilesBytes}
        workingDataBytes={workingDataBytes}
        vectorBytes={vectorBytes}
        groundBytes={groundBytes}
        terrainCacheSize={terrainCacheSize}
        heatmapCacheSize={heatmapCacheSize}
        athleteFilesSize={athleteFilesSize}
        appStorageBytes={appStorageBytes}
        freeStorage={freeStorage}
        deviceCapacity={deviceCapacity}
        isDark={isDark}
        mapCacheAtLeast={!mapCache.complete}
      />

      {mapCache.bytes > 0 ? (
        <Row
          testID="storage-clear-map-cache"
          behaviour="act"
          icon="broom"
          onPress={onClearMapCache}
          value={mapCacheSize}
          accessibilityLabel={composeAccessibilityLabel(t('settings.clearMapCaches'), mapCacheSize)}
        >
          <Txt role="bodySmall" tone="secondary" style={styles.clearLabel}>
            {t('settings.clearMapCaches')}
          </Txt>
        </Row>
      ) : null}

      <View testID="settings-storage-stats" style={styles.libraryCaption}>
        <Txt testID="settings-library-caption" role="caption" tone="secondary">
          {caption}
        </Txt>
      </View>

      {/* The counts are rows rather than caption text so each stays one tap from
          its list. With matching off they are disabled and say why. */}
      {countRows.map(({ key, route, count }) => (
        <Row
          key={key}
          testID={`storage-count-${key}`}
          behaviour="navigate"
          disabled={!routeMatchingEnabled}
          onPress={() => navigateTab(route)}
          {...(routeMatchingEnabled ? { value: String(count) } : {})}
          accessibilityLabel={composeAccessibilityLabel(
            t(key),
            routeMatchingEnabled ? count : t('settings.routeMatchingOff')
          )}
        >
          <Txt role="bodySmall" tone="secondary">
            {t(key)}
          </Txt>
        </Row>
      ))}

      {lastSync ? (
        <>
          <Divider />
          <View style={styles.infoRow}>
            <Txt role="bodySmall" tone="secondary">
              {t('settings.lastSynced')}
            </Txt>
            <Txt role="bodySmallBold">{formatDateOrDash(lastSync)}</Txt>
          </View>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  libraryCaption: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  // The label takes what the size leaves and wraps, so a large font cannot squeeze the size into
  // breaking inside its unit.
  clearLabel: {
    flex: 1,
  },
  // The limit is a row of its own, and what raising it buys and what the store
  // holds against it sit under the row, at the label's inset.
  budgetBlock: {
    paddingBottom: spacing.sm,
  },
  budgetDetail: {
    paddingHorizontal: spacing.md,
    gap: spacing.xs,
  },
  budgetFooterText: {
    ...typography.caption,
  },
  storageBarContainer: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: stroke.one,
  },
  // The 2px gap between segments shows the card's surface through it, or the
  // track where the bar draws one.
  storageBar: {
    height: 10,
    borderRadius: layout.borderRadiusFull,
    overflow: 'hidden',
  },
  storageBarFill: {
    flexDirection: 'row',
    gap: spacing.xxs,
    height: '100%',
    width: '100%',
  },
  storageBarSegment: {
    height: '100%',
  },
  deviceUsageBar: {
    marginTop: spacing.sm,
  },
  // One row per category, largest first, so the key never wraps at any text size.
  storageLegend: {
    marginTop: spacing.xs,
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'flex-start',
  },
  storageLegendText: {
    marginTop: spacing.xxs,
  },
});
