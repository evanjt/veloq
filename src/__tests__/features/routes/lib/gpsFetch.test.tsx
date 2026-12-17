import { fetchApiGps, fetchDemoGps } from '@/features/routes/lib/gpsFetch';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        heatmap: {
          ...require('@/__tests__/__shared__/veloqrsStub').heatmap,
          pollTileGeneration: jest.fn(() => 'idle'),
        },
        engine: {
          ...require('@/__tests__/__shared__/veloqrsStub').fetchCalls,
          triggerRefresh: jest.fn(),
          getStats: jest.fn(() => ({ sectionsDirty: false })),
          subscribe: jest.fn(() => () => {}),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        engine: { triggerRefresh: jest.fn() },
        activities: {
          setTimeStreams: jest.fn(),
          addActivities: (...args: unknown[]) => mockAddActivities(...(args as [])),
        },
      }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getNativeModule: () => ({ engine: { getSectionDetectionProgress: () => null } }),
      isEngineReady: () => true,
      getEngine: () => null,
    }),
    () => ({
      getNativeModule: () => ({
        engine: {
          getSectionDetectionProgress: () => null,
        },
      }),
      isEngineReady: () => true,
      getEngine: () => null,
    }),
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
      () => jest.requireActual('@/features/routes/lib/gpsDownloadPoll'),
    ]
  )
);

jest.mock('@/features/routes/lib/timeStreamBackfill', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/lib/timeStreamBackfill',
    [
      () => ({
        backfillTimeStreams: jest.fn(async () => ({ total: 0, remaining: 0 })),
      }),
      () => jest.requireActual('@/features/routes/lib/timeStreamBackfill'),
    ]
  )
);

jest.mock('@/shared/demo/activity', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/demo/activity', [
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
  ])
);

jest.mock('@/features/routes/lib/tilePass', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes/lib/tilePass', [
    () => jest.requireActual('@/features/routes/lib/tilePass'),
    () => ({
      awaitTilePass: jest.fn(async () => undefined),
    }),
  ])
);

const { engine, takeFetchAndStoreResult, FfiStartOutcome } = require('veloqrs');

const { startGpsPass } = engine;

const started = (run: number) => (_oldest: string, _newest: string, head: string[]) => ({
  outcome: FfiStartOutcome.Started,
  run,
  total: head.length,
});

const activity = (id: string) => ({ activityId: id, sportType: 'Ride' });

const resultFor = (ids: string[]) => ({
  successCount: ids.length,
  total: ids.length,
  failedIds: [],
  syncedIds: ids,
});

const deps = () => ({
  isMountedRef: { current: true },
  abortSignal: new AbortController().signal,
  updateProgress: jest.fn(),
});

const mockAddActivities = jest.fn(async () => undefined);

const veloqrsGpsFetchDemoMetrics = require('veloqrs');

afterAll(settleVariants);

