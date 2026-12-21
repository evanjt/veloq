/**
 * Scenario: the curve and interval hooks read a stored body to decide whether
 * to ask Rust for it. That read was made at render, so every re-render of the
 * screen paid an engine call for a value the query already held.
 *
 * Expected behaviour: the body is read once, inside the query, and a re-render
 * with the same inputs makes no further engine call. A body that is absent is
 * still requested once, and one that is present is never requested.
 */

import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { useAuthStore } from '@/shared/app/AuthStore';
import { usePowerCurve } from '@/features/stats/hooks/usePowerCurve';
import { usePaceCurve } from '@/features/stats/hooks/usePaceCurve';
import { useActivityIntervals } from '@/features/activity/hooks/useActivities';
import { getEngine } from '@/shared/native/engine';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true }),
  useIsOnline: () => true,
}));

const engine = {
  getPowerCurve: jest.fn(),
  getPaceCurve: jest.fn(),
  getActivityIntervals: jest.fn(),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
  syncActivityIntervals: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  getBodiesStored: jest.fn(() => 0),
  triggerRefresh: jest.fn(),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  engine.getPowerCurve.mockReturnValue(null);
  engine.getPaceCurve.mockReturnValue(null);
  engine.getActivityIntervals.mockReturnValue(null);
  useAuthStore.setState({ isAuthenticated: true });
});

afterEach(() => {
  client.clear();
});

describe('usePowerCurve', () => {
  it('still asks once for a body it has never stored, and reads it once', async () => {
    const { result, rerender } = await renderHook(
      () => usePowerCurve({ sport: 'Ride', days: 90 }),
      {
        wrapper,
      }
    );
    await waitFor(() => expect(engine.syncPowerCurve).toHaveBeenCalledWith('Ride', 90));
    await waitFor(() => expect(result.current.data?.watts).toEqual([]));
    await rerender({});

    expect(engine.syncPowerCurve).toHaveBeenCalledTimes(1);
    expect(engine.getPowerCurve).toHaveBeenCalledTimes(1);
  });
});

describe('usePaceCurve', () => {
  it('still asks once for a body it has never stored', async () => {
    await renderHook(() => usePaceCurve({ sport: 'Run', days: 42, gap: true }), { wrapper });

    await waitFor(() => expect(engine.syncPaceCurve).toHaveBeenCalledWith('Run', 42, true));
    expect(engine.syncPaceCurve).toHaveBeenCalledTimes(1);
  });
});

describe('useActivityIntervals', () => {
  it('still asks once for intervals it has never stored', async () => {
    const { result, rerender } = await renderHook(() => useActivityIntervals('a1'), { wrapper });

    await waitFor(() => expect(engine.syncActivityIntervals).toHaveBeenCalledWith('a1'));
    await waitFor(() => expect(result.current.data).toEqual([]));
    await rerender({});

    expect(engine.syncActivityIntervals).toHaveBeenCalledTimes(1);
  });
});
