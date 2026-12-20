/**
 * Scenario: the fitness tab read the eFTP trend once for the chart's badge and
 * again for its markers, and borrowed the summary card's bundle once per sport
 * for the stored critical speeds, though all of it is fixed while the tab is
 * mounted.
 *
 * Expected behaviour: the screen paints all of it from one read, one call on
 * mount and one when activities change, and never reaches for the trend or the
 * summary card on its own.
 */

import { act, renderHook } from '@testing-library/react-native';
import { RangeCoverage } from 'veloqrs';

import { useFitnessScreenRead } from '@/features/fitness/hooks/useFitnessScreenRead';
import { getEngine } from '@/shared/native/engine';
import { atUtcOffsetAsync } from '@/__tests__/__shared__/fixedOffsetDate';
import { noCalendarParts } from '@/__tests__/__shared__/fitnessScreenRead';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const listeners = new Map<string, Set<() => void>>();

async function emit(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((cb) => cb());
  });
}

/** The wall-clock stamp the sync stores: the athlete's local time read as UTC. */
function wallClockStamp(day: string, hour = 12): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour) / 1000;
}

const midnightUtc = (day: string) => wallClockStamp(day, 0);

const paceText = (speed: number, metricText: string, imperialText: string) => ({
  speed,
  metricText,
  imperialText,
});

function screenRead(
  over: {
    changes?: unknown[];
    history?: unknown[];
    dominant?: string | undefined;
    blocks?: unknown[];
  } = {}
) {
  return {
    blocks: over.blocks ?? [],
    ftpTrend: {
      latestFtp: 260,
      previousFtp: 240,
      deltaWatts: 20,
      sampleCount: 3,
      history: over.history ?? [
        { date: midnightUtc('2026-06-01'), value: 240 },
        { date: midnightUtc('2026-09-05'), value: 260 },
      ],
      changes: over.changes ?? [],
    },
    ftpTrendCoverage: RangeCoverage.Loaded,
    thresholdPaces: [
      { days: 7, run: undefined, swim: undefined },
      {
        days: 30,
        run: paceText(3.8, '4:23', '7:03'),
        swim: paceText(1.2, '1:23', '1:16'),
      },
    ] as unknown[],
    sportMix: {
      rides: 4,
      runs: 40,
      swims: 6,
      dominant: 'dominant' in over ? over.dominant : 'Running',
    },
    fitnessDays: 28,
    fatigueDays: 5,
    decouplingSources: [] as unknown[],
    loadDots: [] as unknown[],
    countedImports: 0,
    uncountedImports: 0,
    figuresWithheld: false,
    ...noCalendarParts(),
  };
}

const engine = {
  subscribe: jest.fn((event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  }),
  getFitnessScreenData: jest.fn(() => screenRead()),
  getFtpTrend: jest.fn(),
  getSummaryCardData: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  listeners.clear();
  engine.getFitnessScreenData.mockImplementation(() => screenRead());
  (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
    engine as unknown as ReturnType<typeof getEngine>
  );
});

