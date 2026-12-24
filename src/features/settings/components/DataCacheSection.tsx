import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import * as FileSystem from 'expo-file-system/legacy';
import { useActivityBoundsCache } from '@/features/activity';
import { useRouteGroups, useSectionSummaries, useRouteSettings } from '@/features/routes';
import { useTheme, useIsOnline } from '@/shared/app';
import { formatDateOrDash } from '@/shared/format/format';
import { getAthleteFilesSize } from '@/shared/storage/librarySize';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { readHeldWindowOldest } from '@/shared/app/syncRangeSeed';
import {
  clearHeatmapTileSets,
  clearUnpinnedBasemapTiles,
  clearTerrainPreviews,
  recycleDrawnSurfaces,
  getTerrainPreviewCacheSize,
  HEATMAP_TILES_DIR,
  readBasemapTileSizes,
  readHeatmapTilesCacheSize,
  type BasemapTileSizes,
} from '@/features/maps';
import { settings } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { engineErrorKey } from '@/shared/native/engineError';
import { ErrorState } from '@/shared/ui/ErrorState';
import { RowDivider } from '@/shared/ui/RowGroup';
import { offlineConfirmMessage } from '../lib/offlineConfirmCopy';
import { useAppStorageTotal } from '../hooks/useAppStorageBytes';
import { CacheManagementPanel } from './CacheManagementPanel';
import { StorageStatsPanel } from './StorageStatsPanel';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { showNotice } from '@/shared/ui/Notice';
import { SettingsCard } from './SettingsCard';

