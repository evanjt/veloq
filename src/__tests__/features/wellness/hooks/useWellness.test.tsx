import React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useWellness,
  toWellnessData,
  useWellnessDays,
  useFormScale,
  formDisplayChanged,
  useWellnessForDate,
} from '@/features/wellness/hooks/useWellness';
import { appQueryOptions } from '@/shared/query/QueryProvider';
import { FfiSourceKind, RangeCoverage, type WellnessDay, type WellnessDays } from 'veloqrs';
import { queryKeys } from '@/shared/query/queryKeys';
import { useClosedScreenInvalidation } from '@/shared/query/useClosedScreenInvalidation';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { NO_STATED_FORM } from '@/__tests__/__shared__/noStatedForm';
import { useAuthStore } from '@/shared/app/AuthStore';
import { getEngine } from '@/shared/native/engine';

/** The fake-timer options of the `jest` global the test calls, so the type follows that Jest. */
type FakeTimersConfig = Extract<
  NonNullable<Parameters<typeof jest.useFakeTimers>[0]>,
  { legacyFakeTimers?: false }
>;

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (selector: (s: { isAuthenticated: boolean }) => unknown) =>
        selector({ isAuthenticated: true }),
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => ({ getWellnessDays: mockGetWellnessDays }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getWellnessDays: mockGetWellnessDays }),
    }),
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
  ])
);

jest.mock('@/shared/native/useEngineChannel', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useEngineChannel', [
    () => ({
      useEngineChannel: () => undefined,
    }),
    () => ({ useEngineChannel: () => undefined }),
    () => jest.requireActual('@/shared/native/useEngineChannel'),
  ])
);

const mockGetWellnessDays = jest.fn<WellnessDays, [string, string]>();

function day(date: string): WellnessDay {
  return { date, sportLoad: [] };
}

function stored(...days: WellnessDay[]): WellnessDays {
  return {
    days,
    coverage: days.length > 0 ? RangeCoverage.Loaded : RangeCoverage.Empty,
    form: days.map(() => undefined),
    formZone: days.map(() => undefined),
    formText: days.map(() => undefined),
    tsbText: days.map(() => undefined),
    fitnessText: days.map(() => undefined),
    fatigueText: days.map(() => undefined),
    formAsPercent: false,
    formZoneEdges: [-30, -10, 5, 25],
  };
}

const DATE_ONLY: Pick<FakeTimersConfig, 'doNotFake'> = {
  doNotFake: [
    'setTimeout',
    'clearTimeout',
    'setInterval',
    'clearInterval',
    'setImmediate',
    'clearImmediate',
    'nextTick',
    'queueMicrotask',
    'performance',
  ],
};

function wrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

let activeClient: QueryClient | undefined;

function newClient() {
  activeClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return activeClient;
}

type Listener = (payload?: { kind?: string; activityId?: string }) => void;

const listeners = new Map<string, Set<Listener>>();

const engine = {
  reads: 0,
  getWellnessDays: jest.fn(() => {
    engine.reads += 1;
    return {
      days: [{ date: '2026-03-01', ctl: 50, sportLoad: [] }],
      coverage: RangeCoverage.Loaded,
      ...NO_STATED_FORM,
    };
  }),
  subscribe: jest.fn((event: string, callback: Listener) => {
    const set = listeners.get(event) ?? new Set<Listener>();
    listeners.set(event, set);
    set.add(callback);
    return () => set.delete(callback);
  }),
};

function announce(event: string, payload?: { kind?: string }) {
  listeners.get(event)?.forEach((cb) => cb(payload));
}

let client: QueryClient;

