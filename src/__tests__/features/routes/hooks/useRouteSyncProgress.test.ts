import type { SyncProgress } from '@/features/routes/hooks/useRouteSyncProgress';
import { fetchApiGps, fetchDemoGps } from '@/features/routes/lib/gpsFetch';
import { takeFetchAndStoreResult } from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      i18n: { t: (key: string, vars?: Record<string, unknown>) => `${key}:${vars?.count ?? ''}` },
    }),
    () => jest.requireActual('@/i18n'),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        detection: {
          pollSectionDetection: () => 'running',
          getSectionDetectionProgress: () => ({
            phase: 'analysing',
            completed: 1,
            total: 2,
            percent: 50,
          }),
        },
        activities: { setTimeStreams: jest.fn(), addActivities: jest.fn() },
        engine: {
          ...require('@/__tests__/__shared__/veloqrsStub').fetchCalls,
          ready: true,
          triggerRefresh: jest.fn(),
          getStats: () => ({ sectionsDirty: true }),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: {
          setTimeStreams: jest.fn(),
          addActivities: (...args: unknown[]) => mockAddActivities(...(args as [])),
        },
        engine: {
          startGpsPass: jest.fn((_oldest: string, _newest: string, head: string[]) => ({
            outcome: 1,
            run: 1,
            total: head.length,
          })),
          takeFetchAndStoreResult: () => mockTake(),
          cancelFetchAndStore: jest.fn(),
          getFetchRunProgress: jest.fn(() => null),
          triggerRefresh: jest.fn(),
          getStats: () => ({ sectionsDirty: false }),
        },
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getNativeModule: () => ({ engine: jest.requireMock('veloqrs').engine }),
      isEngineReady: () => true,
      getEngine: () => jest.requireMock('veloqrs').engine,
    }),
    () => ({
      getNativeModule: () => ({
        engine: {
          getSectionDetectionProgress: () => ({ percent: 0 }),
        },
      }),
      isEngineReady: () => true,
      getEngine: () => null,
    }),
    () => ({
      getNativeModule: () => ({ engine: { pollSectionDetection: () => 'idle' } }),
      isEngineReady: () => true,
      getEngine: () => null,
    }),
  ])
);

jest.mock('@/features/routes/lib/detectionRun', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/detectionRun', [
    () => ({
      ...jest.requireActual('@/features/routes/lib/detectionRun'),
      followDetection: jest.fn(() => ({
        settled: Promise.resolve(mockOutcome.value),
        cancel: jest.fn(),
      })),
    }),
    () => ({
      DETECTION_FOREGROUND_MS: 1000,
      followDetection: jest.fn(() => {
        mockAbortIf('detection');
        return {
          settled: Promise.resolve(mockController.signal.aborted ? 'abandoned' : 'complete'),
        };
      }),
    }),
    () => jest.requireActual('@/features/routes/lib/detectionRun'),
  ])
);

jest.mock('@/features/routes/lib/gpsDownloadPoll', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/lib/gpsDownloadPoll',
    [
      () => ({
        abandonDownload: jest.fn(),
        pollDownloadProgress: jest.fn(async () => 'settled'),
        runProgressReader: jest.fn(() => () => undefined),
      }),
      () => ({
        abandonDownload: jest.fn(),
        pollDownloadProgress: jest.fn(async () => {
          mockAbortIf('download');
          return 'settled';
        }),
        runProgressReader: jest.fn(() => () => undefined),
      }),
    ]
  )
);

jest.mock('@/features/routes/lib/tilePass', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/tilePass', [
    () => ({
      waitForTilePass: jest.fn(async () => undefined),
      awaitTilePass: jest.fn(async () => undefined),
    }),
    () => ({
      ...jest.requireActual('@/features/routes/lib/tilePass'),
      awaitTilePass: jest.fn(async (onStarted?: (processed: number, total: number) => void) => {
        onStarted?.(1, 10);
      }),
    }),
    () => jest.requireActual('@/features/routes/lib/tilePass'),
  ])
);

jest.mock('@/features/routes/lib/timeStreamBackfill', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/lib/timeStreamBackfill',
    [
      () => jest.requireActual('@/features/routes/lib/timeStreamBackfill'),
      () => ({
        backfillTimeStreams: jest.fn(async () => ({ total: 0, remaining: 0 })),
        timeStreamsProgress: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        isRouteMatchingEnabled: () => true,
      }),
    ],
    1
  )
);

jest.mock('@/shared/demo/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/demo/activity',
    [
      () => jest.requireActual('@/shared/demo/activity'),
      () => ({
        getActivityMap: () => ({
          latlngs: [
            [46.5, 6.6],
            [46.51, 6.61],
            [46.52, 6.62],
            [46.53, 6.63],
          ],
        }),
        getActivityStreams: () => null,
      }),
    ],
    1
  )
);

