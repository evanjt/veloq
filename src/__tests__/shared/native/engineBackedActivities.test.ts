import {
  FfiStartOutcome,
  activities,
  RangeCoverage,
  type WellnessDay,
  type PaceCurveRow,
  type PowerCurveRow,
} from 'veloqrs';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useAuthStore } from '@/shared/app/AuthStore';
import {
  useActivityWindowRequest,
  useInfiniteActivities,
  useRangeActivities,
} from '@/features/activity/hooks/useActivities';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { useOldestActivityDate } from '@/shared/app/useOldestActivityDate';
import { getEngine } from '@/shared/native/engine';
import { addDaysToDay } from '@/shared/time/startDate';
import { queryKeys } from '@/shared/query/queryKeys';
import { feedCard } from '@/__tests__/__shared__/feedCard';
import { NO_STATED_FORM } from '@/__tests__/__shared__/noStatedForm';
import { useAthlete } from '@/shared/app/useAthlete';
import { useWellness, useWellnessForDate } from '@/features/wellness/hooks/useWellness';
import { usePowerCurve } from '@/features/stats/hooks/usePowerCurve';
import { usePaceCurve } from '@/features/stats/hooks/usePaceCurve';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

let mockFocused = true;

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  ...require('@/__tests__/__shared__/setupStandIns').routerStandIn(),
  useIsFocused: () => mockFocused,
}));

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useNetwork: () => ({ isOnline: mockIsOnline }),
      useIsOnline: () => mockIsOnline,
    }),
    () => jest.requireActual('@/shared/app/NetworkContext'),
  ])
);

jest.mock('@/shared/app/UnitPreferenceStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/UnitPreferenceStore',
    [
      () => jest.requireActual('@/shared/app/UnitPreferenceStore'),
      () => {
        const state = {
          refreshResolved: () => mockRefreshResolved(),
        };
        return { useUnitPreference: (selector: (s: unknown) => unknown) => selector(state) };
      },
    ],
    1
  )
);

jest.mock('@/features/home/lib/widgetBridge', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/lib/widgetBridge',
    [
      () => jest.requireActual('@/features/home/lib/widgetBridge'),
      () => ({
        scheduleWidgetSnapshot: jest.fn(),
      }),
    ],
    1
  )
);

let mockIsOnline = true;

const engine = {
  getFeedCards: jest.fn(),
  syncActivitiesWindow: jest.fn(),
  getSetting: jest.fn(),
  subscribe: jest.fn(() => () => {}),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

async function reconnect(rerender: (props: object) => Promise<void> | void): Promise<void> {
  mockIsOnline = false;
  await act(async () => await rerender({}));
  mockIsOnline = true;
  await act(async () => await rerender({}));
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));
}

const mockRefreshResolved = jest.fn();

const engineEngineBackedProfile = {
  getAthleteProfile: jest.fn(),
  getWellnessDays: jest.fn(),
  subscribe: jest.fn(() => () => {}),
};

function stored(days: WellnessDay[]) {
  return {
    days,
    coverage: days.length > 0 ? RangeCoverage.Loaded : RangeCoverage.Empty,
    ...NO_STATED_FORM,
  };
}

const engineEngineBackedCurves = {
  getPowerCurve: jest.fn(),
  getPaceCurve: jest.fn(),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  getBodiesStored: jest.fn(() => 0),
  triggerRefresh: jest.fn(),
};

const FETCHED_AT = Date.UTC(2026, 7, 8);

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

afterAll(settleVariants);

