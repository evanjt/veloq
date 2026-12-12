import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { athleteDataKeys, queryKeys } from '@/shared/query/queryKeys';
import { isInfiniteActivitiesStale } from '@/shared/query/activitiesCache';
import { useSyncRefreshNotice } from '@/shared/native/useSyncRefreshNotice';

interface FeedRefreshOptions {
  /** Re-reads the summary card, which is painted from the startup bundle. */
  refetchSummary: () => Promise<unknown>;
  /** Re-reads the startup bundle, which no query invalidation reaches. */
  refreshStartupData: () => void;
  /** The terrain snapshot pool, whose failed snapshots are retried after a pull. */
  snapshotRef: { readonly current: { retryFailed: () => void } | null };
}

/**
 * Pull-to-refresh for the activity feed. Asks the engine for a sync, reloads the
 * feed's own windows and the shared athlete-data queries, then re-reads the
 * summary card and the startup bundle.
 */
export function useFeedRefresh({
  refetchSummary,
  refreshStartupData,
  snapshotRef,
}: FeedRefreshOptions) {
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const { requestRefresh } = useSyncRefreshNotice();

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      requestRefresh();
      // Reset the infinite query if page params are stale (don't cover today),
      // otherwise invalidate for smooth stale-while-revalidate.
      const infiniteRefresh = isInfiniteActivitiesStale(queryClient)
        ? queryClient.resetQueries({ queryKey: queryKeys.activities.infinite.all })
        : queryClient.invalidateQueries({ queryKey: queryKeys.activities.infinite.all });

      await Promise.all([
        infiniteRefresh,
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.range.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.activities.search.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.wellness.all }),
        ...athleteDataKeys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
        refetchSummary(),
      ]);
      // The card is painted from the startup bundle, which no query invalidation
      // reaches, so without this a refresh leaves it on whatever the last engine
      // announcement gave it while the Fitness screen shows the current number.
      refreshStartupData();
      snapshotRef.current?.retryFailed();
    } finally {
      setIsRefreshing(false);
    }
  }, [queryClient, refetchSummary, refreshStartupData, requestRefresh, snapshotRef]);

  return { isRefreshing, onRefresh };
}