describe('fetchApiGps', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/routes/lib/gpsDownloadPoll', 0);
    useVariant('@/features/routes/lib/timeStreamBackfill', 0);
    useVariant('@/shared/demo/activity', 0);
    useVariant('@/features/routes/lib/tilePass', 0);
  });

  /**
   * Scenario: a silent push arrives while the foreground GPS sync is
   * downloading. Both start a fetch, and both read the result out of one global
   * slot: whichever reads first takes the other's answer and acts on it, and the
   * one that started that download reads nothing and calls its own pass a
   * failure.
   *
   * Expected behaviour: a caller reads back only what its own start produced, so
   * two interleaved runs each report their own synced activities.
   */

  /** The pass the engine starts, filed under `run`. */

  describe('the foreground sync reading a download result', () => {
    beforeEach(() => {
      startGpsPass.mockReset();
      takeFetchAndStoreResult.mockReset();
      engine.triggerRefresh.mockClear();
    });

    it('reports the activities of the run it started, whichever run finishes first', async () => {
      startGpsPass.mockImplementationOnce(started(1)).mockImplementationOnce(started(2));
      const results = new Map<number, ReturnType<typeof resultFor>>([
        [1, resultFor(['a1'])],
        [2, resultFor(['b1', 'b2'])],
      ]);
      takeFetchAndStoreResult.mockImplementation((run?: number) =>
        run === undefined ? null : (results.get(run) ?? null)
      );
      const [first, second] = await Promise.all([
        fetchApiGps([activity('a1')], deps()),
        fetchApiGps([activity('b1'), activity('b2')], deps()),
      ]);

      expect(first.syncedIds).toEqual(['a1']);
      expect(second.syncedIds).toEqual(['b1', 'b2']);
      expect(takeFetchAndStoreResult).toHaveBeenCalledWith(1);
      expect(takeFetchAndStoreResult).toHaveBeenCalledWith(2);
    });

    it('does not take a result that belongs to another run as its own', async () => {
      startGpsPass.mockImplementation(started(1));
      takeFetchAndStoreResult.mockImplementation((run?: number) =>
        run === 99 ? resultFor(['foreign']) : null
      );
      const outcome = await fetchApiGps([activity('a1')], deps());

      expect(outcome.syncedIds).toEqual([]);
    });

    vaultIt('writes no metrics row from TypeScript and still refreshes the lists', async () => {
      startGpsPass.mockImplementation(started(1));
      takeFetchAndStoreResult.mockImplementation((run?: number) =>
        run === 1 ? resultFor(['a1']) : null
      );
      await fetchApiGps([activity('a1')], deps());

      expect(engine.triggerRefresh).toHaveBeenCalledWith('activities');
      expect(engine.triggerRefresh).toHaveBeenCalledWith('groups');
    });

    it.each([
      ['one is already running', 2],
      ['the network is gone', 8],
    ])(
      'ends idle and reads no result when the engine keeps the pass owed because %s',
      async (_why, outcome) => {
        startGpsPass.mockImplementation(() => ({ outcome, run: 0, total: 0 }));
        const progress = deps();
        const ended = await fetchApiGps([activity('a1')], progress);

        expect(ended.syncedIds).toEqual([]);
        expect(takeFetchAndStoreResult).not.toHaveBeenCalled();
        expect(progress.updateProgress).toHaveBeenLastCalledWith(
          expect.objectContaining({ status: 'idle' })
        );
      }
    );

    vaultIt(
      'hands the engine the range and the candidates in the order to fetch them',
      async () => {
        startGpsPass.mockImplementation(started(1));
        takeFetchAndStoreResult.mockImplementation(() => resultFor(['b1', 'a1']));
        await fetchApiGps([activity('b1'), activity('a1')], deps());

        const { oldest, newest } = useSyncDateRange.getState();
        expect(startGpsPass).toHaveBeenCalledWith(oldest, newest, ['b1', 'a1']);
      }
    );
  });
});

describe('fetchDemoGps', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/routes/lib/gpsDownloadPoll', 1);
    useVariant('@/features/routes/lib/timeStreamBackfill', 1);
    useVariant('@/shared/demo/activity', 1);
    useVariant('@/features/routes/lib/tilePass', 1);
  });

  /**
   * Scenario: the demo GPS fetch stores a batch of tracks in the engine.
   *
   * Expected behaviour: the fetch hands the engine the tracks and refreshes the
   * activity list, and writes no `activity_metrics` row itself: the bodies the
   * demo seed stored already carry theirs.
   */

  describe('the demo GPS fetch', () => {
    it('writes no metrics row from TypeScript and still refreshes the lists', async () => {
      const outcome = await fetchDemoGps([activity('d1'), activity('d2')], {
        isMountedRef: { current: true },
        abortSignal: new AbortController().signal,
        updateProgress: jest.fn(),
      });

      expect(outcome.syncedIds).toEqual(['d1', 'd2']);
      expect(mockAddActivities).toHaveBeenCalledTimes(1);
      expect(veloqrsGpsFetchDemoMetrics.engine.triggerRefresh).toHaveBeenCalledWith('activities');
    });
  });

  /**
   * Scenario: the demo library holds one run route run out and back.
   *
   * Expected behaviour: every point handed to the engine carries a height that
   * depends on its position alone, so the way back mirrors the way out.
   */
  it('hands the engine a height for every point of the run run both ways', async () => {
    useVariant('@/shared/demo/activity', 0);
    mockAddActivities.mockClear();
    try {
      await fetchDemoGps([{ activityId: 'demo-test-5', sportType: 'Run' }], {
        isMountedRef: { current: true },
        abortSignal: new AbortController().signal,
        updateProgress: jest.fn(),
      });
    } finally {
      useVariant('@/shared/demo/activity', 1);
    }

    const [, coords, , , heights] = mockAddActivities.mock.calls[0] as unknown as [
      string[],
      number[],
      number[],
      string[],
      number[],
    ];
    const points = coords.length / 2;
    expect(heights).toHaveLength(points);
    expect(heights.every((height) => Number.isFinite(height))).toBe(true);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(5);
    for (let i = 0; i < points; i++) {
      const mirrored = points - 1 - i;
      expect(coords[mirrored * 2]).toBe(coords[i * 2]);
      expect(coords[mirrored * 2 + 1]).toBe(coords[i * 2 + 1]);
      expect(heights[mirrored]).toBe(heights[i]);
    }
  });
});