describe('engineBackedActivities', () => {
  beforeAll(() => {
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/app/UnitPreferenceStore', 0);
    useVariant('@/features/home/lib/widgetBridge', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the feed's cards and the timeline's oldest date are read from
   * SQLite, and a window the launch sync did not cover has to be requested once.
   *
   * A window that failed for the connection is the engine's to ask again, on the
   * online edge it is pushed, so the reconnect edge asks nothing from here.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    engine.getFeedCards.mockReturnValue([]);
    engine.getSetting.mockReturnValue(null);
    engine.syncActivitiesWindow.mockReturnValue(FfiStartOutcome.Started);
    mockIsOnline = true;
    useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  });

  afterEach(() => {
    client.clear();
  });

  /** Drop the connection and bring it back, letting every effect and refetch run. */

  describe('useActivityWindowRequest', () => {
    it('asks the engine to fill the window', async () => {
      await renderHook(() => useActivityWindowRequest('2024-01-01', '2024-06-01'), { wrapper });

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalled());
      expect(engine.syncActivitiesWindow).toHaveBeenCalledWith('2024-01-01', '2024-06-01');
    });

    it('requests a given window only once', async () => {
      const { rerender } = await renderHook(
        () => useActivityWindowRequest('2024-01-01', '2024-06-01'),
        { wrapper }
      );
      await rerender({});
      await rerender({});

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));
    });

    it('re-asks for a window the engine refused', async () => {
      engine.syncActivitiesWindow.mockReturnValue(FfiStartOutcome.Busy);

      const { rerender, unmount } = await renderHook(
        () => useActivityWindowRequest('2024-01-01', '2024-06-01'),
        { wrapper }
      );
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));
      await unmount();

      engine.syncActivitiesWindow.mockReturnValue(FfiStartOutcome.Started);
      await rerender({});
      await renderHook(() => useActivityWindowRequest('2024-01-01', '2024-06-01'), { wrapper });

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(2));
    });

    it('re-asks for a window whose request threw', async () => {
      engine.syncActivitiesWindow.mockImplementation(() => {
        throw new Error('offline');
      });

      const first = await renderHook(() => useActivityWindowRequest('2024-01-01', '2024-06-01'), {
        wrapper,
      });
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));
      await first.unmount();

      engine.syncActivitiesWindow.mockReturnValue(FfiStartOutcome.Started);
      await renderHook(() => useActivityWindowRequest('2024-01-01', '2024-06-01'), { wrapper });

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(2));
    });

    it('leaves a window to the engine on the reconnect edge', async () => {
      const { rerender } = await renderHook(
        () => useActivityWindowRequest('2024-01-01', '2024-06-01'),
        { wrapper }
      );
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await reconnect(rerender);

      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);
    });

    it('keeps an accepted window to one ask while the connection holds', async () => {
      const { rerender } = await renderHook(
        () => useActivityWindowRequest('2024-01-01', '2024-06-01'),
        { wrapper }
      );
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await act(async () => await rerender({}));
      await act(async () => await rerender({}));

      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);
    });

    it('asks again for the same window after the athlete changes', async () => {
      const { rerender } = await renderHook(
        () => useActivityWindowRequest('2024-01-01', '2024-06-01'),
        { wrapper }
      );
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await act(() => useAuthStore.setState({ athleteId: 'i2' }));
      await act(async () => await rerender({}));

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(2));
    });

    it('names no running download for a window the engine says is not owed', async () => {
      engine.syncActivitiesWindow.mockReturnValue(FfiStartOutcome.NotOwed);
      const accepted = jest.spyOn(useSyncDateRange.getState(), 'windowAccepted');

      await renderHook(() => useActivityWindowRequest('2024-01-01', '2024-06-01'), { wrapper });

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));
      expect(accepted).not.toHaveBeenCalled();
    });
  });

  describe('useOldestActivityDate', () => {
    it('returns the date the sync stored', async () => {
      engine.getSetting.mockReturnValue('2019-04-02T06:00:00');

      const { result } = await renderHook(() => useOldestActivityDate(), { wrapper });

      await waitFor(() => expect(result.current.data).not.toBeUndefined());
      expect(result.current.data?.getFullYear()).toBe(2019);
    });

    it('returns null before the first sync has stored one', async () => {
      const { result } = await renderHook(() => useOldestActivityDate(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toBeNull();
    });

    it('returns null for an unparseable stored value', async () => {
      engine.getSetting.mockReturnValue('not a date');

      const { result } = await renderHook(() => useOldestActivityDate(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toBeNull();
    });
  });

  describe('useInfiniteActivities', () => {
    vaultIt('lists the cards the engine typed for the window', async () => {
      engine.getFeedCards.mockReturnValue([
        feedCard({ id: 'local-ride-3', name: 'Canal path', intervalsWebId: 'i903', hasGps: true }),
      ]);

      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });

      await waitFor(() => expect(result.current.allActivities).toHaveLength(1));
      expect(result.current.allActivities[0]).toMatchObject({
        id: 'local-ride-3',
        intervalsWebId: 'i903',
        hasGps: true,
      });
    });

    it('reads its pages once on return after announcements while hidden, asking for no window', async () => {
      const handlers: ((payload?: unknown) => void)[] = [];
      (engine.subscribe as jest.Mock).mockImplementation(
        (event: string, cb: (payload?: unknown) => void) => {
          if (event === 'activities') handlers.push(cb);
          return () => {
            const at = handlers.indexOf(cb);
            if (at >= 0) handlers.splice(at, 1);
          };
        }
      );
      const { rerender } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(engine.getFeedCards).toHaveBeenCalledTimes(1));
      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);

      mockFocused = false;
      await act(async () => await rerender({}));
      await act(async () => {
        for (let i = 0; i < 3; i += 1) handlers.forEach((cb) => cb());
      });
      expect(engine.getFeedCards).toHaveBeenCalledTimes(1);

      mockFocused = true;
      await act(async () => await rerender({}));
      await waitFor(() => expect(engine.getFeedCards).toHaveBeenCalledTimes(2));
      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);
    });

    it('can page back to the newest window after the cap evicts it', async () => {
      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });
      const head = () => (result.current.data?.pageParams[0] as { newest: string }).newest;
      // The fetch resolves before React renders its result, so wait for the rendered head to match.
      const page = async (direction: 'fetchNextPage' | 'fetchPreviousPage') => {
        let settled: { newest: string } | undefined;
        await act(async () => {
          const fetched = await result.current[direction]();
          settled = fetched.data?.pageParams[0] as { newest: string };
        });
        await waitFor(() => expect(head()).toBe(settled?.newest));
        await waitFor(() => expect(result.current.isFetching).toBe(false));
      };
      await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      const newest = head();

      for (let n = 0; n < 15 && head() === newest; n += 1) {
        await page('fetchNextPage');
      }

      expect(result.current.data?.pages).toHaveLength(10);
      expect(head()).not.toBe(newest);
      expect(result.current.hasPreviousPage).toBe(true);
      await page('fetchPreviousPage');
      expect(result.current.data?.pages).toHaveLength(10);

      for (let n = 0; n < 11 && result.current.hasPreviousPage; n += 1) {
        await page('fetchPreviousPage');
      }
      expect(head()).toBe(newest);
      expect(result.current.hasPreviousPage).toBe(false);
    });

    it('stops paging after the known oldest activity', async () => {
      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(result.current.data?.pageParams).toHaveLength(1));
      const first = result.current.data?.pageParams[0] as { oldest: string };
      const oldest = addDaysToDay(first.oldest, -5);
      await act(() =>
        client.setQueryData(queryKeys.calendar.oldestDate, new Date(`${oldest}T12:00:00Z`))
      );

      await waitFor(() => expect(result.current.hasNextPage).toBe(true));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    });
    it('opens the first page from the dates read, not the filter ranges', async () => {
      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(result.current.data?.pageParams).toHaveLength(1));
      expect(activities.getFeedDateSpan).toHaveBeenCalled();
      expect(activities.getFeedFilterBounds).not.toHaveBeenCalled();
    });

    it('stops paging after the oldest stored activity when no census date is held', async () => {
      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(result.current.data?.pageParams).toHaveLength(1));
      const first = result.current.data?.pageParams[0] as { oldest: string };
      const oldest = addDaysToDay(first.oldest, -5);
      (activities.getFeedDateSpan as jest.Mock).mockReturnValue({
        oldestTs: Date.parse(`${oldest}T12:00:00Z`) / 1000,
      });
      await act(() => client.invalidateQueries({ queryKey: queryKeys.activities.dateSpan }));

      await waitFor(() => expect(result.current.hasNextPage).toBe(true));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.hasNextPage).toBe(false));
    });

    it('keeps paging when neither a census date nor a stored activity is known', async () => {
      (activities.getFeedDateSpan as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(result.current.data?.pageParams).toHaveLength(1));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      expect(result.current.hasNextPage).toBe(true);
    });

    vaultIt('asks again for a feed page after the athlete changes', async () => {
      const { rerender } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await act(() => useAuthStore.setState({ athleteId: 'i2' }));
      await act(async () => await rerender({}));

      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(2));
    });

    it('leaves the feed window to the engine on the reconnect edge', async () => {
      const { rerender } = await renderHook(() => useInfiniteActivities(), { wrapper });
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await reconnect(rerender);

      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);
    });
  });

  describe('useRangeActivities', () => {
    it('reads March 2024 from the engine with no scrolling and asks for nothing outside it', async () => {
      engine.getFeedCards.mockReturnValue([feedCard({ id: 'mar', name: 'March ride' })]);
      const range = { oldest: '2024-03-01', newest: '2024-03-31' };

      const { result } = await renderHook(() => useRangeActivities(range), { wrapper });

      await waitFor(() => expect(result.current.allActivities.map((a) => a.id)).toContain('mar'));
      const windows = engine.getFeedCards.mock.calls as [number, number][];
      expect(windows[0][1]).toBe(Date.UTC(2024, 2, 31, 23, 59, 59) / 1000);
      for (const [from, to] of windows) {
        expect(from).toBeGreaterThanOrEqual(Date.UTC(2024, 2, 1) / 1000);
        expect(to).toBeLessThanOrEqual(Date.UTC(2024, 2, 31, 23, 59, 59) / 1000);
      }
      expect(engine.syncActivitiesWindow).toHaveBeenCalledWith('2024-03-02', '2024-03-31');
    });

    it('stops paging at the first day of the range', async () => {
      const range = { oldest: '2024-03-01', newest: '2024-03-31' };
      const { result } = await renderHook(() => useRangeActivities(range), { wrapper });
      await waitFor(() => expect(result.current.hasNextPage).toBe(true));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.hasNextPage).toBe(false));
      expect(engine.syncActivitiesWindow).toHaveBeenLastCalledWith('2024-03-01', '2024-03-01');
    });

    it('leaves the range window to the engine on the reconnect edge', async () => {
      const range = { oldest: '2024-03-01', newest: '2024-03-31' };
      const { rerender } = await renderHook(() => useRangeActivities(range), { wrapper });
      await waitFor(() => expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1));

      await reconnect(rerender);

      expect(engine.syncActivitiesWindow).toHaveBeenCalledTimes(1);
    });

    vaultIt('reads nothing while no range is set', async () => {
      await renderHook(() => useRangeActivities(null), { wrapper });
      expect(engine.getFeedCards).not.toHaveBeenCalled();
    });
  });
});

