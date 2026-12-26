/**
 * Scenario: Best Efforts draws the bests for a period, and used to read a power or pace curve per sport and pick the
 * checkpoints out of it in TypeScript.
 *
 * Expected behaviour: it reads the one engine screen read for the period,
 * reads no curve export, and only a curve the read reports as never
 * fetched, for a sport the caller shows, is asked for.
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { useFeedDateSpan } from '@/features/activity/hooks/useFeedDateSpan';
import { useBestEfforts } from '@/features/stats/hooks/useBestEfforts';
import { useBestEffortsVisit } from '@/features/fitness/hooks/useBestEffortsVisit';
import { appQueryOptions } from '@/shared/query/QueryProvider';
import { useClosedScreenInvalidation } from '@/shared/query/useClosedScreenInvalidation';
import { bestEffortsOf } from '@/features/stats/hooks/useSeasonBests';
import { t } from 'i18next';
import { getEngine } from '@/shared/native/engine';
import { FfiBestEffortKind, type BestEffortsData } from 'veloqrs';
import { initialiseI18n } from '@/i18n';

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

type Listener = (payload: unknown) => void;
const engineListeners = new Map<string, Set<Listener>>();

function announce(event: string) {
  engineListeners.get(event)?.forEach((callback) => callback({}));
}

const engine = {
  getBestEffortsData: jest.fn(),
  beginBestEffortsVisit: jest.fn(),
  getPowerCurve: jest.fn(),
  getPaceCurve: jest.fn(),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
  subscribe: jest.fn((event: string, callback: Listener) => {
    const set = engineListeners.get(event) ?? new Set<Listener>();
    engineListeners.set(event, set);
    set.add(callback);
    return () => set.delete(callback);
  }),
  getBodiesStored: jest.fn(() => 0),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

/** Running fetched with a 5K best, cycling and swimming never fetched. */
function screen(): BestEffortsData {
  return {
    sports: [
      {
        sport: 'Ride',
        held: true,
        fetched: false,
        efforts: [{ kind: FfiBestEffortKind.Duration, checkpoint: 300, isNew: false }],
      },
      {
        sport: 'Run',
        held: true,
        fetched: true,
        efforts: [
          { kind: FfiBestEffortKind.Distance, checkpoint: 1000, isNew: false },
          {
            kind: FfiBestEffortKind.Distance,
            checkpoint: 5000,
            value: 4,
            time: 1250,
            activityId: 'tempo',
            paceMetricText: '4:10',
            paceImperialText: '6:43',
            isNew: false,
          },
        ],
      },
      {
        sport: 'Swim',
        held: true,
        fetched: false,
        efforts: [{ kind: FfiBestEffortKind.Distance, checkpoint: 400, isNew: false }],
      },
    ],
    climbing: [],
    newPeriods: [],
  };
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
  engineListeners.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  engine.getBestEffortsData.mockReturnValue(screen());
});

const relativeTimeFormat = (Intl as unknown as Record<string, unknown>).RelativeTimeFormat;

afterEach(() => {
  (Intl as unknown as Record<string, unknown>).RelativeTimeFormat = relativeTimeFormat;
  client.clear();
});

/** The clock the rows are read against, so a time since the start is fixed. */
const NOW_MS = Date.UTC(2026, 8, 20, 12);

