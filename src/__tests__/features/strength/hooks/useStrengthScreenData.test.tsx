import { renderHook, waitFor, act } from '@testing-library/react-native';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useStrengthScreenData,
  useStrengthTabState,
  getTimestampRange,
} from '@/features/strength/hooks/useStrengthScreenData';
import { useClosedScreenInvalidation } from '@/shared/query/useClosedScreenInvalidation';
import { selectProgression } from '@/features/strength/lib/analysis';
import { SyncState } from 'veloqrs';
import { demoStrengthActivityIds } from '@/features/strength/lib/demoStrength';
import { buildInsightsParams } from '@/features/insights/lib/insightsParams';
import { trailingWeekRanges } from '@/shared/time/trailingWeeks';
import { atUtcOffset } from '@/__tests__/__shared__/fixedOffsetDate';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => {
      const stub = require('@/__tests__/__shared__/veloqrsStub');
      const over = stub.namespacesOver(() => require('@/shared/native/engine').getEngine());
      return stub.withOverrides({
        ...over,
        strength: {
          ...over.strength,
          hasStrengthData: () =>
            mockStrengthAnswer.hasSets ?? (over.strength.hasStrengthData as () => boolean)(),
          getUnprocessedStrengthIds: () =>
            mockStrengthAnswer.unfetched ??
            (over.strength.getUnprocessedStrengthIds as () => string[])(),
        },
      });
    },
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/useEngineReady', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useEngineReady', [
    () => ({
      useEngineReady: () => true,
    }),
    () => ({ useEngineReady: () => true }),
    () => jest.requireActual('@/shared/native/useEngineReady'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      getEngine: () => mockEngine,
      isEngineReady: () => true,
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/AuthStore',
    [
      () => jest.requireActual('@/shared/app/AuthStore'),
      () => ({
        useAuthStore: { getState: () => ({ isDemoMode: mockIsDemoMode }) },
      }),
    ],
    1
  )
);

const mockEngine: Record<string, unknown> = {};

const emptySummary = {
  muscleVolumes: [],
  activityCount: 0,
  totalSets: 0,
  maxWeightedSets: 0,
  balance: [],
};

const listeners = new Map<string, (payload?: unknown) => void>();

function screenData(activityCount: number) {
  return {
    summary: {
      muscleVolumes: [],
      activityCount,
      totalSets: activityCount * 4,
      maxWeightedSets: 0,
      shadeCeilings: [0, 0, 0, 0, 0],
      balance: [],
    },
    weekly: [],
    progressions: [],
    exercises: [],
    owedCount: 0,
  };
}

const MUSCLES = ['chest', 'biceps', 'quadriceps', 'abs', 'upper-back'];

function summaryForRange(weightedSets: number) {
  return {
    muscleVolumes: MUSCLES.map((slug, index) => ({
      slug,
      primarySets: weightedSets + index,
      secondarySets: 0,
      weightedSets: weightedSets + index,
      totalReps: 10,
      volumeKg: 100,
      exerciseNames: [slug],
      shade: 1,
    })),
    activityCount: 3,
    totalSets: 12,
    maxWeightedSets: weightedSets + MUSCLES.length - 1,
    shadeCeilings: [0, 0, 0, 0, 0],
    balance: [],
  };
}

function rankingFor(slug: string, summaries: ReturnType<typeof summaryForRange>[]) {
  const weeks = summaries.map(
    (summary) => summary.muscleVolumes.find((m) => m.slug === slug)?.weightedSets ?? 0
  );
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
  const baselineAverage = average(weeks.slice(0, 2));
  const recentAverage = average(weeks.slice(-2));
  return {
    muscleSlug: slug,
    weeklyWeightedSets: weeks,
    recentAverage,
    baselineAverage,
    peakWeightedSets: Math.max(0, ...weeks),
    changePct:
      baselineAverage > 0 ? ((recentAverage - baselineAverage) / baselineAverage) * 100 : undefined,
    trend: recentAverage > baselineAverage ? 'up' : 'flat',
  };
}