const mockOutcome = { value: 'timeout' as 'complete' | 'timeout' | 'error' };

const activity = (id: string) => ({ activityId: id, sportType: 'Ride' });

async function sync() {
  const written: SyncProgress[] = [];
  const answer = await fetchApiGps([activity('a1'), activity('a2')], {
    isMountedRef: { current: true },
    abortSignal: new AbortController().signal,
    updateProgress: (next) => {
      written.push(typeof next === 'function' ? next(written[written.length - 1]) : next);
    },
  });

  return { written, answer, last: written[written.length - 1] };
}

type AbortPoint = 'download' | 'detection' | 'store' | 'never';

let mockAbortAt: AbortPoint = 'never';

let mockController = new AbortController();

let mockDownloadResult: unknown = null;

const mockAbortIf = (point: AbortPoint) => {
  if (mockAbortAt === point) mockController.abort();
};

const mockTake = jest.fn(() => mockDownloadResult);

const mockAddActivities = jest.fn(async () => mockAbortIf('store'));

const stored = {
  syncedIds: ['a1', 'a2'],
  failedIds: [],
  successCount: 2,
  total: 2,
};

async function run(mode: 'api' | 'demo', point: AbortPoint) {
  mockAbortAt = point;
  mockController = new AbortController();
  const afterAbort: SyncProgress['status'][] = [];
  const all: SyncProgress['status'][] = [];
  const fetch = mode === 'api' ? fetchApiGps : fetchDemoGps;

  const outcome = await fetch([activity('a1'), activity('a2')], {
    isMountedRef: { current: true },
    abortSignal: mockController.signal,
    updateProgress: (next) => {
      const status = (next as SyncProgress).status;
      all.push(status);
      if (mockController.signal.aborted) afterAbort.push(status);
    },
  });

  return { afterAbort, all, outcome };
}

async function runToExhaustion() {
  const written: SyncProgress[] = [];
  const outcome = await fetchApiGps([activity('a1'), activity('a2')], {
    isMountedRef: { current: true },
    abortSignal: new AbortController().signal,
    updateProgress: (next) => {
      written.push(typeof next === 'function' ? next(written[written.length - 1]) : next);
    },
  });

  return { written, outcome };
}

afterAll(settleVariants);