function wrapperWellnessInvalidation({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

async function openWellness() {
  // The app mounts the wellness wake once, beside the sync, rather than per reader.
  await renderHook(() => useClosedScreenInvalidation(), { wrapper: wrapperWellnessInvalidation });
  const view = await renderHook(() => useWellness('1y'), { wrapper: wrapperWellnessInvalidation });
  await waitFor(() => expect(view.result.current.data).not.toBeUndefined());
  return view;
}

afterAll(settleVariants);

describe('useWellness', () => {
  beforeAll(() => {
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useEngineChannel', 0);
  });

  describe('useWellness', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/native/useEngineChannel', 0);
    });

    /**
     * Scenario: the wellness window slides with today's date while the cache is
     * persisted for 24 hours.
     *
     * Expected behaviour: a shifted window is a different query key, so the second
     * day fetches its own data instead of rendering yesterday's chart.
     */

    /** A stored day with nothing on it but its date, for the window tests. */

    // Fake only the clock, so react-query's own timers stay real.

    afterEach(() => {
      // The 24 h gcTime arms a real timer that would keep the node process alive.
      activeClient?.clear();
      jest.useRealTimers();
      mockGetWellnessDays.mockReset();
    });

    describe('queryKeys.wellness.byRange', () => {
      it('captures the window, so a shifted window is a different key', () => {
        const dayOne = queryKeys.wellness.byRange('7d', '2026-08-21', '2026-08-28');
        const dayTwo = queryKeys.wellness.byRange('7d', '2026-08-22', '2026-08-29');

        expect(dayOne).toEqual(['wellness', '7d', '2026-08-21', '2026-08-28']);
        expect(dayOne).not.toEqual(dayTwo);
      });
    });

    describe('useWellness', () => {
      it('keys the cache on the window it fetched', async () => {
        jest.useFakeTimers({ ...DATE_ONLY, now: new Date('2026-08-28T09:00:00') });
        mockGetWellnessDays.mockReturnValue(stored());
        const client = newClient();

        const { result } = await renderHook(() => useWellness('7d'), { wrapper: wrapper(client) });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));

        const key = queryKeys.wellness.byRange('7d', '2026-08-22', '2026-08-28');
        expect(client.getQueryData(key)).toEqual({
          days: [],
          coverage: RangeCoverage.Empty,
          formAsPercent: false,
          formZoneEdges: [-30, -10, 5, 25],
        });
        expect(result.current.data).toEqual([]);
      });

      it('refetches on the next day instead of serving the stale window', async () => {
        jest.useFakeTimers({ ...DATE_ONLY, now: new Date('2026-08-28T09:00:00') });
        mockGetWellnessDays.mockReturnValue(stored(day('2026-08-28')));
        const client = newClient();

        const first = await renderHook(() => useWellness('7d'), { wrapper: wrapper(client) });
        await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
        await first.unmount();

        jest.setSystemTime(new Date('2026-08-29T09:00:00'));
        mockGetWellnessDays.mockReturnValue(stored(day('2026-08-29')));

        const second = await renderHook(() => useWellness('7d'), { wrapper: wrapper(client) });
        // Yesterday's rows must not paint the chart while today's window loads.
        expect(second.result.current.data).toBeUndefined();
        await waitFor(() => expect(second.result.current.data?.[0].id).toBe('2026-08-29'));

        expect(mockGetWellnessDays).toHaveBeenCalledTimes(2);
        expect(mockGetWellnessDays).toHaveBeenLastCalledWith('2026-08-23', '2026-08-29');
      });
    });

    describe('toWellnessData', () => {
      it('renames the engine day onto what the screens read', () => {
        const mapped = toWellnessData({
          date: '2026-08-28',
          ctl: 42.5,
          atl: 38.1,
          restingHr: 51,
          sleepSecs: 27_000,
          sportLoad: [
            { sportGroup: 'Ride', load: 63 },
            { sportGroup: 'Run', load: 28 },
          ],
        });

        expect(mapped.id).toBe('2026-08-28');
        expect(mapped.ctl).toBe(42.5);
        expect(mapped.restingHR).toBe(51);
        expect(mapped.sleepSecs).toBe(27_000);
        expect(mapped.sportInfo?.map((s) => s.load)).toEqual([63, 28]);
      });

      it('carries steps, VO2max and body fat with their source, and Garmin figures apart from how-you-felt stress', () => {
        const mapped = toWellnessData({
          date: '2026-08-28',
          stress: 3,
          steps: 8200,
          stepsSource: FfiSourceKind.HealthConnect,
          vo2max: 51.5,
          vo2maxSource: FfiSourceKind.Garmin,
          bodyFat: 14.2,
          garmin: { stress: 31, bodyBattery: 77, respiration: 14.5, pulseOx: 96 },
          sportLoad: [],
        });

        expect(mapped.steps).toBe(8200);
        expect(mapped.stepsSource).toBe(FfiSourceKind.HealthConnect);
        expect(mapped.vo2max).toBe(51.5);
        expect(mapped.vo2maxSource).toBe(FfiSourceKind.Garmin);
        expect(mapped.bodyFat).toBe(14.2);
        expect(mapped.stress).toBe(3);
        expect(mapped.garmin).toEqual({
          stress: 31,
          bodyBattery: 77,
          respiration: 14.5,
          pulseOx: 96,
        });
      });

      // `ctlLoad` is the day's own load rather than a second spelling of the
      // fitness curve, so it stays in the body and never reaches a screen that
      // would print it as fitness.
      it('carries no daily-load field for a screen to mistake for fitness', () => {
        const mapped = toWellnessData({ date: '2026-08-28', sportLoad: [] });

        expect(mapped.ctl).toBeUndefined();
        expect('ctlLoad' in mapped).toBe(false);
        expect('atlLoad' in mapped).toBe(false);
      });
    });
  });

  describe('wellnessDaysWindow', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/native/useEngineChannel', 1);
    });

    /**
     * Scenario: the calendar page names the wellness of whichever day is selected,
     * and a drag selects a day per cell crossed.
     *
     * Expected behaviour: the window is read from the engine once, however many
     * days are selected from it, and a day absent from the answer has no entry.
     */

    describe('useWellnessDays', () => {
      it('reads the window once and keys the days by date', async () => {
        mockGetWellnessDays.mockReturnValue({
          days: [
            { date: '2026-06-01', ctl: 40, sportLoad: [] },
            { date: '2026-06-02', ctl: 41, hrv: 60, sportLoad: [] },
          ],
          coverage: RangeCoverage.Loaded,
          form: [],
          formZone: [],
          formText: [],
          tsbText: [],
          fitnessText: [],
          fatigueText: [],
          formAsPercent: false,
          formZoneEdges: [],
        });
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const wrapper = ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        );

        const view = await renderHook(() => useWellnessDays('2026-05-01', '2026-06-10'), {
          wrapper,
        });
        expect(view.result.current).toBeNull();
        await waitFor(() => expect(view.result.current?.size).toBe(2));
        await view.rerender({});

        expect(view.result.current?.get('2026-06-02')?.hrv).toBe(60);
        expect(view.result.current?.get('2026-06-03')).toBeUndefined();
        expect(mockGetWellnessDays).toHaveBeenCalledTimes(1);
        expect(mockGetWellnessDays).toHaveBeenCalledWith('2026-05-01', '2026-06-10');
      });
    });
  });
});