function engineWithScreenRead() {
  for (const key of Object.keys(mockEngine)) delete mockEngine[key];
  Object.assign(mockEngine, {
    subscribe: () => () => {},
    getStrengthScreenData: (
      _startTs: number,
      _endTs: number,
      ranges: { startTs: number; endTs: number }[]
    ) => {
      const weekly = ranges.map((_range, idx) => summaryForRange(idx + 1));
      return {
        summary: summaryForRange(10),
        weekly,
        progressions: MUSCLES.map((slug) => rankingFor(slug, weekly)),
        exercises: MUSCLES.map((slug) => ({
          muscleSlug: slug,
          exercises: [
            {
              exerciseName: slug,
              exerciseCategory: 7,
              totalSets: 6,
              volumeKg: 120,
              activityCount: 2,
              isPrimary: true,
            },
          ],
        })),
      };
    },
  });
}

function wrapperWith(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client }, children);
  };
}

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForData(read: () => unknown) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (read()) return;
    await flush();
  }
  throw new Error('screen data never resolved');
}

let mockIsDemoMode = true;

let trace: string[] = [];

let seeded = new Set<string>();

let listener: (() => void) | null = null;

let channels: string[] = [];

function engine(): void {
  for (const key of Object.keys(mockEngine)) delete mockEngine[key];
  trace = [];
  seeded = new Set();
  listener = null;
  channels = [];
  Object.assign(mockEngine, {
    subscribe: (channel: string, cb: () => void) => {
      channels.push(channel);
      if (channel === 'fitParsed') listener = cb;
      return () => {
        if (channel === 'fitParsed') listener = null;
      };
    },
    getExerciseSets: (id: string) => ({ sets: seeded.has(id) ? [{}] : [] }),
    fetchAndParseExerciseSets: (id: string) => {
      trace.push('write');
      seeded.add(id);
    },
    hasStrengthData: () => {
      trace.push('read');
      return seeded.size > 0;
    },
    getUnprocessedStrengthIds: () => [],
    getSyncStatus: () => ({ state: SyncState.Idle }),
  });
}

const writes = () => trace.filter((c) => c === 'write').length;

const mockStrengthAnswer: { hasSets?: boolean; unfetched?: string[] } = {};

function engineWith(hasSets: boolean, unfetched: string[]) {
  for (const key of Object.keys(mockEngine)) delete mockEngine[key];
  Object.assign(mockEngine, {
    subscribe: () => () => {},
    getSyncStatus: () => ({ state: SyncState.Idle }),
    hasStrengthData: () => hasSets,
    getUnprocessedStrengthIds: () => unfetched,
  });
}

const withTz = <T,>(offset: number, run: () => T): T => atUtcOffset(offset, run);

const iso = (ts: number) => new Date(ts * 1000).toISOString();

afterAll(settleVariants);

describe('useStrengthScreenData', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/AuthStore', 0);
  });

  /**
   * Scenario: the strength tab is read on one day, left, and opened again after
   * midnight within the cache's lifetime.
   *
   * Expected behaviour: the second open reads the engine again over the new
   * window, rather than serving the previous day's period from the cache.
   */

  describe('useStrengthScreenData across midnight', () => {
    afterEach(() => jest.useRealTimers());

    it('reads the engine again when the day has changed', async () => {
      jest.useFakeTimers({
        doNotFake: [
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'setImmediate',
          'queueMicrotask',
          'nextTick',
        ],
      });
      const windows: number[] = [];
      Object.assign(mockEngine, {
        subscribe: () => () => undefined,
        getStrengthScreenData: (startTs: number) => {
          windows.push(startTs);
          return {
            summary: emptySummary,
            weekly: [],
            progressions: [],
            exercises: [],
            owedCount: 0,
          };
        },
      });

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );

      jest.setSystemTime(new Date(2026, 10, 3, 12, 0, 0));
      const first = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
      await waitFor(() => expect(first.result.current.data).toBeTruthy());
      first.unmount();

      jest.setSystemTime(new Date(2026, 10, 4, 12, 0, 0));
      const second = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
      await waitFor(() => expect(second.result.current.data).toBeTruthy());

      expect(windows).toHaveLength(2);
      expect(windows[1]).toBeGreaterThan(windows[0]);
    });
  });

  /**
   * Scenario: the strength screen is read while its FIT files are still
   * downloading, so the first read is empty. The files then land and the engine
   * announces `fitParsed`.
   *
   * Expected behaviour: the screen read is fetched again and returns the parsed
   * sets, rather than keeping the empty summary.
   */

  describe('useStrengthScreenData on fitParsed', () => {
    it('re-reads the screen once a parse lands after an empty first read', async () => {
      let reads = 0;
      Object.assign(mockEngine, {
        subscribe: (event: string, callback: (payload?: unknown) => void) => {
          listeners.set(event, callback);
          return () => listeners.delete(event);
        },
        getStrengthScreenData: () => {
          reads += 1;
          return screenData(reads === 1 ? 0 : 3);
        },
      });

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
      const { result } = await renderHook(
        () => {
          useClosedScreenInvalidation();
          return useStrengthScreenData('1m');
        },
        { wrapper }
      );

      await waitFor(() => expect(result.current.data?.summary.activityCount).toBe(0));
      expect(listeners.has('fitParsed')).toBe(true);

      await act(() => listeners.get('fitParsed')?.());

      await waitFor(() => expect(result.current.data?.summary.activityCount).toBe(3));
      expect(reads).toBe(2);
    });
  });
});

