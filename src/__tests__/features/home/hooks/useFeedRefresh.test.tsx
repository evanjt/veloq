import React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFeedRefresh } from '@/features/home/hooks/useFeedRefresh';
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
});