describe('engineBackedProfile', () => {
  beforeAll(() => {
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/app/UnitPreferenceStore', 1);
    useVariant('@/features/home/lib/widgetBridge', 1);
  });

  /**
   * Scenario: athlete and wellness are read from SQLite rather than fetched.
   * Each read must survive the engine having nothing stored without taking a
   * screen down, and the profile's unit and form preferences must reach the
   * stores that every screen reads them from.
   */

  // One stable identity per store field: a fresh jest.fn() per render would make
  // the profile effect re-run forever.

  /** The days a window holds, as the engine answers them with the window's coverage. */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(
      engineEngineBackedProfile as unknown as ReturnType<typeof getEngine>
    );
    engineEngineBackedProfile.getAthleteProfile.mockReturnValue(null);
    engineEngineBackedProfile.getWellnessDays.mockReturnValue(stored([]));
    useAuthStore.setState({ isAuthenticated: true });
  });

  afterEach(() => {
    client.clear();
  });

  describe('useAthlete', () => {
    it('has the unit store re-read the engine once the profile is read', async () => {
      const profile = {
        id: 'i1',
        name: 'Demo',
        measurementPreference: 'feet',
        unitSystem: 'imperial',
        unitSystemSource: 'intervals.icu',
        formAsPercent: true,
      };
      engineEngineBackedProfile.getAthleteProfile.mockReturnValue(profile);

      const { result } = await renderHook(() => useAthlete(), { wrapper });

      await waitFor(() => expect(result.current.data).not.toBeUndefined());
      expect(result.current.data).toEqual(profile);
      expect(mockRefreshResolved).toHaveBeenCalled();
    });

    vaultIt('reads as absent when nothing has been synced', async () => {
      const { result } = await renderHook(() => useAthlete(), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toBeNull();
    });
  });

  describe('useWellness', () => {
    it('carries each stored day through, in the order the engine gave them', async () => {
      engineEngineBackedProfile.getWellnessDays.mockReturnValue(
        stored([
          { date: '2026-07-01', ctl: 60, sportLoad: [] },
          { date: '2026-07-02', ctl: 61, sportLoad: [] },
        ])
      );

      const { result } = await renderHook(() => useWellness('1m'), { wrapper });

      await waitFor(() => expect(result.current.data?.length).toBe(2));
      expect(result.current.data?.map((d) => d.id)).toEqual(['2026-07-01', '2026-07-02']);
      expect(result.current.data?.[1].ctl).toBe(61);
    });

    it('keeps the per-sport loads the daily load bar sums', async () => {
      engineEngineBackedProfile.getWellnessDays.mockReturnValue(
        stored([
          {
            date: '2026-07-01',
            ctl: 60,
            sportLoad: [
              { sportGroup: 'Ride', load: 63 },
              { sportGroup: 'Run', load: 28 },
            ],
          },
        ])
      );

      const { result } = await renderHook(() => useWellness('1m'), { wrapper });

      await waitFor(() => expect(result.current.data?.length).toBe(1));
      const total = result.current.data?.[0].sportInfo?.reduce((sum, s) => sum + (s.load ?? 0), 0);
      expect(total).toBe(91);
    });

    vaultIt('asks for the window the range covers', async () => {
      const { result } = await renderHook(() => useWellness('7d'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      const [oldest, newest] = engineEngineBackedProfile.getWellnessDays.mock.calls[0];
      expect(oldest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(newest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(oldest < newest).toBe(true);
    });
  });

  describe('useWellnessForDate', () => {
    it('returns the single day stored for that date', async () => {
      engineEngineBackedProfile.getWellnessDays.mockReturnValue(
        stored([{ date: '2026-07-04', ctl: 62, sportLoad: [] }])
      );

      const { result } = await renderHook(() => useWellnessForDate('2026-07-04'), { wrapper });

      await waitFor(() => expect(result.current.data).not.toBeUndefined());
      expect(result.current.data?.ctl).toBe(62);
      expect(engineEngineBackedProfile.getWellnessDays).toHaveBeenCalledWith(
        '2026-07-04',
        '2026-07-04'
      );
    });

    it('returns null for a date with no stored day', async () => {
      const { result } = await renderHook(() => useWellnessForDate('2026-07-04'), { wrapper });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.data).toBeNull();
    });
  });
});

describe('engineBackedCurves', () => {
  beforeAll(() => {
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/app/UnitPreferenceStore', 0);
    useVariant('@/features/home/lib/widgetBridge', 0);
  });

  /**
   * Scenario: curves and activity intervals are per-parameter fetches the launch
   * sync cannot prefetch. Each read returns what is stored
   * and asks Rust for anything absent.
   *
   * The bodies are parsed by the engine (`persistence/curves.rs`), which answers
   * `null` both for a window never fetched and for a body that will not parse,
   * so a broken body renders as "no data" rather than taking the chart down.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(
      engineEngineBackedCurves as unknown as ReturnType<typeof getEngine>
    );
    engineEngineBackedCurves.getPowerCurve.mockReturnValue(null);
    engineEngineBackedCurves.getPaceCurve.mockReturnValue(null);
    useAuthStore.setState({ isAuthenticated: true });
  });

  afterEach(() => {
    client.clear();
  });

  /** A stored curve carries the time it was fetched, epoch millis. */

  /** What the engine hands back for a stored power curve. */

  describe('usePowerCurve', () => {
    it('asks Rust for a curve it has never stored', async () => {
      await renderHook(() => usePowerCurve({ sport: 'Ride', days: 90 }), { wrapper });

      await waitFor(() =>
        expect(engineEngineBackedCurves.syncPowerCurve).toHaveBeenCalledWith('Ride', 90)
      );
    });

    it('does not re-request a curve it already holds', async () => {
      engineEngineBackedCurves.getPowerCurve.mockReturnValue(powerCurve());

      const { result } = await renderHook(() => usePowerCurve({ sport: 'Ride', days: 90 }), {
        wrapper,
      });

      await waitFor(() => expect(result.current.data?.watts).toEqual([9]));
      expect(engineEngineBackedCurves.syncPowerCurve).not.toHaveBeenCalled();
    });

    vaultIt('hands back the time the stored body was fetched', async () => {
      engineEngineBackedCurves.getPowerCurve.mockReturnValue(powerCurve());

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
      engineEngineBackedCurves.getPowerCurve.mockReturnValue(null);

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
      engineEngineBackedCurves.getPaceCurve.mockReturnValue(paceCurve({ criticalSpeed: 3.4 }));

      const { result } = await renderHook(() => usePaceCurve({ sport: 'Run', days: 42 }), {
        wrapper,
      });

      await waitFor(() => expect(result.current.data?.criticalSpeed).toBe(3.4));
    });

    it('keys the request on the gap flag', async () => {
      await renderHook(() => usePaceCurve({ sport: 'Run', days: 42, gap: true }), { wrapper });

      await waitFor(() =>
        expect(engineEngineBackedCurves.syncPaceCurve).toHaveBeenCalledWith('Run', 42, true)
      );
    });

    vaultIt('asks Rust for nothing while it is disabled', async () => {
      // The fitness screen holds a Run and a Swim curve for its threshold
      // readouts, and only the sport in view renders one. A disabled curve that
      // still fetched cost a download and a `curve_bodies` row per time range.
      await renderHook(() => usePaceCurve({ sport: 'Swim', days: 42, enabled: false }), {
        wrapper,
      });

      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(engineEngineBackedCurves.syncPaceCurve).not.toHaveBeenCalled();
    });
  });
});