describe('strengthProgressionReads', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/AuthStore', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('strengthProgressionReads', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/useEngineReady', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/AuthStore', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a finger drags across the body diagram, crossing one muscle after
     * another. Each new muscle wants that muscle's four-week progression and the
     * exercises behind it.
     *
     * Expected behaviour: the screen reads once and every muscle is a selection out
     * of that read, so a drag issues no engine call at all. None of what the tab
     * draws depends on which muscle is selected, so a read keyed on the muscle paid
     * a range pass a frame for numbers already in hand.
     */

    /** What the engine hands back, ranked over the same weeks the stub returns. */

    describe('useStrengthScreenData', () => {
      let client: QueryClient;

      beforeEach(() => {
        engineWithScreenRead();
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      });

      it('gives each muscle its own series out of the one read', async () => {
        const wrapper = wrapperWith(client);
        const { result } = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
        await waitForData(() => result.current.data);

        const chest = selectProgression(result.current.data, 'chest');
        const biceps = selectProgression(result.current.data, 'biceps');

        // biceps is one further along MUSCLES, so every week reads one set higher.
        const chestSets = chest?.points.map((point) => point.weightedSets) ?? [];
        expect(chestSets.length).toBeGreaterThan(0);
        expect(biceps?.points.map((point) => point.weightedSets)).toEqual(
          chestSets.map((sets) => sets + 1)
        );
      });

      it('carries the period summary the diagram is shaded from', async () => {
        const wrapper = wrapperWith(client);
        const { result } = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
        await waitForData(() => result.current.data);

        expect(result.current.data?.summary.muscleVolumes.map((v) => v.slug)).toEqual(MUSCLES);
      });

      it('carries each exercise name id through to the list', async () => {
        // An exercise the watch named has an id; a set recorded with no name has none.
        // The two share a category, which is what the list keys and routes on.
        const read = mockEngine.getStrengthScreenData as (
          ...args: unknown[]
        ) => Record<string, unknown>;
        mockEngine.getStrengthScreenData = (...args: unknown[]) => ({
          ...read(...args),
          exercises: [
            {
              muscleSlug: 'quadriceps',
              exercises: [
                {
                  exerciseName: 'Barbell Back Squat',
                  exerciseCategory: 28,
                  exerciseNameId: 6,
                  totalSets: 6,
                  totalReps: 48,
                  volumeKg: 1200,
                  activityCount: 2,
                  isPrimary: true,
                },
                {
                  exerciseName: 'Leg Press',
                  exerciseCategory: 28,
                  totalSets: 4,
                  totalReps: 40,
                  volumeKg: 0,
                  activityCount: 1,
                  isPrimary: false,
                },
              ],
            },
          ],
        });
        const wrapper = wrapperWith(client);
        const { result } = await renderHook(() => useStrengthScreenData('1m'), { wrapper });
        await waitForData(() => result.current.data);

        const quadriceps = result.current.data?.exercises.find(
          (muscle) => muscle.muscleSlug === 'quadriceps'
        );
        expect(quadriceps?.exercises.map((exercise) => exercise.exerciseNameId)).toEqual([
          6,
          undefined,
        ]);
      });
    });

    describe('useStrengthScreenData failure', () => {
      it('hands a thrown screen read back as an error, not as no data', async () => {
        const lockFailed = { tag: 'Database', inner: { msg: 'poisoned' } };
        mockEngine.getStrengthScreenData = jest.fn(() => {
          throw lockFailed;
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { result } = await renderHook(() => useStrengthScreenData('1m'), {
          wrapper: wrapperWith(client),
        });

        await waitFor(() => expect(result.current.isError).toBe(true));

        expect(result.current.error).toBe(lockFailed);
        expect(result.current.data).toBeUndefined();
      });
    });
  });

  describe('strengthDemoSeedOffRender', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/useEngineReady', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/AuthStore', 1);
    });

    /**
     * Scenario: demo mode opens the strength tab for the first time, and the
     * fixtures have to be in the engine before the tab can decide whether to
     * appear.
     *
     * Expected behaviour: the seed is a write, and writes do not happen while
     * React is committing. The memo reads; an effect seeds and then wakes the memo.
     * The tab still appears, and a session that is not demo writes nothing.
     *
     * The assertion is on order rather than on presence. `renderHook` flushes
     * effects before it returns, so by the time a case can look, an effect-driven
     * seed has already run: what separates the two designs is whether the first
     * read happens before the first write.
     */

    /** Every engine call in the order it was made. */

    /**
     * The cases share one module, because `jest.isolateModules` would give each
     * case its own React and leave the hook with a null dispatcher. Each case
     * starts from an empty engine through `beforeEach`, so no case depends on what
     * an earlier one seeded. The demo lifecycle runs as one ordered case, so its
     * wipe step follows the seed it has just made.
     */

    describe('the demo strength seed', () => {
      beforeEach(() => engine());

      it('writes nothing at all when the session is not a demo one', async () => {
        mockIsDemoMode = false;
        const { rerender } = await renderHook(() => useStrengthTabState());
        await act(() => {
          listener?.();
        });
        await rerender({});
        expect(writes()).toBe(0);
      });

      it('reads before it writes, lands the seed, shows the tab, and reseeds after a wipe', async () => {
        mockIsDemoMode = true;
        const { result, rerender } = await renderHook(() => useStrengthTabState());

        // The whole defect: the memo asked the engine before anything wrote. With
        // the seed inside the memo the first call in the trace is the write.
        expect(trace.indexOf('read')).toBe(0);
        expect(trace.indexOf('write')).toBeGreaterThan(0);

        // The seed's own announcement brings the real answer, so the tab appears.
        expect(channels).toContain('fitParsed');
        await act(() => {
          listener?.();
        });
        await rerender({});
        expect(result.current).toBe('ready');

        // A mount after the seed finds the sets in the engine and writes nothing.
        const before = writes();
        await renderHook(() => useStrengthTabState());
        expect(writes()).toBe(before);

        // A library wipe clears the demo sets, as a sign-in to a real account does.
        // The next demo mount in the same process reseeds them.
        seeded.clear();
        const wiped = writes();
        await renderHook(() => useStrengthTabState());
        expect(writes()).toBe(wiped + demoStrengthActivityIds().length);
      });
    });
  });

  describe('useStrengthTabState', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/useEngineReady', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/AuthStore', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: an athlete who trains with weights has not been online since
     * install, so no FIT has been fetched and no set is cached.
     *
     * Expected behaviour: the engine's own unprocessed queue is enough to show the
     * tab, so there is a surface from which the fetch can be retried.
     */

    // The strength namespace answers through the engine handle unless a test sets
    // its own answer here, so the handle and the namespace can be told apart.

    describe('useStrengthTabState', () => {
      it('awaits the download when nothing is cached but the queue is not empty', async () => {
        engineWith(false, ['act-1', 'act-2']);
        expect(await (await renderHook(() => useStrengthTabState())).result.current).toBe(
          'awaiting'
        );
      });

      it('is hidden when the engine throws rather than propagating', async () => {
        engineWith(false, []);
        mockEngine.hasStrengthData = () => {
          throw new Error('engine is gone');
        };
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await (await renderHook(() => useStrengthTabState())).result.current).toBe('hidden');
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('[StrengthTab]'),
          expect.any(Error)
        );
        warn.mockRestore();
      });

      it('reads the sets and the queue through the strength namespace, not the handle', async () => {
        engineWith(false, []);
        delete mockEngine.hasStrengthData;
        delete mockEngine.getUnprocessedStrengthIds;
        mockStrengthAnswer.hasSets = true;
        mockStrengthAnswer.unfetched = [];
        try {
          expect(await (await renderHook(() => useStrengthTabState())).result.current).toBe(
            'ready'
          );
        } finally {
          delete mockStrengthAnswer.hasSets;
          delete mockStrengthAnswer.unfetched;
        }
      });

      it('awaits the download from the namespace queue when the handle has no queue method', async () => {
        engineWith(false, []);
        delete mockEngine.getUnprocessedStrengthIds;
        mockStrengthAnswer.hasSets = false;
        mockStrengthAnswer.unfetched = ['act-1'];
        try {
          expect(await (await renderHook(() => useStrengthTabState())).result.current).toBe(
            'awaiting'
          );
        } finally {
          delete mockStrengthAnswer.hasSets;
          delete mockStrengthAnswer.unfetched;
        }
      });
    });
  });

  describe('strengthWindowTimebase', () => {
    beforeAll(() => {
      useVariant('veloqrs', 2);
      useVariant('@/shared/native/useEngineReady', 2);
      useVariant('@/shared/native/engine', 2);
      useVariant('@/shared/app/AuthStore', 0);
    });

    /**
     * Scenario: strength period and trailing-week windows are built from the device
     * clock, then compared against `activity_metrics.date`, a wall clock stamped as
     * UTC (`exercise_sets_in_range` and its siblings). Expected behaviour: the bounds carry
     * the athlete's local calendar whatever the device offset, so an evening
     * session counts in the week it happened.
     */

    describe('strength window timebase', () => {
      it.each([10, -7, 0])('ends the period at local end-of-day at UTC offset %d', (tz) => {
        const { endTs } = withTz(tz, () => getTimestampRange('7d'));
        expect(iso(endTs)).toMatch(/T23:59:59\.000Z$/);
      });

      it.each([10, -7, 0])('starts the period at local midnight at UTC offset %d', (tz) => {
        const { startTs } = withTz(tz, () => getTimestampRange('7d'));
        expect(iso(startTs)).toMatch(/T00:00:00\.000Z$/);
      });

      it.each([10, -7])(
        'makes the 7d period the same days as the This wk bar at UTC offset %d',
        (tz) => {
          const [period, weeks] = withTz(tz, () => [
            getTimestampRange('7d'),
            trailingWeekRanges(4),
          ]);
          const thisWeek = weeks[weeks.length - 1];
          expect({ startTs: period.startTs, endTs: period.endTs }).toEqual({
            startTs: thisWeek.startTs,
            endTs: thisWeek.endTs,
          });
        }
      );

      it('asks the insights for the same four weeks the tab draws', () => {
        // The reference is built under the same offset, or near midnight the
        // runner's own zone sits a calendar day away from it.
        const [params, weeks, reference] = withTz(10, () => [
          buildInsightsParams(),
          trailingWeekRanges(4),
          trailingWeekRanges(4),
        ]);
        expect(params.strengthWeeks).toEqual(reference);
        expect(weeks.map(({ startTs, endTs }) => ({ startTs, endTs }))).toEqual(reference);
      });

      it.each([10, -7])(
        'gives each trailing week a whole local day at both ends at UTC offset %d',
        (tz) => {
          const ranges = withTz(tz, () => trailingWeekRanges(4));
          expect(ranges).toHaveLength(4);
          for (const range of ranges) {
            expect(iso(range.startTs)).toMatch(/T00:00:00\.000Z$/);
            expect(iso(range.endTs)).toMatch(/T23:59:59\.000Z$/);
            expect(range.endTs - range.startTs).toBe(6 * 86400 + 86399);
          }
        }
      );

      it('leaves no gap and no overlap between consecutive weeks', () => {
        const ranges = withTz(10, () => trailingWeekRanges(4));
        for (let i = 1; i < ranges.length; i += 1) {
          expect(ranges[i].startTs - ranges[i - 1].endTs).toBe(1);
        }
      });
    });
  });
});