describe('useRouteSyncProgress', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/lib/detectionRun', 0);
    useVariant('@/features/routes/lib/gpsDownloadPoll', 0);
    useVariant('@/features/routes/lib/tilePass', 0);
    useVariant('@/features/routes/lib/timeStreamBackfill', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/shared/demo/activity', 1);
  });

  describe('detectionTimeoutBanner', () => {
    beforeAll(() => {
      useVariant('@/i18n', 0);
      useVariant('veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/routes/lib/detectionRun', 0);
      useVariant('@/features/routes/lib/gpsDownloadPoll', 0);
      useVariant('@/features/routes/lib/tilePass', 0);
      useVariant('@/features/routes/lib/timeStreamBackfill', 0);
      useVariant('@/features/routes/stores/RouteSettingsStore', 0);
      useVariant('@/shared/demo/activity', 0);
    });

    /**
     * Scenario: a first sync on a large library whose detection takes longer than
     * the follow's 420 s budget. `followDetection` settles `'timeout'`, which fell
     * through the same path as `'complete'`: the banner said the activities were
     * synced, and the sections changed under the athlete a minute later with
     * nothing on screen to say they would.
     *
     * Expected behaviour: a timeout says the analysis is still running. The Rust
     * run is not cancelled by the follow ending, so the sync is settled and the
     * detection is not.
     */

    // The banner is asserted by the key it renders: which string the sync ends on
    // is the behaviour, and the translations are covered by the i18n suite.

    // Read through the mocked module, because a const in this file is not yet
    // initialised when the factory above runs.

    beforeEach(() => {
      jest.clearAllMocks();
      (takeFetchAndStoreResult as jest.Mock).mockReturnValue({
        syncedIds: ['a1', 'a2'],
        failedIds: [],
        successCount: 2,
        total: 2,
        totalPoints: 0,
      });
    });

    afterEach(() => {
      (takeFetchAndStoreResult as jest.Mock).mockReset();
    });

    describe('a detection the follow gave up on', () => {
      beforeEach(() => {
        mockOutcome.value = 'timeout';
      });

      it('does not say the sync is done, it says the analysis is still running', async () => {
        const { last, answer } = await sync();

        expect(last.message).toBe('cache.syncedStillAnalysing:2');
        expect(answer.message).toBe(last.message);
      });

      it('still settles the sync, because the activities did land', async () => {
        const { last, answer } = await sync();

        expect(last.status).toBe('complete');
        expect(last.analysingInBackground).toBe(true);
        expect(answer.syncedIds).toEqual(['a1', 'a2']);
      });
    });

    describe('a detection that finished inside the budget', () => {
      beforeEach(() => {
        mockOutcome.value = 'complete';
      });

      vaultIt('says what it always said', async () => {
        const { last } = await sync();

        expect(last.message).toBe('cache.syncedActivities:2');
        expect(last.analysingInBackground).toBeFalsy();
      });
    });
  });

  describe('gpsFetchAbortedRun', () => {
    beforeAll(() => {
      useVariant('@/i18n', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/routes/lib/detectionRun', 1);
      useVariant('@/features/routes/lib/gpsDownloadPoll', 1);
      useVariant('@/features/routes/lib/tilePass', 1);
      useVariant('@/features/routes/lib/timeStreamBackfill', 1);
      useVariant('@/features/routes/stores/RouteSettingsStore', 1);
      useVariant('@/shared/demo/activity', 1);
    });

    /**
     * Scenario: a sync reset aborts a GPS fetch while it is still running, and a
     * newer sync starts in its place. The fetcher outlives the abort: the hook
     * that runs it stays mounted, so the mount check alone still passes.
     *
     * Expected behaviour: once its signal is aborted the run writes no progress
     * at all. A stale `complete` fires the completion side effects while the new
     * run is still downloading, and a stale `error`, `idle` or `computing`
     * replaces the new run's `fetching`.
     */

    // A pass that is running reports itself, so the tile wait has a write to make.

    beforeEach(() => {
      mockDownloadResult = null;
    });

    describe('an API GPS fetch aborted by a newer sync', () => {
      it('writes nothing when the download it was waiting on returns no result', async () => {
        mockDownloadResult = null;

        const { afterAbort, outcome } = await run('api', 'download');

        expect(afterAbort).toEqual([]);
        expect(outcome.syncedIds).toEqual([]);
      });

      it('writes nothing when the download it was waiting on stored a batch', async () => {
        mockDownloadResult = stored;

        const { afterAbort, outcome } = await run('api', 'download');

        expect(afterAbort).toEqual([]);
        expect(outcome.syncedIds).toEqual([]);
      });

      it('writes no tile wait and no completion once the abort lands during detection', async () => {
        mockDownloadResult = stored;

        const { afterAbort, all } = await run('api', 'detection');

        expect(all).toContain('computing');
        expect(afterAbort).toEqual([]);
      });

      it('still ends on complete when nothing aborts it', async () => {
        mockDownloadResult = stored;

        const { afterAbort, all } = await run('api', 'never');

        expect(afterAbort).toEqual([]);
        expect(all[all.length - 1]).toBe('complete');
      });
    });

    describe('a demo GPS fetch aborted by a newer sync', () => {
      it('writes no tile wait and no completion once the abort lands during detection', async () => {
        const { afterAbort, all } = await run('demo', 'detection');

        expect(all).toContain('fetching');
        expect(afterAbort).toEqual([]);
      });

      it('writes nothing once the abort lands while the tracks are being stored', async () => {
        const { afterAbort } = await run('demo', 'store');

        expect(afterAbort).toEqual([]);
      });

      it('still ends on complete when nothing aborts it', async () => {
        const { afterAbort, all } = await run('demo', 'never');

        expect(afterAbort).toEqual([]);
        expect(all[all.length - 1]).toBe('complete');
      });
    });
  });
});

describe('gpsFetchDeadWorker', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/routes/lib/detectionRun', 2);
    useVariant('@/features/routes/lib/gpsDownloadPoll', 0);
    useVariant('@/features/routes/lib/tilePass', 2);
    useVariant('@/features/routes/lib/timeStreamBackfill', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/shared/demo/activity', 0);
  });

  /**
   * Scenario: the GPS download's store thread dies mid-run. The poll sees the
   * download go inactive, the engine holds no result, and `fetchApiGps` returns
   * having stored nothing.
   *
   * Expected behaviour: the last status the run wrote is terminal. Leaving
   * `fetching` standing keeps the map banner, the settings range panel and the
   * routes list spinner up until the next sync replaces it.
   */

  describe('a GPS download whose worker dies', () => {
    it('does not leave a running status standing', async () => {
      const { written } = await runToExhaustion();

      expect(written.length).toBeGreaterThan(0);
      expect(written[written.length - 1].status).not.toBe('fetching');
    });

    it('ends on an error, because nothing was stored and nobody cancelled', async () => {
      const { written } = await runToExhaustion();

      expect(written[written.length - 1].status).toBe('error');
    });

    it('says why, so the ending is readable in the log', async () => {
      const { outcome } = await runToExhaustion();

      expect(outcome.syncedIds).toEqual([]);
      expect(outcome.message).not.toBe('');
    });
  });
});