export function DataCacheSection() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const isDemoMode = useAuthStore((state) => state.isDemoMode);
  const isOnline = useIsOnline();
  const queryClient = useQueryClient();

  const { cacheStats, clearCache } = useActivityBoundsCache();

  // Get sync state from global store
  const resetSyncDateRange = useSyncDateRange((s) => s.reset);

  // Route matching
  const {
    groups: routeGroups,
    processedCount: routeProcessedCount,
    error: routeGroupsError,
    retry: retryRouteGroups,
  } = useRouteGroups({
    minActivities: 2,
  });
  const {
    totalCount: totalSections,
    error: sectionsError,
    retry: retrySections,
  } = useSectionSummaries();
  const { settings: routeSettings } = useRouteSettings();

  // Map cache figures. On both handsets every kept basemap tile lives in the
  // Rust store, so the tile figures are the store's. The page buckets are what
  // the web transport writes, and nothing here measures them.
  const [terrainCacheSize, setTerrainCacheSize] = useState(0);
  const [heatmapCacheSize, setHeatmapCacheSize] = useState<number | null>(0);
  const [basemapTiles, setBasemapTiles] = useState<BasemapTileSizes | null>(null);
  const [athleteFilesSize, setAthleteFilesSize] = useState(0);
  const [freeStorage, setFreeStorage] = useState<number | null>(null);
  const [deviceCapacity, setDeviceCapacity] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    getTerrainPreviewCacheSize().then(setTerrainCacheSize);
    // Walked on a Rust thread and polled: on the mount thread it was 170 ms
    // for 40,061 tiles, against a 100 ms budget for the whole screen.
    readHeatmapTilesCacheSize().then((bytes) => {
      if (live) setHeatmapCacheSize(bytes);
    });
    // On a Rust thread too: the first read of a session loads every source's
    // index, and a source without one is rebuilt by walking its tree.
    readBasemapTileSizes().then((sizes) => {
      if (live) setBasemapTiles(sizes);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    getAthleteFilesSize().then((bytes) => {
      if (live) setAthleteFilesSize(bytes);
    });
    return () => {
      live = false;
    };
  }, [cacheStats.totalActivities]);

  useEffect(() => {
    FileSystem.getFreeDiskStorageAsync()
      .then(setFreeStorage)
      .catch(() => setFreeStorage(null));
    FileSystem.getTotalDiskCapacityAsync()
      .then(setDeviceCapacity)
      .catch(() => setDeviceCapacity(null));
  }, []);

  const refreshBasemapTiles = useCallback(() => {
    readBasemapTileSizes().then(setBasemapTiles);
  }, []);

  // The app total is the shared total the settings hub row reads too, so the
  // headline and the hub print one figure. Zero until it has answered.
  const { bytes: appStorageBytes, refresh: refreshAppStorage } = useAppStorageTotal();
  const [library, setLibrary] = useState({ originalFilesBytes: 0, workingDataBytes: 0 });

  // Fetch cache sizes on mount and when caches change
  // Note: callback is intentionally stable (no deps) - it always fetches fresh data
  const refreshCacheSizes = useCallback(async () => {
    await refreshAppStorage();
    const cache = settings.getCacheScreenData();
    setLibrary({
      originalFilesBytes: cache?.originalStoreBytes ?? 0,
      workingDataBytes: cache?.workingDataBytes ?? 0,
    });
  }, [refreshAppStorage]);

  const handleClearMapCache = useCallback(async () => {
    await clearTerrainPreviews();
    recycleDrawnSurfaces();
    const tilesCleared = await clearHeatmapTileSets([HEATMAP_TILES_DIR]);
    await clearUnpinnedBasemapTiles();
    refreshBasemapTiles();
    setTerrainCacheSize(0);
    if (tilesCleared) {
      setHeatmapCacheSize(0);
    } else {
      readHeatmapTilesCacheSize().then(setHeatmapCacheSize);
      inform({ title: t('alerts.clearFailedTitle'), message: t('alerts.failedToClear') });
    }
    refreshCacheSizes();
  }, [t, refreshBasemapTiles, refreshCacheSizes]);

  // The synced range, or null while the library has none, so the caption leaves
  // it out rather than printing a placeholder. `t` is rebuilt whenever the
  // language changes, so it also re-keys the locale `formatFullDate` reads.
  const dateRangeText = useMemo(() => {
    if (!cacheStats.oldestDate || !cacheStats.newestDate) {
      return null;
    }
    return t('stats.calendarRange', {
      start: formatDateOrDash(cacheStats.oldestDate),
      end: formatDateOrDash(cacheStats.newestDate),
    });
  }, [cacheStats.oldestDate, cacheStats.newestDate, t]);

  useEffect(() => {
    refreshCacheSizes();
  }, [refreshCacheSizes, cacheStats.totalActivities, routeProcessedCount]);

  const handleClearCache = useCallback(() => {
    // The next full sync reloads back to the engine's held window, which the
    // 90-day reset of the sync range does not change, so the confirm names that date.
    const heldOldest = readHeldWindowOldest(() => getEngine()?.getStats());
    // Offline the wipe still goes through and the reload cannot start, so the
    // feed, maps and routes stay empty until the connection returns.
    const message = offlineConfirmMessage(
      t('alerts.clearCacheMessage', { date: formatDateOrDash(heldOldest) }),
      t('alerts.clearCacheOffline'),
      isOnline
    );
    confirmAction({
      title: t('alerts.clearCacheTitle'),
      message,
      confirmLabel: t('alerts.clearReload'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        try {
          // 1. Cancel any in-flight queries
          await queryClient.cancelQueries();

          // 2. Reset sync date range to 90 days FIRST (changes query keys)
          resetSyncDateRange();

          // 3. Clear all caches (engine, tiles, filesystem)
          const cleared = await clearCache();
          await clearTerrainPreviews();
          await clearUnpinnedBasemapTiles();
          refreshBasemapTiles();
          const tilesCleared = await clearHeatmapTileSets([HEATMAP_TILES_DIR]);
          setTerrainCacheSize(0);
          setHeatmapCacheSize(tilesCleared ? 0 : await readHeatmapTilesCacheSize());

          // 4. Yield to let GlobalDataSync re-render with new 90-day date range
          await new Promise((resolve) => setTimeout(resolve, 200));

          // 5. Force active queries to refetch fresh data.
          // DO NOT use clear() - it destroys observers.
          // DO NOT use invalidateQueries() - it only marks stale, doesn't actively fetch.
          // refetchQueries() actively fetches all mounted queries regardless of state.
          await queryClient.refetchQueries();

          // Refresh cache sizes
          refreshCacheSizes();

          // Heat left on disk is not a cleared cache, whatever the wipe said.
          if (!tilesCleared) {
            inform({ title: t('alerts.clearFailedTitle'), message: t('alerts.failedToClear') });
          } else {
            showNotice({
              message: cleared ? t('alerts.cacheCleared') : t('settings.stillRunning'),
            });
          }
        } catch (error) {
          // Which failure it was, where the engine said. "Not open yet" and
          // "the database refused" were one line, and neither told the
          // athlete what to do next.
          inform({
            title: t('alerts.clearFailedTitle'),
            message: t(engineErrorKey(error, 'alerts.failedToClear')),
          });
        }
      },
    });
  }, [
    t,
    isOnline,
    queryClient,
    resetSyncDateRange,
    clearCache,
    refreshCacheSizes,
    refreshBasemapTiles,
  ]);

  // The facts come first and the wipe sits at their foot, under what it destroys.
  return (
    <SettingsCard>
      {routeGroupsError !== undefined || sectionsError !== undefined ? (
        <ErrorState
          variant="inline"
          error={routeGroupsError ?? sectionsError}
          onRetry={() => {
            retryRouteGroups();
            retrySections();
          }}
          testID="route-counts-failure"
        />
      ) : null}

      <StorageStatsPanel
        isDark={isDark}
        totalActivities={cacheStats.totalActivities}
        routeGroupCount={routeGroups.length}
        totalSections={totalSections}
        routeMatchingEnabled={routeSettings.enabled}
        dateRangeText={dateRangeText}
        lastSync={cacheStats.lastSync}
        onClearMapCache={handleClearMapCache}
        originalFilesBytes={library.originalFilesBytes}
        workingDataBytes={library.workingDataBytes}
        basemapTiles={basemapTiles}
        terrainCacheSize={terrainCacheSize}
        heatmapCacheSize={heatmapCacheSize}
        athleteFilesSize={athleteFilesSize}
        appStorageBytes={appStorageBytes}
        freeStorage={freeStorage}
        deviceCapacity={deviceCapacity}
        onBudgetApplied={refreshBasemapTiles}
      />

      <RowDivider />
      <CacheManagementPanel
        isDark={isDark}
        isDemoMode={isDemoMode}
        onClearCache={handleClearCache}
      />
    </SettingsCard>
  );
}