describe('the rows read from the screen read', () => {
  it('reads the running bests from the screen read and no curve', async () => {
    const { result } = await renderHook(() => useBestEfforts(42, ['Run']), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(bestEffortsOf(result.current.data, 'Running', t, NOW_MS)).toEqual([
      {
        label: '1K',
        checkpoint: 1000,
        value: null,
        time: null,
        wattsPerKg: null,
        activityId: undefined,
        activity: undefined,
        isNew: false,
        paceMetricText: null,
        paceImperialText: null,
      },
      {
        label: '5K',
        checkpoint: 5000,
        value: 4,
        time: 1250,
        wattsPerKg: null,
        activityId: 'tempo',
        activity: undefined,
        isNew: false,
        paceMetricText: '4:10',
        paceImperialText: '6:43',
      },
    ]);
    expect(engine.getBestEffortsData).toHaveBeenCalledWith(42);
    expect(engine.getPaceCurve).not.toHaveBeenCalled();
    expect(engine.getPowerCurve).not.toHaveBeenCalled();
  });

  it('carries watts per kilogram beside the watts', async () => {
    engine.getBestEffortsData.mockReturnValue({
      sports: [
        {
          sport: 'Ride',
          held: true,
          fetched: true,
          efforts: [
            { kind: FfiBestEffortKind.Duration, checkpoint: 300, value: 300, wattsPerKg: 4.2 },
          ],
        },
      ],
      climbing: [],
    });
    const { result } = await renderHook(() => useBestEfforts(42, ['Ride']), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(bestEffortsOf(result.current.data, 'Cycling', t, NOW_MS)[0]).toMatchObject({
      value: 300,
      wattsPerKg: 4.2,
    });
  });

  /**
   * Scenario: Hermes on Android has no `Intl.RelativeTimeFormat`, and reading a new best's
   * date crashed the screen.
   *
   * Expected behaviour: the date still reads as time since the start with the constructor absent.
   */
  it("words a new best's date as time since its start, an old one by its day", async () => {
    delete (Intl as unknown as Record<string, unknown>).RelativeTimeFormat;
    const fiveHoursBefore = NOW_MS / 1000 - 5 * 3600;
    engine.getBestEffortsData.mockReturnValue({
      sports: [
        {
          sport: 'Run',
          held: true,
          fetched: true,
          efforts: [
            {
              kind: FfiBestEffortKind.Distance,
              checkpoint: 5000,
              value: 4,
              time: 1250,
              activityId: 'tempo',
              paceMetricText: '4:10',
              paceImperialText: '6:43',
              isNew: true,
              activity: { activityId: 'tempo', name: 'Tempo', date: fiveHoursBefore },
            },
            {
              kind: FfiBestEffortKind.Distance,
              checkpoint: 1000,
              value: 2.5,
              time: 240,
              activityId: 'steady',
              paceMetricText: '4:00',
              paceImperialText: '6:26',
              isNew: false,
              activity: { activityId: 'steady', name: 'Steady', date: fiveHoursBefore },
            },
          ],
        },
      ],
      climbing: [],
      newPeriods: [],
    });
    const { result } = await renderHook(() => useBestEfforts(42, ['Run']), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    const [fresh, old] = bestEffortsOf(result.current.data, 'Running', t, NOW_MS);
    expect(fresh).toMatchObject({ isNew: true, activity: { name: 'Tempo', date: '5 hours ago' } });
    expect(old).toMatchObject({ isNew: false, activity: { name: 'Steady', date: '2026-09-20' } });
  });
});

describe('the Best Efforts screen read', () => {
  it('hands back each curve wait, so the screen can tell never fetched from no efforts', async () => {
    const { result } = await renderHook(() => useBestEfforts(0, ['Ride', 'Run', 'Swim']), {
      wrapper,
    });

    await waitFor(() => expect(result.current.curves.Ride.status).toBe('waiting'));
    expect(result.current.curves.Ride.fetched).toBe(false);
    expect(result.current.curves.Run).toMatchObject({ fetched: true, status: 'idle' });

    engine.syncPowerCurve.mockClear();
    result.current.curves.Ride.retry();
    await waitFor(() => expect(engine.syncPowerCurve).toHaveBeenCalledWith('Ride', 0));
  });

  it('carries a failed read as an error rather than as empty bests', async () => {
    engine.getBestEffortsData.mockImplementation(() => {
      throw new Error('database is locked');
    });

    const { result } = await renderHook(() => useBestEfforts(90, ['Run']), { wrapper });

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(engine.syncPaceCurve).not.toHaveBeenCalled();
  });
});

describe('a read held while its screen is closed', () => {
  /**
   * Scenario: the athlete opens Best Efforts and goes back. A sync then lands a new
   * 5K best while no page is mounted, and the Fitness trophy lights for it.
   *
   * Expected behaviour: the next visit reads the new best. The activities
   * announcement marks the read out of date, and the app's query defaults refetch
   * a marked read on mount, so the visit does not show the answer cached before
   * the sync.
   */
  function screenWithNewFiveK(): BestEffortsData {
    const data = screen();
    const fiveK = data.sports
      .find((s) => s.sport === 'Run')
      ?.efforts.find((effort) => effort.checkpoint === 5000);
    if (fiveK) fiveK.isNew = true;
    return data;
  }

  it('reads a best the sync landed while the page was unmounted', async () => {
    const appClient = new QueryClient({
      defaultOptions: { queries: { ...appQueryOptions, retry: false } },
    });
    const appWrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: appClient }, children);

    await renderHook(() => useClosedScreenInvalidation(), { wrapper: appWrapper });

    const firstVisit = await renderHook(() => useBestEfforts(42, ['Run']), {
      wrapper: appWrapper,
    });
    await waitFor(() => expect(firstVisit.result.current.data).toBeDefined());
    firstVisit.unmount();

    engine.getBestEffortsData.mockReturnValue(screenWithNewFiveK());
    await act(async () => {
      announce('activities');
    });

    const nextVisit = await renderHook(() => useBestEfforts(42, ['Run']), {
      wrapper: appWrapper,
    });
    await waitFor(() =>
      expect(
        nextVisit.result.current.data?.sports
          .find((s) => s.sport === 'Run')
          ?.efforts.find((effort) => effort.checkpoint === 5000)?.isNew
      ).toBe(true)
    );
    appClient.clear();
  });

  it('reads the feed span a sync widened while the feed was unmounted', async () => {
    const appClient = new QueryClient({
      defaultOptions: { queries: { ...appQueryOptions, retry: false } },
    });
    const appWrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: appClient }, children);
    const veloqrs = jest.requireMock('veloqrs');
    const span = jest.spyOn(veloqrs.activities, 'getFeedDateSpan');
    span.mockReturnValue({ oldest: '2024-01-01', newest: '2024-06-01' });

    await renderHook(() => useClosedScreenInvalidation(), { wrapper: appWrapper });
    const firstVisit = await renderHook(() => useFeedDateSpan(), { wrapper: appWrapper });
    await waitFor(() => expect(firstVisit.result.current.data).toBeTruthy());
    firstVisit.unmount();

    span.mockReturnValue({ oldest: '2024-01-01', newest: '2024-07-01' });
    await act(async () => {
      announce('activities');
    });

    const nextVisit = await renderHook(() => useFeedDateSpan(), { wrapper: appWrapper });
    await waitFor(() =>
      expect(nextVisit.result.current.data).toEqual({ oldest: '2024-01-01', newest: '2024-07-01' })
    );
    span.mockRestore();
    appClient.clear();
  });
});

