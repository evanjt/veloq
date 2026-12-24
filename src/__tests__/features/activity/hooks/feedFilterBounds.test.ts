/**
 * Scenario: the feed's filter bars draw across the library's span, which the
 * engine answers in one read rather than a constant range.
 *
 * Expected behaviour: the hook hands back the engine's answer as it stands, an
 * empty library reaches the panel as no bounds at all, and an engine that is
 * not up yet answers `null` rather than `undefined`, which the query cache
 * refuses.
 */

import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { activities } from 'veloqrs';
import React from 'react';

import { feedSportGroup, type FeedGroup } from '@/features/activity/lib/feedActivityGroups';
import { useFeedFilterBounds } from '@/features/activity/hooks/useFeedFilterBounds';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/engineMock').engineModule({
    ready: true,
    subscribe: () => () => {},
  })
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    activities: { getFeedFilterBounds: jest.fn() },
  })
);

const mockBounds = activities.getFeedFilterBounds as jest.Mock;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
});

afterEach(() => {
  client.clear();
});

describe('useFeedFilterBounds', () => {
  it('hands back the span the engine answers', async () => {
    const span = {
      oldestTs: 1_700_000_000,
      newestTs: 1_710_000_000,
      minDistance: 1_000,
      maxDistance: 42_000,
      minMovingTime: 600,
      maxMovingTime: 14_400,
    };
    mockBounds.mockReturnValue(span);

    const { result } = renderHook(() => useFeedFilterBounds(undefined, true), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(span));
  });

  it('does not read the engine while disabled, and reads it once enabled', async () => {
    mockBounds.mockReturnValue({ maxDistance: 5_000 });
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useFeedFilterBounds(undefined, enabled),
      { wrapper, initialProps: { enabled: false } }
    );
    expect(mockBounds).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.data).toEqual({ maxDistance: 5_000 }));
    expect(mockBounds).toHaveBeenCalledTimes(1);
  });

  it('asks the engine for the chosen sport families, and re-reads when they change', async () => {
    mockBounds.mockReturnValue({ maxDistance: 180_000 });
    const { result, rerender } = renderHook(
      ({ groups }: { groups: ReadonlySet<FeedGroup> }) => useFeedFilterBounds(groups, true),
      { wrapper, initialProps: { groups: new Set<FeedGroup>() } }
    );
    await waitFor(() => expect(result.current.data).toEqual({ maxDistance: 180_000 }));
    expect(mockBounds).toHaveBeenLastCalledWith([]);

    mockBounds.mockReturnValue({ maxDistance: 21_000 });
    rerender({ groups: new Set<FeedGroup>(['Run']) });
    await waitFor(() => expect(result.current.data).toEqual({ maxDistance: 21_000 }));
    expect(mockBounds).toHaveBeenLastCalledWith([feedSportGroup('Run')]);
  });
});
