/**
 * Hook for managing the activity bounds cache.
 *
 * The Rust engine handles activity storage and spatial indexing, so there is
 * no bounds pass here to report progress on. What is left is the count, the
 * engine's own date range, and the cache controls.
 */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import type { ExpandRangeResult } from '@/shared/app/SyncDateRangeStore';
import { clearBoundsCache } from '@/shared/storage/libraryWipe';
import { getEngine, getRouteDbPath } from '@/shared/native/engine';
import { engineErrorTag } from '@/shared/native/engineError';
import { useEngineReady } from '@/shared/native/useEngineReady';
import { useLastSyncSuccessAt } from '@/shared/native/useSyncStatus';
import { withDatabaseSnapshot } from '@/features/settings';
import { epochDayKeyUtc } from '@/shared/format/format';
import { runDerivedClear } from '@/shared/native/engineClears';
import { detection } from 'veloqrs';

/**
 * The clear-cache wipe that outlived its wait and is still on its Rust thread.
 * The engine admits one clear at a time, so a second tap before it lands would
 * snapshot, be refused, and roll the live file back under the first wipe.
 */
let landingClear: Promise<unknown> | null = null;

interface CacheStats {
  /** Total number of cached activities in the Rust engine */
  totalActivities: number;
  /** When a sync last finished clean, as the engine records it */
  lastSync: string | null;
  /** Oldest activity date in cache (ISO string) */
  oldestDate: string | null;
  /** Newest activity date in cache (ISO string) */
  newestDate: string | null;
}

interface UseActivityBoundsCacheReturn {
  /** Whether engine data is available */
  isReady: boolean;
  /** Expand sync date range (triggers GlobalDataSync to fetch more data) */
  syncDateRange: (oldest: string, newest: string) => ExpandRangeResult;
  /**
   * Clear the cache. Answers false when the engine's wipe outlived the wait:
   * it is still going on its own thread, and the re-cut it owes runs once it lands.
   */
  clearCache: () => Promise<boolean>;
  /** Cache statistics */
  cacheStats: CacheStats;
}

/**
 * Hook for accessing the activity bounds cache sync state.
 * Activity data is now provided by useEngineMapActivities hook.
 */
