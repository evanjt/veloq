import { renderHook, render, act } from '@testing-library/react-native';
import {
  FfiMaxHrSource,
  FfiPoolSwimState,
  FfiActivityDetailData,
  FfiPoolSwim,
  FfiPoolUnit,
} from 'veloqrs';
import { useEffect } from 'react';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import {
  prefetchActivityDetailData,
  useActivityDetailData,
} from '@/features/activity/hooks/useActivityDetailData';
import { ffiActivityDetailData } from '@/__tests__/__shared__/ffiActivityDetailData';
import { Text } from 'react-native';
import { useSectionDetailData } from '@/features/routes/hooks/useSectionDetailData';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ i18n: { language: 'en-AU' }, t: (key: string) => key }),
    }),
  ])
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/i18n', [
    () => jest.requireActual('@/i18n'),
    () => ({
      ...jest.requireActual('@/i18n'),
      getCurrentLanguage: () => mockLocale,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
        sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).sections,
      }),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockGetEngine(),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineUseActivityBoundsCache,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineActivityBoundsCacheOneRead,
      getRouteDbPath: () => '/tmp/routes.db',
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => (mockEngineOpen ? mockEngineClearCacheDerived : null),
      getRouteDbPath: () => '/data/routes.db',
    }),
  ])
);

jest.mock('@/features/wellness', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/wellness', [
    () => jest.requireActual('@/features/wellness'),
    () => ({
      useWellness: () => ({ data: [], isLoading: false }),
      useWellnessCoverage: () => require('veloqrs').RangeCoverage.Loaded,
      timeRangeToDays: () => 30,
    }),
  ])
);

jest.mock('@/features/activity/hooks', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/activity/hooks', [
    () => jest.requireActual('@/features/activity/hooks'),
    () => ({
      // A screen that reads the streams again would split these to 50%.
      useActivityStreams: () => ({ data: mockDescentStreams, isLoading: false }),
    }),
  ])
);

jest.mock('@/shared/native/useRangeCoverage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useRangeCoverage', [
    () => jest.requireActual('@/shared/native/useRangeCoverage'),
    () => ({
      useRangeCoverage: () => require('veloqrs').RangeCoverage.Loaded,
    }),
  ])
);

jest.mock('@/features/fitness/hooks/useZoneDistribution', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/fitness/hooks/useZoneDistribution',
    [
      () => jest.requireActual('@/features/fitness/hooks/useZoneDistribution'),
      () => ({
        useZoneDistribution: () => ({ data: undefined }),
      }),
    ]
  )
);

jest.mock('@/features/stats/hooks/usePaceCurve', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/stats/hooks/usePaceCurve', [
    () => jest.requireActual('@/features/stats/hooks/usePaceCurve'),
    () => ({
      usePaceCurve: () => ({ data: undefined }),
    }),
  ])
);

jest.mock('@/features/stats/hooks/useSeasonBests', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/useSeasonBests',
    [
      () => jest.requireActual('@/features/stats/hooks/useSeasonBests'),
      () => ({
        useSeasonBests: () => ({ efforts: [], isLoading: false, headerSummary: undefined }),
      }),
    ]
  )
);

let mockOrigin = { intervals: true, garmin: false };