describe('the fitness screen read', () => {
  it('serves the trend, the markers and both threshold paces from one call', async () => {
    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpTrend?.latest).toBe(260);
    expect(result.current.eftpTrend?.previous).toBe(240);
    expect(result.current.eftpTrend?.series.map((p) => p.date)).toEqual([
      '2026-06-01',
      '2026-09-05',
    ]);
    expect(result.current.thresholdPaces.get(30)?.run?.metricText).toBe('4:23');
    expect(result.current.thresholdPaces.get(30)?.swim?.imperialText).toBe('1:16');
    expect(result.current.thresholdPaces.get(7)?.run).toBeUndefined();
    expect(result.current.librarySport).toBe('Running');
    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1);
    expect(engine.getFtpTrend).not.toHaveBeenCalled();
    expect(engine.getSummaryCardData).not.toHaveBeenCalled();
  });

  it('hands the screen the layout the read returned, in its order', async () => {
    const blocks = [
      { id: 'season', shown: true, anchor: false },
      { id: 'chart', shown: true, anchor: true },
      { id: 'wellness', shown: false, anchor: false },
    ];
    engine.getFitnessScreenData.mockImplementation(() => screenRead({ blocks }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.blocks).toEqual(blocks);
  });

  it('gives no layout when the read is refused', async () => {
    engine.getFitnessScreenData.mockImplementation(() => {
      throw new Error('read failed');
    });

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.blocks).toEqual([]);
  });

  it('asks for every span of the range picker and keys each decoupling ride by its days', async () => {
    const steady = {
      activityId: 'r-steady',
      name: 'Steady ride',
      startDateLocal: '2026-08-20T07:00:00',
      decoupling: 4.2,
    };
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead(),
      decouplingSources: [{ days: 7 }, { days: 30, source: steady }],
    }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(engine.getFitnessScreenData).toHaveBeenCalledWith(
      [7, 30, 90, 180, 365],
      expect.objectContaining({ heatmapLastDay: expect.any(String) })
    );
    expect(result.current.decouplingBySpan.has(7)).toBe(false);
    expect(result.current.decouplingBySpan.get(30)).toEqual({
      activityId: 'r-steady',
      name: 'Steady ride',
      date: '2026-08-20T07:00:00',
      decoupling: 4.2,
    });
  });

  it('hands the day line each activity as the day picker lists it', async () => {
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead(),
      loadDots: [
        {
          activityId: 'p1',
          name: 'Pool session',
          sportType: 'Swim',
          startDateLocal: '2026-09-01T07:00:00',
          movingTime: 2100,
          distance: 2000,
          load: 0,
        },
      ],
    }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.loadDots).toEqual([
      {
        id: 'p1',
        name: 'Pool session',
        type: 'Swim',
        load: 0,
        startDateLocal: '2026-09-01T07:00:00',
        movingTime: 2100,
        distance: 2000,
      },
    ]);
  });

  vaultIt('carries the fitness and fatigue days the engine read gives', async () => {
    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.fitnessDays).toBe(28);
    expect(result.current.fatigueDays).toBe(5);
  });

  it('gives no days when the read is refused', async () => {
    engine.getFitnessScreenData.mockImplementation(() => {
      throw new Error('engine closed');
    });

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.fitnessDays).toBeNull();
    expect(result.current.fatigueDays).toBeNull();
  });

  it('gives no days for the zero a closed handle stands in with', async () => {
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead(),
      fitnessDays: 0,
      fatigueDays: 0,
    }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.fitnessDays).toBeNull();
    expect(result.current.fatigueDays).toBeNull();
  });

  it('names no library sport when the read finds no single dominant one', async () => {
    engine.getFitnessScreenData.mockImplementation(() => screenRead({ dominant: undefined }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.librarySport).toBeNull();
  });

  it('reads once more when activities change', async () => {
    const { result } = await renderHook(useFitnessScreenRead);

    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead(),
      thresholdPaces: [{ days: 30, run: paceText(4.0, '4:10', '6:42'), swim: undefined }],
    }));
    await emit('activities');

    expect(result.current.thresholdPaces.get(30)?.run?.metricText).toBe('4:10');
    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(2);
  });

  vaultIt('ignores an event the read does not depend on', async () => {
    await renderHook(useFitnessScreenRead);

    await emit('sections');

    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1);
  });

  vaultIt('holds its answer across a render that changes nothing', async () => {
    const { result, rerender } = await renderHook(useFitnessScreenRead);
    const first = result.current;

    await rerender([]);

    expect(result.current).toBe(first);
    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1);
  });

  it('answers no trend while no day carries an estimate, and no pace when none is named', async () => {
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead({ history: [] }),
      thresholdPaces: [{ days: 30, run: undefined, swim: undefined }],
    }));

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpTrend).toBeUndefined();
    expect(result.current.thresholdPaces.get(30)?.run).toBeUndefined();
    expect(result.current.thresholdPaces.get(30)?.swim).toBeUndefined();
  });

  it('hands the chart the coverage of the wellness its trend is read from', async () => {
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead({ history: [] }),
      ftpTrendCoverage: RangeCoverage.NotFetched,
    }));
    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpTrend).toBeUndefined();
    expect(result.current.eftpCoverage).toBe(RangeCoverage.NotFetched);

    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead({ history: [] }),
      ftpTrendCoverage: RangeCoverage.Empty,
    }));
    await emit('activities');

    expect(result.current.eftpCoverage).toBe(RangeCoverage.Empty);
  });

  it('answers nothing from a read that throws, and reads again on the next event', async () => {
    engine.getFitnessScreenData.mockImplementation(() => {
      throw new Error('engine closed');
    });
    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpTrend).toBeUndefined();
    expect(result.current.eftpChanges).toEqual([]);
    expect(result.current.thresholdPaces.size).toBe(0);
    expect(result.current.eftpCoverage).toBe(RangeCoverage.NotFetched);

    engine.getFitnessScreenData.mockImplementation(() => screenRead());
    await emit('activities');

    expect(result.current.thresholdPaces.get(30)?.run?.metricText).toBe('4:23');
  });

  it('answers nothing while the engine is not open', async () => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      undefined as unknown as ReturnType<typeof getEngine>
    );

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpTrend).toBeUndefined();
    expect(result.current.eftpChanges).toEqual([]);
    expect(result.current.thresholdPaces.size).toBe(0);
    expect(result.current.eftpCoverage).toBe(RangeCoverage.NotFetched);
  });

  it('reads again when a curve it depends on is fetched', async () => {
    const { rerender } = await renderHook(
      (fetches: readonly (number | null)[]) => useFitnessScreenRead(fetches),
      { initialProps: [null] as readonly (number | null)[] }
    );
    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1);

    await rerender([1_780_000_000]);

    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(2);
  });
});

