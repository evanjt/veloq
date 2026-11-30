/**
 * Scenario: curves and activity intervals are per-parameter fetches the launch
 * sync cannot prefetch. Each read returns what is stored
 * and asks Rust for anything absent.
 *
 * The bodies are parsed by the engine (`persistence/curves.rs`), which answers
 * `null` both for a window never fetched and for a body that will not parse,
 * so a broken body renders as "no data" rather than taking the chart down.
 */

import { renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { useAuthStore } from '@/shared/app/AuthStore';
import { usePowerCurve } from '@/features/stats/hooks/usePowerCurve';
import { usePaceCurve } from '@/features/stats/hooks/usePaceCurve';
import { getEngine } from '@/shared/native/engine';
import type { PaceCurveRow, PowerCurveRow } from 'veloqrs';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

const engine = {
  getPowerCurve: jest.fn(),
  getPaceCurve: jest.fn(),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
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
  useAuthStore.setState({ isAuthenticated: true });
});

afterEach(() => {
  client.clear();
});

/** A stored curve carries the time it was fetched, epoch millis. */
const FETCHED_AT = Date.UTC(2026, 7, 8);

/** What the engine hands back for a stored power curve. */
function powerCurve(): PowerCurveRow {
  return {
    sport: 'Ride',
    secs: [1],
    watts: [9],
    models: [],
    activities: {},
    fetchedAt: FETCHED_AT,
    source: 'intervals',
  };
}

function paceCurve(extra: Partial<PaceCurveRow> = {}): PaceCurveRow {
  return {
    sport: 'Run',
    distances: [100],
    times: [20],
    pace: [5],
    paceTexts: [],
    activities: {},
    fetchedAt: FETCHED_AT,
    source: 'intervals',
    ...extra,
  };
}

describe('usePowerCurve', () => {
  it('asks Rust for a curve it has never stored', async () => {
    await renderHook(() => usePowerCurve({ sport: 'Ride', days: 90 }), { wrapper });

    await waitFor(() => expect(engine.syncPowerCurve).toHaveBeenCalledWith('Ride', 90));
  });

  it('does not re-request a curve it already holds', async () => {
    engine.getPowerCurve.mockReturnValue(powerCurve());

    const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride', days: 90 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data?.watts).toEqual([9]));
    expect(engine.syncPowerCurve).not.toHaveBeenCalled();
  });

  vaultIt('hands back the time the stored body was fetched', async () => {
    engine.getPowerCurve.mockReturnValue(powerCurve());

    const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride', days: 90 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.fetchedAt).toBe(FETCHED_AT));
  });

  vaultIt('has no fetch time for a curve it has never stored', async () => {
    const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride' }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.fetchedAt).toBeNull();
  });

  it('reports nothing stored when the engine cannot answer with a curve', async () => {
    // A body that will not parse reaches here as `null`, the same answer as a
    // window never fetched: neither is a curve to draw.
    engine.getPowerCurve.mockReturnValue(null);

    const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride' }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.fetchedAt).toBeNull();
    expect(result.current.data?.watts).toEqual([]);
  });

  vaultIt('renders an empty curve while the fetch is in flight', async () => {
    const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride' }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.watts).toEqual([]);
  });
});

describe('usePaceCurve', () => {
  vaultIt('leaves the 42-day snapshot with the Rust curve writer', async () => {
    engine.getPaceCurve.mockReturnValue(paceCurve({ criticalSpeed: 3.4 }));

    const { result } = await renderHook(() => usePaceCurve({ sport: 'Run', days: 42 }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.data?.criticalSpeed).toBe(3.4));
  });

  it('keys the request on the gap flag', async () => {
    await renderHook(() => usePaceCurve({ sport: 'Run', days: 42, gap: true }), { wrapper });

    await waitFor(() => expect(engine.syncPaceCurve).toHaveBeenCalledWith('Run', 42, true));
  });

  vaultIt('asks Rust for nothing while it is disabled', async () => {
    // The fitness screen holds a Run and a Swim curve for its threshold
    // readouts, and only the sport in view renders one. A disabled curve that
    // still fetched cost a download and a `curve_bodies` row per time range.
    await renderHook(() => usePaceCurve({ sport: 'Swim', days: 42, enabled: false }), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(engine.syncPaceCurve).not.toHaveBeenCalled();
  });
});