jest.mock('@/shared/app/source/useLibraryOrigin', () => ({
  ...jest.requireActual('@/shared/app/source/useLibraryOrigin'),
  useLibraryOrigin: () => mockOrigin,
}));

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('@/features/home/hooks/useTodayWorkout', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/hooks/useTodayWorkout',
    [
      () => jest.requireActual('@/features/home/hooks/useTodayWorkout'),
      () => ({
        useTodayWorkout: () => ({ todayWorkout: null, tomorrowWorkout: null, isLoading: false }),
      }),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        copyAsync: jest.fn().mockResolvedValue(undefined),
        deleteAsync: jest.fn().mockResolvedValue(undefined),
        getInfoAsync: jest.fn().mockResolvedValue({ exists: true }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/storage/libraryWipe', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/libraryWipe',
    [
      () => jest.requireActual('@/shared/storage/libraryWipe'),
      () => ({
        clearBoundsCache: jest.fn(async () => {}),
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
        isHeatmapEnabled: () => false,
      }),
    ],
    1
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@tanstack/react-query',
    [
      () => jest.requireActual('@tanstack/react-query'),
      () => ({
        ...jest.requireActual('@tanstack/react-query'),
        useQueryClient: () => ({ refetchQueries: jest.fn(async () => {}) }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/SyncDateRangeStore',
    [
      () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
      () => ({
        useSyncDateRange: (selector: (s: unknown) => unknown) =>
          selector({ expandRange: jest.fn() }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useSyncStatus',
    [
      () => jest.requireActual('@/shared/native/useSyncStatus'),
      () => ({ useLastSyncSuccessAt: () => null }),
    ],
    1
  )
);

let mockLocale = 'en-GB';

const HALF = 60;

const mockDescentStreams = {
  watts: [...Array(HALF).fill(200), ...Array(HALF / 2).fill(200), ...Array(HALF / 2).fill(0)],
  heartrate: Array(HALF * 2).fill(140),
};

let mockSources: { days: number; source?: unknown }[] = [];

const mockEngine = {
  subscribe: () => () => undefined,
  getDailyActivityLoads: () => [],
  getFitnessScreenData: jest.fn(() => ({
    ftpTrend: { sampleCount: 0, history: [], changes: [] },
    ftpTrendCoverage: require('veloqrs').RangeCoverage.Loaded,
    thresholdPaces: [],
    runPaceTrend: { sampleCount: 0, history: [] },
    swimPaceTrend: { sampleCount: 0, history: [] },
    sportMix: { rides: 1, runs: 0, swims: 0 },
    fitnessDays: 42,
    fatigueDays: 7,
    decouplingSources: mockSources,
    loadDots: [],
    ...require('@/__tests__/__shared__/fitnessScreenRead').noCalendarParts(),
  })),
};

const mockGetEngine = jest.fn();

type Listener = (payload?: unknown) => void;

function engineAnswering(maxHr: () => number) {
  const listeners: Record<string, Set<Listener>> = {};
  const getActivityDetailData = jest.fn(() =>
    ffiActivityDetailData({
      maxHr: maxHr(),
      maxHrSource: FfiMaxHrSource.SportSettings,
      ledgerChanges: [
        {
          eventId: 7,
          sectionId: 's1',
          sectionType: 'custom',
          at: '2026-01-01T00:00:00Z',
          kind: 'moved',
          relation: 'around',
        },
      ],
    })
  );
  const engine = {
    subscribe: (event: string, listener: Listener) => {
      (listeners[event] ??= new Set()).add(listener);
      return () => listeners[event]?.delete(listener);
    },
    getActivityDetailData,
  };
  const emit = (event: string, payload?: unknown) =>
    act(() => listeners[event]?.forEach((listener) => listener(payload)));
  const emitTogether = (events: [string, unknown][]) =>
    act(() => {
      for (const [event, payload] of events) listeners[event]?.forEach((l) => l(payload));
    });
  return { engine, emit, emitTogether, getActivityDetailData };
}

function detail(poolSwim: FfiPoolSwim | undefined) {
  return ffiActivityDetailData({ poolSwim });
}

const POOL_UNIT = 1 as FfiPoolUnit;

const owed: FfiPoolSwim = {
  state: FfiPoolSwimState.Owed,
  poolUnit: POOL_UNIT,
  lengths: [],
  strokeTotals: [],
};

const read: FfiPoolSwim = {
  state: FfiPoolSwimState.Read,
  poolLengthM: 25,
  poolUnit: POOL_UNIT,
  lengths: [{ index: 0, active: true, swolf: 43 }],
  strokeTotals: [],
};

const settled: FfiPoolSwim = {
  state: FfiPoolSwimState.NoLengths,
  poolUnit: POOL_UNIT,
  lengths: [],
  strokeTotals: [],
};

function fakeEngine(answer: () => FfiActivityDetailData) {
  const listeners = new Map<string, ((payload: unknown) => void)[]>();
  const engine = {
    getActivityDetailData: jest.fn(() => answer()),
    fetchAndParseExerciseSets: jest.fn(),
    subscribe: jest.fn((event: string, listener: (payload: unknown) => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return () => {
        listeners.set(
          event,
          (listeners.get(event) ?? []).filter((held) => held !== listener)
        );
      };
    }),
    emit(event: string, payload: unknown) {
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
  mockGetEngine.mockReturnValue(engine);
  return engine;
}

function Probe({ id }: { id: string }) {
  const { data } = useActivityDetailData(id, true);
  return <Text testID="state">{String(data?.poolSwim?.state ?? 'none')}</Text>;
}

function activityDetail(activityCount: number) {
  return ffiActivityDetailData({ activityCount });
}

function stubEngine(counts: Record<string, number>) {
  const listeners: (() => void)[] = [];
  const reads: string[] = [];
  return {
    reads,
    fireChange: () => listeners.slice().forEach((cb) => cb()),
    engine: {
      getActivityDetailData: (id: string) => {
        reads.push(id);
        return activityDetail(counts[id]);
      },
      subscribe: (_event: string, cb: () => void) => {
        listeners.push(cb);
        return () => {
          const at = listeners.indexOf(cb);
          if (at >= 0) listeners.splice(at, 1);
        };
      },
    },
  };
}

function ProbeActivityDetailPrefetch({ id }: { id: string }) {
  const { data } = useActivityDetailData(id);
  return <Text>{String(data?.activityCount)}</Text>;
}

const bundle = ffiActivityDetailData({ sectionCount: 2, maxHr: 180 });

const lockFailed = { tag: 'Database' };

function engineWith(read: jest.Mock) {
  const listeners: Record<string, Set<Listener>> = {};
  const engine = {
    subscribe: (event: string, listener: Listener) => {
      (listeners[event] ??= new Set()).add(listener);
      return () => listeners[event]?.delete(listener);
    },
    getActivityDetailData: read,
  };
  const emit = (event: string, payload?: unknown) =>
    act(() => listeners[event]?.forEach((listener) => listener(payload)));
  return { engine, emit };
}

function engineReporting(failure: () => { message: string; failedAt: number } | undefined) {
  const listeners: Record<string, Set<Listener>> = {};
  const engine = {
    subscribe: (event: string, listener: Listener) => {
      (listeners[event] ??= new Set()).add(listener);
      return () => listeners[event]?.delete(listener);
    },
    getActivityDetailData: jest.fn(() => ffiActivityDetailData({ syncFailure: failure() })),
  };
  const emit = (event: string, payload?: unknown) =>
    act(() => listeners[event]?.forEach((listener) => listener(payload)));
  return { engine, emit };
}

function sectionDetail(activityCount: number) {
  return { activityCount, section: { id: 's' } };
}

function collectCommits(useValue: (id: string) => number | undefined) {
  const commits: (number | undefined)[] = [];
  function Probe({ id }: { id: string }) {
    const value = useValue(id);
    useEffect(() => {
      commits.push(value);
    });
    return <Text>{String(value)}</Text>;
  }
  return { commits, Probe };
}

const mockEngineUseActivityBoundsCache = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 0, activitiesRemoved: 0, activitiesKept: 0 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

const mockEngineActivityBoundsCacheOneRead = {
  getStats: jest.fn(),
  getActivityCount: jest.fn(),
  subscribe: jest.fn((_event: string, _callback: () => void) => () => {}),
  initWithPath: jest.fn(() => true),
};

const mockEngineClearCacheDerived = {
  getStats: jest.fn(() => ({ activityCount: 0, oldestDate: null, newestDate: null })),
  getActivityCount: jest.fn(() => 0),
  subscribe: jest.fn(() => () => {}),
  destroyEngine: jest.fn(),
  initWithPath: jest.fn(() => true),
  enableHeatmapTiles: jest.fn(),
  runClearDerived: jest.fn(() =>
    Promise.resolve({ sectionsRemoved: 12, activitiesRemoved: 300, activitiesKept: 4 })
  ),
  forceRedetectSections: jest.fn(() => true),
  writeClearSnapshot: jest.fn(() => Promise.resolve()),
};

let mockEngineOpen = true;

afterAll(settleVariants);

describe('useActivityDetailData', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/i18n', 0);
    useVariant('veloqrs', 3);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/wellness', 0);
    useVariant('@/features/activity/hooks', 0);
    useVariant('@/shared/native/useRangeCoverage', 0);
    useVariant('@/features/fitness/hooks/useZoneDistribution', 0);
    useVariant('@/features/stats/hooks/usePaceCurve', 0);
    useVariant('@/features/stats/hooks/useSeasonBests', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/shared/storage/libraryWipe', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
  });

  describe('activityDetailMaxHR', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: the heart rate stat card and the zones chart divide by one max HR,
     * which TypeScript resolved from the activity's zones, the sport settings and
     * the local store. The activity detail screen read answers it now, so the
     * screen has to take it from there and re-read it when the detail body, which
     * carries the activity's own zones, lands after the screen opened.
     */

    afterEach(() => mockGetEngine.mockReset());

    it('carries the max HR the engine resolved and where it came from', async () => {
      const { engine } = engineAnswering(() => 185);
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.maxHR).toBe(185);
      expect(result.current.data?.maxHrSource).toBe(FfiMaxHrSource.SportSettings);
    });

    it('carries the section changes whose ledger rows name the activity', async () => {
      const { engine } = engineAnswering(() => 185);
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.ledgerChanges.map((c) => c.eventId)).toEqual([7]);
    });

    it('re-reads when the detail body for this activity lands', async () => {
      let maxHr = 185;
      const { engine, emit } = engineAnswering(() => maxHr);
      mockGetEngine.mockReturnValue(engine);
      const { result } = await renderHook(() => useActivityDetailData('a1'));
      expect(result.current.data?.maxHR).toBe(185);

      // The detail body carries the activity's zones, topping out at 196.
      maxHr = 196;
      await emit('bodyStored', { kind: 'activity_detail', activityId: 'a1' });

      expect(result.current.data?.maxHR).toBe(196);
    });

    vaultIt('does not re-read for another activity or another kind of body', async () => {
      const { engine, emit, getActivityDetailData } = engineAnswering(() => 185);
      mockGetEngine.mockReturnValue(engine);
      await renderHook(() => useActivityDetailData('a1'));
      const reads = getActivityDetailData.mock.calls.length;

      await emit('bodyStored', { kind: 'activity_detail', activityId: 'a2' });
      await emit('bodyStored', { kind: 'power_curve', activityId: 'a1' });

      expect(getActivityDetailData.mock.calls.length).toBe(reads);
    });

    it('drops a bundle read on the tap when the detail body lands before the screen mounts', async () => {
      let maxHr = 185;
      const { engine, emit } = engineAnswering(() => maxHr);
      mockGetEngine.mockReturnValue(engine);

      prefetchActivityDetailData('a1');
      maxHr = 196;
      await emit('bodyStored', { kind: 'activity_detail', activityId: 'a1' });
      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.maxHR).toBe(196);
    });

    it('reads the bundle once when a body and a clock land together, in each mounted copy', async () => {
      let maxHr = 185;
      const { engine, emitTogether, getActivityDetailData } = engineAnswering(() => maxHr);
      mockGetEngine.mockReturnValue(engine);
      const first = await renderHook(() => useActivityDetailData('a1'));
      const second = await renderHook(() => useActivityDetailData('a1'));
      const reads = getActivityDetailData.mock.calls.length;

      maxHr = 196;
      await emitTogether([
        ['bodyStored', { kind: 'activity_detail', activityId: 'a1' }],
        ['timeStreamsStored', { activityIds: ['a1'] }],
      ]);

      expect(getActivityDetailData.mock.calls.length - reads).toBe(1);
      expect(first.result.current.data?.maxHR).toBe(196);
      expect(second.result.current.data?.maxHR).toBe(196);
    });

    describe('stream arrival', () => {
      const streamAnnouncements: [string, string, (id: string) => unknown][] = [
        ['bodyStored', 'streams body', (id) => ({ kind: 'streams', activityId: id })],
        ['timeStreamsStored', 'time stream', (id) => ({ activityIds: [id] })],
      ];

      it.each(streamAnnouncements)(
        'a mounted screen re-reads when %s announces this activity (%s)',
        async (event, _label, payload) => {
          let maxHr = 0;
          const { engine, emit } = engineAnswering(() => maxHr);
          mockGetEngine.mockReturnValue(engine);
          const { result } = await renderHook(() => useActivityDetailData('a1'));
          expect(result.current.data?.maxHR).toBe(0);

          maxHr = 196;
          await emit(event, payload('a1'));

          expect(result.current.data?.maxHR).toBe(196);
        }
      );

      it.each(streamAnnouncements)(
        'a bundle read on the tap is dropped when %s announces this activity (%s)',
        async (event, _label, payload) => {
          let maxHr = 0;
          const { engine, emit } = engineAnswering(() => maxHr);
          mockGetEngine.mockReturnValue(engine);

          prefetchActivityDetailData('a1');
          maxHr = 196;
          await emit(event, payload('a1'));
          const { result } = await renderHook(() => useActivityDetailData('a1'));

          expect(result.current.data?.maxHR).toBe(196);
        }
      );

      vaultIt.each(streamAnnouncements)(
        'ignores %s for another activity (%s)',
        async (event, _label, payload) => {
          const { engine, emit, getActivityDetailData } = engineAnswering(() => 185);
          mockGetEngine.mockReturnValue(engine);
          await renderHook(() => useActivityDetailData('a1'));
          const reads = getActivityDetailData.mock.calls.length;

          await emit(event, payload('a2'));

          expect(getActivityDetailData.mock.calls.length).toBe(reads);
        }
      );
    });
  });

  describe('activityDetailPoolSwim', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a pool swim opens on the detail screen, and the screen read says
     * whether its FIT file is still owed, read, or settled with no lengths.
     *
     * Expected behaviour: an owed swim asks for its file once, a read or settled
     * one never does, and the parse landing for this swim re-reads the screen so
     * the lengths appear without leaving it.
     */

    /** An engine whose detail read answers `answer()` and records its listeners. */

    describe('the activity detail read of a pool swim', () => {
      afterEach(() => mockGetEngine.mockReset());

      it('asks once for the file of a swim whose lengths are owed', async () => {
        const engine = fakeEngine(() => detail(owed));

        const screen = await render(<Probe id="swim" />);
        await screen.rerender(<Probe id="swim" />);

        expect(engine.fetchAndParseExerciseSets).toHaveBeenCalledTimes(1);
        expect(engine.fetchAndParseExerciseSets).toHaveBeenCalledWith('swim');
      });

      vaultIt('does not ask again when a re-read still finds the file owed', async () => {
        const engine = fakeEngine(() => detail(owed));
        await render(<Probe id="swim" />);

        await act(async () => engine.emit('bodyStored', { kind: 'streams', activityId: 'swim' }));

        expect(engine.fetchAndParseExerciseSets).toHaveBeenCalledTimes(1);
      });

      vaultIt.each([
        ['read', read],
        ['settled with no lengths', settled],
        ['not a pool swim', undefined],
      ])('never asks for the file of a swim %s', async (_name, poolSwim) => {
        const engine = fakeEngine(() => detail(poolSwim));

        await render(<Probe id="swim" />);

        expect(engine.fetchAndParseExerciseSets).not.toHaveBeenCalled();
      });

      it('re-reads when the file of this swim is parsed, and not for another', async () => {
        let answer: FfiPoolSwim | undefined = owed;
        const engine = fakeEngine(() => detail(answer));
        const screen = await render(<Probe id="swim" />);
        expect(screen.getByTestId('state')).toHaveTextContent(String(FfiPoolSwimState.Owed));

        answer = read;
        await act(async () => engine.emit('fitParsed', { activityId: 'other' }));
        expect(screen.getByTestId('state')).toHaveTextContent(String(FfiPoolSwimState.Owed));

        await act(async () => engine.emit('fitParsed', { activityId: 'swim' }));
        expect(screen.getByTestId('state')).toHaveTextContent(String(FfiPoolSwimState.Read));
      });
    });
  });

  describe('activityDetailPrefetch', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: the athlete taps an activity card, and the detail screen used to
     * wait for the push animation before reading the engine.
     *
     * Expected behaviour: the read runs at navigation time and the screen's first
     * render paints what it returned, so no second read happens on mount.
     */

    /** An engine whose reads are counted and whose channels can be fired by hand. */

    describe('activity detail prefetch', () => {
      afterEach(() => mockGetEngine.mockReset());

      vaultIt(
        'paints the prefetched bundle on the first render without reading again',
        async () => {
          const stub = stubEngine({ a: 1 });
          mockGetEngine.mockReturnValue(stub.engine);

          prefetchActivityDetailData('a');
          expect(stub.reads).toEqual(['a']);

          const screen = await render(<ProbeActivityDetailPrefetch id="a" />);
          expect(screen.getByText('1')).toBeTruthy();
          expect(stub.reads).toEqual(['a']);
        }
      );

      it('reads for itself when the prefetch was for another activity', async () => {
        const stub = stubEngine({ a: 1, b: 2 });
        mockGetEngine.mockReturnValue(stub.engine);

        prefetchActivityDetailData('a');
        const screen = await render(<ProbeActivityDetailPrefetch id="b" />);

        expect(screen.getByText('2')).toBeTruthy();
        expect(stub.reads).toEqual(['a', 'b']);
      });

      it('drops the prefetch when the engine changes before the screen mounts', async () => {
        const counts: Record<string, number> = { a: 1 };
        const stub = stubEngine(counts);
        mockGetEngine.mockReturnValue(stub.engine);

        prefetchActivityDetailData('a');
        counts.a = 7;
        stub.fireChange();

        const screen = await render(<ProbeActivityDetailPrefetch id="a" />);
        expect(screen.getByText('7')).toBeTruthy();
        expect(stub.reads).toEqual(['a', 'a']);
      });

      vaultIt('uses a prefetch once, so a second screen reads for itself', async () => {
        const stub = stubEngine({ a: 1 });
        mockGetEngine.mockReturnValue(stub.engine);

        prefetchActivityDetailData('a');
        await render(<ProbeActivityDetailPrefetch id="a" />);
        await render(<ProbeActivityDetailPrefetch id="a" />);

        expect(stub.reads).toEqual(['a', 'a']);
      });

      it('leaves nothing cached when the engine is missing at press time', async () => {
        mockGetEngine.mockReturnValue(null);
        prefetchActivityDetailData('a');

        const stub = stubEngine({ a: 4 });
        mockGetEngine.mockReturnValue(stub.engine);
        const screen = await render(<ProbeActivityDetailPrefetch id="a" />);

        expect(screen.getByText('4')).toBeTruthy();
        expect(stub.reads).toEqual(['a']);
      });
    });
  });

  describe('activityDetailReadFailure', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: the engine throws while reading the activity detail bundle.
     *
     * Expected behaviour: the hook hands the thrown error back beside a null
     * bundle, so the screen can say the read failed instead of drawing an empty
     * library. A refresh that succeeds clears it, and one that fails after a good
     * read keeps the bundle and reports the error.
     */

    afterEach(() => mockGetEngine.mockReset());

    it('returns the thrown error with no bundle', async () => {
      const { engine } = engineWith(
        jest.fn(() => {
          throw lockFailed;
        })
      );
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data).toBeNull();
      expect(result.current.error).toBe(lockFailed);
    });

    it('reports no error when the bundle reads', async () => {
      const { engine } = engineWith(jest.fn(() => bundle));
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.sectionCount).toBe(2);
      expect(result.current.error).toBeUndefined();
    });

    it('reports no error for a closed engine or a missing activity', async () => {
      const { engine } = engineWith(jest.fn(() => undefined));
      mockGetEngine.mockReturnValue(engine);
      const { result } = await renderHook(() => useActivityDetailData('a1'));
      expect(result.current.data).toBeNull();
      expect(result.current.error).toBeUndefined();
    });

    it('clears the error when a retry reads', async () => {
      const read = jest
        .fn()
        .mockImplementationOnce(() => {
          throw lockFailed;
        })
        .mockImplementation(() => bundle);
      const { engine } = engineWith(read);
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));
      expect(result.current.error).toBe(lockFailed);

      await act(() => result.current.refresh());

      expect(result.current.error).toBeUndefined();
      expect(result.current.data?.sectionCount).toBe(2);
    });

    it('keeps the bundle and reports the error when a refresh throws', async () => {
      const read = jest
        .fn()
        .mockImplementationOnce(() => bundle)
        .mockImplementation(() => {
          throw lockFailed;
        });
      const { engine } = engineWith(read);
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));
      await act(() => result.current.refresh());

      expect(result.current.data?.sectionCount).toBe(2);
      expect(result.current.error).toBe(lockFailed);
    });

    it('does not prefetch a throwing read', () => {
      const read = jest.fn(() => {
        throw lockFailed;
      });
      const { engine } = engineWith(read);
      mockGetEngine.mockReturnValue(engine);

      expect(() => prefetchActivityDetailData('a1')).not.toThrow();
    });
  });

  describe('activityDetailSyncFailure', () => {
    beforeAll(() => {
      useVariant('veloqrs', 3);
    });

    /**
     * Scenario: the sync could not ready an activity, so the detail read carries
     * the fault, and a later clean readying clears it.
     *
     * Expected behaviour: the bundle holds the fault the engine reported, holds
     * null when the engine reports none, and re-reads when the activity's bodies
     * land so the mark goes once the retry has worked.
     */

    afterEach(() => mockGetEngine.mockReset());

    it('carries the fault the engine reported against the activity', async () => {
      const { engine } = engineReporting(() => ({
        message: 'streams did not decode',
        failedAt: 5,
      }));
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.syncFailure).toEqual({
        message: 'streams did not decode',
        failedAt: 5,
      });
    });

    it('holds null when the engine reports no fault', async () => {
      const { engine } = engineReporting(() => undefined);
      mockGetEngine.mockReturnValue(engine);

      const { result } = await renderHook(() => useActivityDetailData('a1'));

      expect(result.current.data?.syncFailure).toBeNull();
    });

    it('drops the fault once the retried streams body lands', async () => {
      let failure: { message: string; failedAt: number } | undefined = {
        message: 'streams did not decode',
        failedAt: 5,
      };
      const { engine, emit } = engineReporting(() => failure);
      mockGetEngine.mockReturnValue(engine);
      const { result } = await renderHook(() => useActivityDetailData('a1'));
      expect(result.current.data?.syncFailure).not.toBeNull();

      failure = undefined;
      await emit('bodyStored', { kind: 'streams', activityId: 'a1' });

      expect(result.current.data?.syncFailure).toBeNull();
    });
  });

  describe('detailBundleFreshness', () => {
    beforeAll(() => {
      useVariant('veloqrs', 4);
    });

    /**
     * Scenario: the activity or section detail screen already holds a bundle and the
     * engine reports a change, so the hook's memo reads a newer one.
     *
     * Expected behaviour: no commit shows the superseded bundle. Adopting the new
     * read in an effect meant one committed frame still painted the old one.
     */

    /** Only the counts matter here, so the rest of the bundle is empty. */

    describe('detail bundle freshness', () => {
      afterEach(() => mockGetEngine.mockReset());

      it('never commits the superseded activity bundle', async () => {
        const counts: Record<string, number> = { a: 1, b: 2 };
        mockGetEngine.mockReturnValue({
          subscribe: () => () => {},
          getActivityDetailData: (id: string) => activityDetail(counts[id]),
        });

        const { commits, Probe } = collectCommits(
          (id) => useActivityDetailData(id, true).data?.activityCount
        );
        const screen = await render(<Probe id="a" />);
        expect(commits).toEqual([1]);

        await screen.rerender(<Probe id="b" />);
        expect(commits).toEqual([1, 2]);
      });

      it('never commits the superseded section bundle', async () => {
        const counts: Record<string, number> = { a: 1, b: 2 };
        mockGetEngine.mockReturnValue({
          subscribe: () => () => {},
          getSectionDetailData: (id: string) => sectionDetail(counts[id]),
        });

        const { commits, Probe } = collectCommits(
          (id) => useSectionDetailData(id, 0).data?.activityCount
        );
        const screen = await render(<Probe id="a" />);
        expect(commits).toEqual([1]);

        await screen.rerender(<Probe id="b" />);
        expect(commits).toEqual([1, 2]);
      });

      it('re-reads the section bundle when the caller bumps its refresh key', async () => {
        let count = 1;
        mockGetEngine.mockReturnValue({
          subscribe: () => () => {},
          getSectionDetailData: () => sectionDetail(count),
        });

        function Probe({ refreshKey }: { refreshKey: number }) {
          const value = useSectionDetailData('a', refreshKey).data?.activityCount;
          return <Text testID="count">{String(value)}</Text>;
        }
        const screen = await render(<Probe refreshKey={0} />);
        expect(screen.getByTestId('count')).toHaveTextContent('1');

        count = 2;
        await screen.rerender(<Probe refreshKey={0} />);
        expect(screen.getByTestId('count')).toHaveTextContent('1');

        await screen.rerender(<Probe refreshKey={1} />);
        expect(screen.getByTestId('count')).toHaveTextContent('2');
      });

      it('keeps the bundle it has when the read goes quiet', async () => {
        mockGetEngine.mockReturnValue({
          subscribe: () => () => {},
          getActivityDetailData: () => activityDetail(3),
        });

        const { commits, Probe } = collectCommits(
          (id) => useActivityDetailData(id, true).data?.activityCount
        );
        const screen = await render(<Probe id="a" />);

        mockGetEngine.mockReturnValue(null);
        await screen.rerender(<Probe id="a" />);
        expect(commits[commits.length - 1]).toBe(3);
      });
    });
  });
});