export function useActivityBoundsCache(): UseActivityBoundsCacheReturn {
  // One stats read covers both the count and the persisted date range.
  // A failed read opens on nothing and the effect below reads again.
  const initialStats = useMemo(() => {
    try {
      return getEngine()?.getStats() ?? null;
    } catch (error) {
      // empty-on-error: this is only the first paint's seed; the effect below reads the stats
      // again and the count it draws is overwritten by that read.
      console.warn('[ActivityBoundsCache] Could not read stats:', engineErrorTag(error) ?? error);
      return null;
    }
  }, []);

  const [activityCount, setActivityCount] = useState(() => initialStats?.activityCount ?? 0);

  // Track engine's actual date range (from persisted data)
  const [engineDateRange, setEngineDateRange] = useState<{
    oldest: string | null;
    newest: string | null;
  }>(() => {
    if (initialStats?.oldestDate && initialStats?.newestDate) {
      return {
        oldest: epochDayKeyUtc(Number(initialStats.oldestDate)),
        newest: epochDayKeyUtc(Number(initialStats.newestDate)),
      };
    }
    return { oldest: null, newest: null };
  });

  const lastSync = useLastSyncSuccessAt();

  // Counter to force engine re-subscription after clear+reinit
  const [engineGeneration, setEngineGeneration] = useState(0);

  // True once we've successfully subscribed to the engine. Distinct from
  // "has activities" - an engine with zero activities is still ready, just
  // empty. Using activityCount as the readiness gate strands new/cleared
  // installs on a perpetual "Loading activities..." screen because the
  // count never climbs above zero until a sync completes.
  const [isSubscribed, setIsSubscribed] = useState(() => getEngine() !== null);

  // Track mount state to prevent setState after unmount
  const ready = useEngineReady();
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Subscribe to Rust engine activity changes. `useEngineReady` re-renders on
  // the ready nonce, so an engine that opens after this mounts arrives here as
  // a dependency change rather than through a poll of its own.
  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    // Helper to update both count and date range from engine stats
    const updateFromEngine = () => {
      if (cancelled || !isMountedRef.current) return;
      const eng = getEngine();
      if (!eng) {
        setActivityCount(0);
        setEngineDateRange({ oldest: null, newest: null });
        return;
      }
      // One read, not two. `getStats` already carries the activity count
      // beside the date range, and both waits are on the engine's write lock,
      // which a sync write holds when the event that woke this fires. A failed
      // read keeps the figures already shown rather than zeroing them.
      let stats;
      try {
        stats = eng.getStats();
      } catch (error) {
        console.warn('[ActivityBoundsCache] Could not read stats:', engineErrorTag(error) ?? error);
        return;
      }
      setActivityCount(stats?.activityCount ?? 0);
      if (stats?.oldestDate && stats?.newestDate) {
        setEngineDateRange({
          oldest: epochDayKeyUtc(Number(stats.oldestDate)),
          newest: epochDayKeyUtc(Number(stats.newestDate)),
        });
      } else {
        setEngineDateRange({ oldest: null, newest: null });
      }
    };

    updateFromEngine();
    if (isMountedRef.current) setIsSubscribed(true);

    unsubscribe = engine.subscribe('activities', () => {
      if (!isMountedRef.current) return;
      updateFromEngine();
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [ready, engineGeneration]); // Re-subscribe when engine is destroyed and re-created

  // Cache statistics from engine (date range from engine's actual data)
  const cacheStats: CacheStats = useMemo(() => {
    return {
      totalActivities: activityCount,
      lastSync,
      // Use engine's actual date range - represents what's actually cached
      oldestDate: engineDateRange.oldest,
      newestDate: engineDateRange.newest,
    };
  }, [activityCount, lastSync, engineDateRange]);

  // Expand the global sync date range
  const expandRange = useSyncDateRange((s) => s.expandRange);

  const syncDateRange = useCallback(
    (oldest: string, newest: string) => expandRange(oldest, newest),
    [expandRange]
  );

  const clearCache = useCallback(async () => {
    // The engine's own clear: a positive predicate spares every section the
    // athlete made, so nothing here needs a list of tables to keep. A rollback
    // copy stands beside the database until it lands, and the re-cut that
    // follows rebuilds the catalogue the clear removed.
    if (landingClear) return false;
    const engine = getEngine();
    const dbPath = getRouteDbPath();
    // With no engine nothing was wiped, so it is a failure the caller names,
    // never a cleared cache.
    if (!engine || !dbPath) {
      throw Object.assign(new Error('Engine not initialised'), { tag: 'NotInitialized' });
    }
    let cleared = true;
    await withDatabaseSnapshot(engine, dbPath, async () => {
      // 734 ms on a full library, the worst of the three wipes. It runs on a
      // Rust thread and this waits for it, so the re-detect below still
      // follows the wipe and the spinner this button already shows covers
      // the wait instead of the frame being dropped.
      const outcome = await runDerivedClear(engine);
      cleared = outcome.state === 'complete';
      if (outcome.state === 'complete') {
        detection.forceRedetectSections();
      } else {
        // Past the wait the wipe still holds the write lock, so the re-cut
        // follows it whenever it lands rather than now, and the caller says
        // it is still running rather than reporting a cleared cache. A wipe
        // that fails late rolled back, so there is nothing to re-cut.
        const landing = outcome.landing;
        landingClear = landing;
        const settle = () => {
          if (landingClear === landing) landingClear = null;
        };
        void landing.then(() => {
          settle();
          detection.forceRedetectSections();
        }, settle);
      }
    });

    // Clear the FileSystem bounds cache
    await clearBoundsCache();

    // Do not write the count and range down by hand. What survived a clear is
    // the engine's answer, not this hook's assumption, and a clear that half
    // failed must show what is really still there. The re-subscription below
    // re-reads both, so the display follows the database rather than leading it.
    // Force engine re-subscription since destroy+reinit breaks the old subscription
    setEngineGeneration((g) => g + 1);
    return cleared;
  }, []);

  return {
    isReady: isSubscribed,
    syncDateRange,
    clearCache,
    cacheStats,
  };
}
