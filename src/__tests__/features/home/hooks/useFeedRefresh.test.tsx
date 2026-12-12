import React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFeedRefresh } from '@/features/home/hooks/useFeedRefresh';
import { athleteDataKeys } from '@/shared/query/queryKeys';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';

jest.mock('@/shared/native/syncRefresh', () => ({
  requestSyncRefresh: jest.fn(),
  cancelSyncRefresh: jest.fn(),
}));

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderFeedRefresh() {
  const refetchSummary = jest.fn().mockResolvedValue(undefined);
  const refreshStartupData = jest.fn();
  const retryFailed = jest.fn();
  const snapshotRef = { current: { retryFailed } };
  const hook = renderHook(
    () => useFeedRefresh({ refetchSummary, refreshStartupData, snapshotRef }),
    { wrapper }
  );
  return { ...hook, refetchSummary, refreshStartupData, retryFailed };
}

describe('useFeedRefresh', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  /**
   * Scenario: the athlete pulls down on the feed. The shared athlete-data keys
   * are named once, and the feed has to invalidate each of them.
   *
   * Expected behaviour: every key in the shared set is invalidated on a pull.
   */
  vaultIt('invalidates every query in the shared athlete-data key set', async () => {
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    const { result } = renderFeedRefresh();

    await act(async () => {
      await result.current.onRefresh();
    });

    for (const queryKey of athleteDataKeys) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey });
    }
  });

  it('asks the engine for a sync and re-reads the summary and startup data', async () => {
    const { result, refetchSummary, refreshStartupData, retryFailed } = renderFeedRefresh();

    await act(async () => {
      await result.current.onRefresh();
    });

    expect(requestSyncRefresh).toHaveBeenCalledTimes(1);
    expect(refetchSummary).toHaveBeenCalledTimes(1);
    expect(refreshStartupData).toHaveBeenCalledTimes(1);
    expect(retryFailed).toHaveBeenCalledTimes(1);
    expect(result.current.isRefreshing).toBe(false);
  });

  vaultIt('stops the spinner when the summary refetch rejects', async () => {
    const { result, refetchSummary, refreshStartupData } = renderFeedRefresh();
    refetchSummary.mockRejectedValue(new Error('offline'));

    await act(async () => {
      await result.current.onRefresh().catch(() => {});
    });

    expect(result.current.isRefreshing).toBe(false);
    expect(refreshStartupData).not.toHaveBeenCalled();
  });

  vaultIt('runs each part again on a second pull', async () => {
    const { result, refetchSummary, refreshStartupData } = renderFeedRefresh();

    await act(async () => {
      await result.current.onRefresh();
    });
    await act(async () => {
      await result.current.onRefresh();
    });

    expect(requestSyncRefresh).toHaveBeenCalledTimes(2);
    expect(refetchSummary).toHaveBeenCalledTimes(2);
    expect(refreshStartupData).toHaveBeenCalledTimes(2);
  });
});
