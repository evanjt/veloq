import React from 'react';
import { act, renderHook, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFitnessRefresh } from '@/features/fitness/hooks/useFitnessRefresh';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { RefreshControl } from 'react-native';
import * as ExpoHaptics from 'expo-haptics';
import { ScreenRefreshControl } from '@/shared/ui/ScreenRefreshControl';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/syncRefresh', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/syncRefresh', [
    () => ({
      requestSyncRefresh: jest.fn(),
      cancelSyncRefresh: jest.fn(),
    }),
    () => ({ requestSyncRefresh: jest.fn() }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-haptics',
    [
      () => jest.requireActual('expo-haptics'),
      () => ({
        ...jest.requireActual('expo-haptics'),
        impactAsync: jest.fn(() => Promise.resolve()),
        ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
      }),
    ],
    1
  )
);

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const impact = ExpoHaptics.impactAsync as jest.Mock;

let client: QueryClient;

function wrapperUseFitnessRefresh({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

afterAll(settleVariants);

describe('fitnessPullToRefresh', () => {
  beforeAll(() => {
    useVariant('@/shared/native/syncRefresh', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-haptics', 0);
  });

  /**
   * Scenario: the athlete pulls down on the fitness screen. The gesture only
   * invalidated queries that read SQLite, so it redrew what the last sync wrote
   * and never reached intervals.icu.
   *
   * Expected behaviour: the refresh handler asks the engine for a sync as well,
   * and the spinner comes back down when the wellness refetch rejects.
   */

  describe('fitness pull-to-refresh', () => {
    beforeEach(() => jest.clearAllMocks());

    it('asks the engine for a sync and refetches wellness', async () => {
      const refetchWellness = jest.fn().mockResolvedValue(undefined);
      const { result } = await renderHook(() => useFitnessRefresh(refetchWellness, jest.fn()), {
        wrapper,
      });

      await act(async () => {
        await result.current.onRefresh();
      });

      expect(requestSyncRefresh).toHaveBeenCalledTimes(1);
      expect(refetchWellness).toHaveBeenCalledTimes(1);
      expect(result.current.isRefreshing).toBe(false);
    });

    vaultIt('stops the spinner when the wellness refetch rejects', async () => {
      const refetchWellness = jest.fn().mockRejectedValue(new Error('offline'));
      const { result } = await renderHook(() => useFitnessRefresh(refetchWellness, jest.fn()), {
        wrapper,
      });

      await act(async () => {
        await expect(result.current.onRefresh()).rejects.toThrow('offline');
      });

      expect(requestSyncRefresh).toHaveBeenCalledTimes(1);
      expect(result.current.isRefreshing).toBe(false);
    });
  });
});

describe('useFitnessRefresh', () => {
  beforeAll(() => {
    useVariant('@/shared/native/syncRefresh', 1);
    useVariant('@/shared/app', 1);
    useVariant('expo-haptics', 1);
  });

  /**
   * Scenario: pull-to-refresh on the Fitness screen, with the wellness refetch
   * rejecting because the device is offline.
   *
   * Expected behaviour: the spinner stops. Without a `finally` the rejection
   * skips the reset and the control spins for the rest of the session, with no
   * way back short of leaving the screen. The pull, through the shared control,
   * fires its haptic before the refetch starts.
   */

  beforeEach(() => {
    impact.mockClear();
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  describe('pull to refresh on the Fitness screen', () => {
    it('clears the spinner when the wellness refetch rejects', async () => {
      const refetch = jest.fn().mockRejectedValue(new Error('offline'));
      const { result } = await renderHook(() => useFitnessRefresh(refetch, jest.fn()), {
        wrapper: wrapperUseFitnessRefresh,
      });

      await act(async () => {
        await result.current.onRefresh().catch(() => {});
      });

      await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    });

    it('reads the screen read behind the calendar, the week and the year comparison again', async () => {
      const reread = jest.fn();
      const refetch = jest.fn().mockResolvedValue(undefined);
      const { result } = await renderHook(() => useFitnessRefresh(refetch, reread), {
        wrapper: wrapperUseFitnessRefresh,
      });

      await act(async () => {
        await result.current.onRefresh();
      });

      expect(reread).toHaveBeenCalledTimes(1);
    });

    vaultIt('clears the spinner on a refresh that resolves', async () => {
      const refetch = jest.fn().mockResolvedValue(undefined);
      const { result } = await renderHook(() => useFitnessRefresh(refetch, jest.fn()), {
        wrapper: wrapperUseFitnessRefresh,
      });

      await act(async () => {
        await result.current.onRefresh();
      });

      expect(result.current.isRefreshing).toBe(false);
    });

    vaultIt('fires a medium impact before the refetch, once per pull', async () => {
      const order: string[] = [];
      impact.mockImplementation(() => {
        order.push('haptic');
        return Promise.resolve();
      });
      const refetch = jest.fn(() => {
        order.push('refetch');
        return Promise.resolve();
      });
      const { result } = await renderHook(() => useFitnessRefresh(refetch, jest.fn()), {
        wrapper: wrapperUseFitnessRefresh,
      });
      await render(
        React.createElement(ScreenRefreshControl, {
          refreshing: result.current.isRefreshing,
          onRefresh: result.current.onRefresh,
        })
      );
      const control = screen.UNSAFE_getByType(RefreshControl);

      await act(async () => {
        await control.props.onRefresh();
      });
      expect(order).toEqual(['haptic', 'refetch']);
      expect(impact).toHaveBeenCalledWith('medium');

      await act(async () => {
        await control.props.onRefresh();
      });
      expect(impact).toHaveBeenCalledTimes(2);
    });
  });
});