describe('wellnessInvalidation', () => {
  beforeAll(() => {
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/shared/native/useEngineChannel', 2);
  });

  /**
   * Scenario: nothing announced wellness, so `useWellness` was woken by the
   * `activities` channel. That channel fires per synced page, measured five times
   * in the first 4.5 s of a launch, and wellness is written once, so each of the
   * three consumers re-read and re-parsed its whole window four times for
   * nothing. A `1y` range is 365 bodies.
   *
   * Expected behaviour: wellness is woken by the wellness announcement and by
   * nothing else. An `activities` event leaves it alone, and a `bodyStored` for
   * some other kind does too.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    engine.reads = 0;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    useAuthStore.setState({ isAuthenticated: true });
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engine as unknown as ReturnType<typeof getEngine>
    );
  });

  describe('what wakes a wellness read', () => {
    it('re-reads when wellness itself lands', async () => {
      await openWellness();
      const readsAtOpen = engine.reads;

      await act(async () => {
        announce('bodyStored', { kind: 'wellness' });
      });

      await waitFor(() => expect(engine.reads).toBeGreaterThan(readsAtOpen));
    });
  });

  describe('a day held while its activity is closed', () => {
    /**
     * Scenario: an activity is opened before its day's wellness has synced, so its
     * form reads an empty day. The activity is closed and the wellness lands.
     *
     * Expected behaviour: the next open reads the day. The wellness announcement
     * marks the read out of date, and the app's query defaults refetch a marked
     * read on mount, so the form does not stay empty for the cache's lifetime.
     */
    it('reads the day wellness landed for while the activity was closed', async () => {
      const appClient = new QueryClient({
        defaultOptions: { queries: { ...appQueryOptions, retry: false } },
      });
      const appWrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client: appClient }, children);

      await renderHook(() => useClosedScreenInvalidation(), { wrapper: appWrapper });
      engine.getWellnessDays.mockImplementationOnce(() => {
        engine.reads += 1;
        return { days: [], coverage: RangeCoverage.Empty, ...NO_STATED_FORM };
      });

      const firstOpen = await renderHook(() => useWellnessForDate('2026-03-01'), {
        wrapper: appWrapper,
      });
      await waitFor(() => expect(firstOpen.result.current.isSuccess).toBe(true));
      expect(firstOpen.result.current.data).toBeNull();
      firstOpen.unmount();

      await act(async () => {
        announce('bodyStored', { kind: 'wellness' });
      });

      const nextOpen = await renderHook(() => useWellnessForDate('2026-03-01'), {
        wrapper: appWrapper,
      });
      await waitFor(() => expect(nextOpen.result.current.data?.ctl).toBe(50));
      appClient.clear();
    });
  });
  describe('the form scale', () => {
    /**
     * Scenario: the form unit is the engine's, read with the wellness window,
     * and no preference store is mounted.
     *
     * Expected behaviour: the scale reports the unit the engine stated, and
     * reads again when the athlete's form display choice is written.
     */
    it('reports the unit the engine stated and follows a change of the choice', async () => {
      let asPercent = true;
      engine.getWellnessDays.mockImplementation(() => {
        engine.reads += 1;
        return {
          days: [],
          coverage: RangeCoverage.Empty,
          ...NO_STATED_FORM,
          formAsPercent: asPercent,
          formZoneEdges: [-30, -10, 5, 25] as never[],
        };
      });

      const { result } = await renderHook(() => useFormScale(), { wrapper: wrapper(client) });
      expect(result.current).toEqual({ edges: [-30, -10, 5, 25], asPercent: true });

      asPercent = false;
      await act(async () => {
        formDisplayChanged();
      });
      expect(result.current.asPercent).toBe(false);
    });
  });
});