describe('a visit over a read the page held', () => {
  /**
   * Scenario: the engine shows a best to the visit that begins after it is judged. A visit moves
   * the bests judged since the last visit to shown, and a read marks the bests its visit showed.
   * The page begins a visit on every mount, ahead of its read, and the read it holds is kept
   * with no clock expiry.
   *
   * Expected behaviour: a read held from an earlier visit is dropped when a visit begins, so the
   * read the visit draws carries the marks of that visit and no others.
   */
  let judgedSinceVisit = false;
  let markedByVisit = false;

  function fiveKOf(data: BestEffortsData | null | undefined) {
    return data?.sports.find((s) => s.sport === 'Run')?.efforts.find((e) => e.checkpoint === 5000);
  }

  /** The page's own order: begin the visit, then read the screen. */
  function useVisitAndRead() {
    useBestEffortsVisit();
    return useBestEfforts(42, ['Run']);
  }

  beforeEach(() => {
    judgedSinceVisit = false;
    markedByVisit = false;
    engine.beginBestEffortsVisit.mockImplementation(() => {
      markedByVisit = judgedSinceVisit;
      judgedSinceVisit = false;
    });
    engine.getBestEffortsData.mockImplementation(() => {
      const data = screen();
      const fiveK = fiveKOf(data);
      if (fiveK) fiveK.isNew = markedByVisit;
      return data;
    });
  });

  function appClientWith() {
    const appClient = new QueryClient({
      defaultOptions: { queries: { ...appQueryOptions, retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: appClient }, children);
    return { client: appClient, wrapper };
  }

  it('clears the mark once a later visit has shown it', async () => {
    const { client: appClient, wrapper: appWrapper } = appClientWith();
    judgedSinceVisit = true;

    const firstVisit = await renderHook(() => useVisitAndRead(), { wrapper: appWrapper });
    await waitFor(() => expect(fiveKOf(firstVisit.result.current.data)?.isNew).toBe(true));
    firstVisit.unmount();

    const secondVisit = await renderHook(() => useVisitAndRead(), { wrapper: appWrapper });
    await waitFor(() => expect(secondVisit.result.current.data).toBeDefined());
    expect(fiveKOf(secondVisit.result.current.data)?.isNew).toBe(false);
    appClient.clear();
  });

  it('marks a best judged while the page was open, on the visit that follows', async () => {
    const { client: appClient, wrapper: appWrapper } = appClientWith();
    await renderHook(() => useClosedScreenInvalidation(), { wrapper: appWrapper });

    const firstVisit = await renderHook(() => useVisitAndRead(), { wrapper: appWrapper });
    await waitFor(() => expect(firstVisit.result.current.data).toBeDefined());
    expect(fiveKOf(firstVisit.result.current.data)?.isNew).toBe(false);

    // The sync lands a new best while the page is open. The announcement refetches the open
    // read, which still shows nothing because no visit has begun since the best was judged.
    judgedSinceVisit = true;
    const readsBefore = engine.getBestEffortsData.mock.calls.length;
    await act(async () => {
      announce('activities');
    });
    await waitFor(() =>
      expect(engine.getBestEffortsData.mock.calls.length).toBeGreaterThan(readsBefore)
    );
    await waitFor(() => expect(appClient.isFetching()).toBe(0));
    firstVisit.unmount();

    const secondVisit = await renderHook(() => useVisitAndRead(), { wrapper: appWrapper });
    await waitFor(() => expect(secondVisit.result.current.data).toBeDefined());
    expect(fiveKOf(secondVisit.result.current.data)?.isNew).toBe(true);
    appClient.clear();
  });
});