const change = (day: string, activityId: string, hour = 12) => ({
  activityId,
  date: wallClockStamp(day, hour),
  eftp: 406,
  delta: 20,
  activityName: 'Ride',
});

describe('the imports the figures hold and leave out', () => {
  it("hands the screen the engine's counts, and none from a read that throws", async () => {
    engine.getFitnessScreenData.mockImplementation(() => ({
      ...screenRead(),
      countedImports: 2,
      uncountedImports: 3,
      figuresWithheld: true,
    }));
    const { result } = await renderHook(useFitnessScreenRead);
    expect(result.current.countedImports).toBe(2);
    expect(result.current.uncountedImports).toBe(3);
    expect(result.current.figuresWithheld).toBe(true);

    engine.getFitnessScreenData.mockImplementation(() => {
      throw new Error('engine closed');
    });
    await emit('activities');
    expect(result.current.countedImports).toBe(0);
    expect(result.current.uncountedImports).toBe(0);
  });
});

describe('the eFTP markers', () => {
  it('date each marker by the local day the plot keys on, oldest first', async () => {
    engine.getFitnessScreenData.mockImplementation(() =>
      screenRead({ changes: [change('2026-06-06', 'a'), change('2026-07-14', 'b')] })
    );

    const { result } = await renderHook(useFitnessScreenRead);

    expect(result.current.eftpChanges.map((c) => [c.activityId, c.date, c.eftp, c.delta])).toEqual([
      ['a', '2026-06-06', 406, 20],
      ['b', '2026-07-14', 406, 20],
    ]);
  });

  describe.each([
    ['Australia/Sydney', 10],
    ['America/Los_Angeles', -7],
  ])('in %s', (_zone, offsetHours) => {
    it('keeps the day of an evening and a morning ride', async () => {
      engine.getFitnessScreenData.mockImplementation(() =>
        screenRead({
          changes: [change('2026-07-14', 'evening', 20), change('2026-07-14', 'morning', 6)],
        })
      );

      const { result } = await atUtcOffsetAsync(offsetHours, () =>
        renderHook(useFitnessScreenRead)
      );

      expect(result.current.eftpChanges.map((c) => [c.activityId, c.date])).toEqual([
        ['evening', '2026-07-14'],
        ['morning', '2026-07-14'],
      ]);
    });
  });
});
