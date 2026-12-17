import {
  toPerformanceRecord,
  withoutRecordMarks,
  type SectionLap,
  type SectionPerformanceRecord,
  useSectionTimeStreamSync,
} from '@/features/routes/hooks/useSectionPerformances';
import { useSectionSheetReads } from '@/features/routes/hooks/useSectionSheetReads';
import { act, renderHook, waitFor, render } from '@testing-library/react-native';
import { engineErrorTag } from '@/shared/native/engineError';
import {
  activities,
  FfiStartOutcome,
  sections,
  sync,
  type SectionPerformanceResult,
} from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import React from 'react';
import { StyleSheet } from 'react-native';
import { SectionLapList } from '@/features/routes/components/section/SectionLapList';
import { ExplanationCard } from '@/shared/ui/ExplanationCard';
import { typography } from '@/theme';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          sync: { syncTimeStreams: jest.fn() },
          activities: { getActivitiesMissingTimeStreams: jest.fn(() => [] as string[]) },
          sections: { getSectionDetailData: jest.fn(), getSectionDetailPerformance: jest.fn() },
          engine: {
            ready: true,
            subscribe: jest.fn((event: string, callback: MockListener) => {
              const forEvent = mockListeners.get(event) ?? new Set<MockListener>();
              forEvent.add(callback);
              mockListeners.set(event, forEvent);
              return () => forEvent.delete(callback);
            }),
          },
        }),
    ],
    1
  )
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useIsOnline: () => mockIsOnline,
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('@/shared/app/navigation', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        ...jest.requireActual('@/shared/app/navigation'),
        navigateTo: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({ t: (key: string) => key }),
      }),
    ],
    1
  )
);

type FfiRecord = SectionPerformanceResult['records'][0];

type FfiLap = FfiRecord['laps'][0];

function lap(id: string, estimated: boolean): FfiLap {
  return {
    id,
    activityId: 'a1',
    time: 120,
    pace: 5,
    distance: 600,
    direction: 'same',
    startIndex: 0,
    endIndex: 30,
    excluded: false,
    outsideDistanceBand: false,
    isRecord: false,
    estimated,
  };
}

type MockListener = (payload?: unknown) => void;

const mockListeners = new Map<string, Set<MockListener>>();

const getSectionDetailData = sections.getSectionDetailData as unknown as jest.Mock;

const getSectionDetailPerformance = sections.getSectionDetailPerformance as unknown as jest.Mock;

const missing = activities.getActivitiesMissingTimeStreams as unknown as jest.Mock;

const syncTimeStreams = sync.syncTimeStreams as unknown as jest.Mock;

function performances(activityIds: string[]) {
  return {
    records: activityIds.map((activityId) => ({
      activityId,
      activityName: activityId,
      activityDate: 1_700_000_000,
      laps: [],
      lapCount: 1,
      bestTime: 300,
      bestPace: 4,
      avgTime: 300,
      avgPace: 4,
      direction: 'same',
      sectionDistance: 1200,
    })),
    bestForwardRecord: undefined,
    bestReverseRecord: undefined,
    bestForwardIsPr: false,
    bestReverseIsPr: false,
    forwardStats: undefined,
    reverseStats: undefined,
  };
}

function sectionDetail(activityIds: string[], missingTimeStreamIds: string[]) {
  return {
    section: { id: 'sec-1', activityPortions: activityIds.map((activityId) => ({ activityId })) },
    missingTimeStreamIds,
  };
}

/** The detail read's performance half: the records, and the engine's record verdicts. */
function detailPerformance(
  activityIds: string[],
  verdicts: { forward?: boolean; reverse?: boolean; recordLap?: boolean } = {}
) {
  const all = performances(activityIds);
  const records = verdicts.recordLap
    ? all.records.map((record) => ({ ...record, laps: [{ ...lap('l1', false), isRecord: true }] }))
    : all.records;
  return {
    performances: { ...all, records, bestForwardRecord: records[0] },
    bestForwardIsRecord: verdicts.forward ?? false,
    bestReverseIsRecord: verdicts.reverse ?? false,
    curvesPending: false,
  };
}

async function fire(event: string) {
  await act(() => {
    mockListeners.get(event)?.forEach((listener) => listener());
  });
}

let mockIsOnline = true;

async function announce(activityIds: string[]) {
  await act(() => {
    mockListeners.get('timeStreamsStored')?.forEach((listener) => listener({ activityIds }));
  });
}

function renderSync(ids: string[], known?: string[]) {
  return renderHook(() => useSectionTimeStreamSync(ids, known));
}

function startsWith(outcome: FfiStartOutcome) {
  syncTimeStreams.mockReturnValue({ outcome });
}

const lappedRecord = {
  activityId: 'a',
  activityName: 'Ride a',
  activityDate: new Date('2026-08-01T00:00:00Z'),
  laps: [
    {
      id: 'a-10',
      activityId: 'a',
      time: 120,
      pace: 3,
      distance: 300,
      direction: 'same',
      startIndex: 10,
      endIndex: 40,
      avgHr: null,
      avgPower: null,
      excluded: false,
      isRecord: false,
      estimated: false,
    },
    {
      id: 'a-50',
      activityId: 'a',
      time: 120,
      pace: 3,
      distance: 300,
      direction: 'same',
      startIndex: 50,
      endIndex: 80,
      avgHr: null,
      avgPower: null,
      excluded: false,
      isRecord: false,
      estimated: false,
    },
  ],
  lapCount: 2,
  bestTime: 120,
  bestPace: 3,
  avgTime: 120,
  avgPace: 3,
  direction: 'same',
} as SectionPerformanceRecord;

afterAll(settleVariants);

describe('section performance reads', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('react-i18next', 0);
  });

  describe('sectionLapEstimated', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the section performance read returns a lap the engine timed by
     * projection to a gate next to one timed on the ground.
     *
     * Expected behaviour: each lap in the render shape carries the engine's flag as
     * read, so the lap list labels the estimate and nothing is re-derived.
     */

    it('carries the estimated flag of each lap into the render shape', () => {
      const record = toPerformanceRecord({
        activityId: 'a1',
        activityName: 'Ride',
        activityDate: 1_790_000_000,
        laps: [lap('gated', false), lap('projected', true)],
        lapCount: 2,
        bestTime: 120,
        bestPace: 5,
        avgTime: 120,
        avgPace: 5,
        direction: 'same',
        sectionDistance: 600,
      } as FfiRecord);

      expect(record.laps.map((l) => [l.id, l.estimated])).toEqual([
        ['gated', false],
        ['projected', true],
      ]);
    });

    it('carries the engine flag that the record best time is an estimate', () => {
      const base = {
        activityId: 'a1',
        activityName: 'Ride',
        activityDate: 1_790_000_000,
        laps: [lap('projected', true)],
        lapCount: 1,
        bestTime: 100.4,
        bestPace: 5,
        avgTime: 100.4,
        avgPace: 5,
        direction: 'same',
        sectionDistance: 600,
      };
      expect(toPerformanceRecord({ ...base, bestEstimated: true } as FfiRecord).bestEstimated).toBe(
        true
      );
      expect(
        toPerformanceRecord({ ...base, bestEstimated: false } as FfiRecord).bestEstimated
      ).toBe(false);
    });
  });

  describe('sectionSheetReads', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: an insight sheet holds a section's records. Detection that adds a
     * traversal to the same section announces `sections`, and neither the section
     * id nor the sport moves.
     *
     * Expected behaviour: the records are read again when the engine announces the
     * sections moved, and not on an unrelated render.
     */

    // The section read is shared between readers of one id, so each test reads its own.
    let sectionId = '';
    let tests = 0;

    beforeEach(() => {
      sectionId = `sheet-${(tests += 1)}`;
      mockListeners.clear();
      getSectionDetailData.mockReset();
      getSectionDetailData.mockReturnValue(sectionDetail(['a1'], []));
      getSectionDetailPerformance.mockReset();
      getSectionDetailPerformance.mockReturnValue(detailPerformance(['a1']));
      missing.mockReturnValue([]);
      syncTimeStreams.mockReturnValue({ outcome: FfiStartOutcome.Started });
    });

    it('reads the records again when the engine announces the sections moved', async () => {
      const { result } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));
      await waitFor(() => expect(result.current.records).toHaveLength(1));

      getSectionDetailPerformance.mockReturnValue(detailPerformance(['a1', 'a2']));
      await fire('sections');

      await waitFor(() => expect(result.current.records).toHaveLength(2));
      expect(getSectionDetailPerformance.mock.calls.at(-1)?.slice(0, 3)).toEqual([
        sectionId,
        0,
        'Ride',
      ]);
    });

    vaultIt('does not read again on a render that moved nothing', async () => {
      const { result, rerender } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));
      await waitFor(() => expect(result.current.records).toHaveLength(1));
      const reads = getSectionDetailPerformance.mock.calls.length;

      await rerender({});

      expect(getSectionDetailPerformance).toHaveBeenCalledTimes(reads);
    });

    vaultIt('reads nothing for no section', async () => {
      const { result } = await renderHook(() => useSectionSheetReads(null, 'Ride'));

      expect(result.current.records).toHaveLength(0);
      expect(getSectionDetailData).not.toHaveBeenCalled();
      expect(getSectionDetailPerformance).not.toHaveBeenCalled();
    });

    /// Scenario: offline, one of the section's activities has no stored `time`
    /// stream, so the engine reads the records without it and names the best of
    /// the rest a record. The missing outing could be the faster one.
    ///
    /// Expected behaviour: the best is still shown, the PR verdict and the lap
    /// record marks are held back while a stream is missing.

    describe('records read from a partial set', () => {
      const verdicts = { forward: true, reverse: true, recordLap: true };

      it('holds back the PR verdict while a stream is missing', async () => {
        getSectionDetailData.mockReturnValue(sectionDetail(['a1', 'a2'], ['a2']));
        syncTimeStreams.mockReturnValue({ outcome: FfiStartOutcome.Held });
        getSectionDetailPerformance.mockReturnValue(detailPerformance(['a1'], verdicts));

        const { result } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));
        await waitFor(() => expect(result.current.records).toHaveLength(1));

        expect(result.current.bests.forward?.activityId).toBe('a1');
        expect(result.current.bests).toMatchObject({ forwardIsPr: false, reverseIsPr: false });
        expect(result.current.records[0]?.laps.map((l) => l.isRecord)).toEqual([false]);
      });

      it('passes the PR verdict through once every stream is stored', async () => {
        getSectionDetailPerformance.mockReturnValue(detailPerformance(['a1'], verdicts));

        const { result } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));
        await waitFor(() => expect(result.current.records).toHaveLength(1));

        expect(result.current.bests).toMatchObject({ forwardIsPr: true, reverseIsPr: true });
        expect(result.current.records[0]?.laps.map((l) => l.isRecord)).toEqual([true]);
      });
    });

    describe('withoutRecordMarks', () => {
      const lap = (id: string, isRecord: boolean) => ({ id, time: 300, isRecord }) as SectionLap;
      const record = (laps: SectionLap[]) =>
        ({ activityId: 'a1', laps }) as SectionPerformanceRecord;

      it('clears every lap record mark and keeps the laps', () => {
        const read = [record([lap('l1', true), lap('l2', false)]), record([lap('l3', true)])];

        const shown = withoutRecordMarks(read);

        expect(shown.flatMap((r) => r.laps.map((l) => [l.id, l.isRecord]))).toEqual([
          ['l1', false],
          ['l2', false],
          ['l3', false],
        ]);
        expect(read[0]?.laps[0]?.isRecord).toBe(true);
      });

      vaultIt('leaves an empty set empty', () => {
        expect(withoutRecordMarks([])).toEqual([]);
      });
    });

    /// Scenario: the read of a section, or of its performances, throws a Busy
    /// failure.
    ///
    /// Expected behaviour: the hook reports the failure instead of an empty view,
    /// and its retry reads again and clears it.

    describe('a failed read', () => {
      const busy = () => {
        throw { tag: 'Busy' };
      };

      it('reports a failed performances read and recovers on retry', async () => {
        getSectionDetailPerformance.mockImplementation(busy);

        const { result } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(engineErrorTag(result.current.streamsError)).toBe('Busy');
        expect(result.current.records).toHaveLength(0);

        getSectionDetailPerformance.mockReturnValue(detailPerformance(['a1']));
        await act(() => {
          result.current.refetchStreams();
        });

        await waitFor(() => expect(result.current.records).toHaveLength(1));
        expect(result.current.streamsError).toBeUndefined();
      });

      it('reports a failed section read and recovers on retry', async () => {
        getSectionDetailData.mockImplementation(busy);

        const { result } = await renderHook(() => useSectionSheetReads(sectionId, 'Ride'));

        expect(engineErrorTag(result.current.sectionError)).toBe('Busy');

        getSectionDetailData.mockReturnValue(sectionDetail(['a1'], []));
        await act(() => {
          result.current.retrySection();
        });

        await waitFor(() => expect(result.current.sectionError).toBeUndefined());
      });
    });
  });
});

describe('useSectionTimeStreamSync', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: a section detail opens on activities whose `time` streams are not
   * stored yet, so it asks Rust for them and waits.
   *
   * Expected behaviour: the wait makes no engine calls at all. Rust announces
   * each stream as it lands, and the hook is ready on the announcement rather
   * than on the next tick of a timer.
   */

  /** Stands in for the announcement Rust makes off the JS thread. */

  /** The real caller memoises its id list, so the hook sees one stable array. */

  describe('useSectionTimeStreamSync', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockListeners.clear();
      missing.mockReturnValue([]);
      startsWith(FfiStartOutcome.Started);
    });

    vaultIt('is ready without asking for anything when every stream is stored', async () => {
      const { result } = await renderSync(['a1', 'a2']);

      await waitFor(() => expect(result.current.ready).toBe(true));
      expect(syncTimeStreams).not.toHaveBeenCalled();
      expect(result.current.outstanding).toBe(0);
    });

    vaultIt('makes no engine calls between the request and the announcement', async () => {
      missing.mockReturnValue(['a1', 'a2']);
      jest.useFakeTimers();

      const { result } = await renderSync(['a1', 'a2']);
      await act(async () => {});
      expect(syncTimeStreams).toHaveBeenCalledWith(['a1', 'a2']);
      const callsAtRequest = missing.mock.calls.length;

      await act(async () => {
        jest.advanceTimersByTime(10_000);
      });
      expect(missing).toHaveBeenCalledTimes(callsAtRequest);
      expect(result.current.ready).toBe(false);

      await announce(['a1', 'a2']);
      await act(async () => {});

      expect(result.current.ready).toBe(true);
      expect(missing).toHaveBeenCalledTimes(callsAtRequest);
      jest.useRealTimers();
    });

    it('stays waiting until every activity it asked for has landed', async () => {
      missing.mockReturnValue(['a1', 'a2']);

      const { result } = await renderSync(['a1', 'a2']);
      await act(async () => {});

      await announce(['a1']);
      await act(async () => {});
      expect(result.current.ready).toBe(false);

      await announce(['a2']);
      await act(async () => {});
      expect(result.current.ready).toBe(true);
      expect(result.current.outstanding).toBe(0);
    });

    it('renders what landed when a stream never arrives, and counts the one missing', async () => {
      missing.mockReturnValue(['a1', 'a2']);
      jest.useFakeTimers();

      const { result } = await renderSync(['a1', 'a2']);
      await act(async () => {});
      await announce(['a1']);

      await act(async () => {
        jest.advanceTimersByTime(30_000);
      });

      expect(result.current.ready).toBe(true);
      expect(result.current.outstanding).toBe(1);
      jest.useRealTimers();
    });

    vaultIt('takes the gap the caller already read rather than re-reading it', async () => {
      const { result } = await renderSync(['a1'], ['a1']);
      await act(async () => {});

      expect(missing).not.toHaveBeenCalled();
      expect(syncTimeStreams).toHaveBeenCalledWith(['a1']);

      await announce(['a1']);
      await waitFor(() => expect(result.current.ready).toBe(true));
    });

    vaultIt('leaves no listener behind once the wait is over', async () => {
      missing.mockReturnValue(['a1']);

      const { unmount } = await renderSync(['a1']);
      await act(async () => {});
      await announce(['a1']);
      await act(async () => {});
      await unmount();

      expect(mockListeners.get('timeStreamsStored')?.size ?? 0).toBe(0);
    });
  });

  /// Scenario: the device is offline when the section opens, so none of the
  /// streams it asked for ever lands. The wait ended on its deadline and the
  /// records were read from whichever activities had a stream, with nothing to
  /// say the set was partial.
  ///
  /// Expected behaviour: the hook says how many are still missing, a refused start
  /// is not waited on, and the missing ones are asked for again on reconnect.

  describe('streams that do not arrive', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockListeners.clear();
      missing.mockReturnValue([]);
      startsWith(FfiStartOutcome.Started);
      mockIsOnline = true;
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    vaultIt('reports both outstanding when neither is announced before the deadline', async () => {
      missing.mockReturnValue(['a1', 'a2']);
      jest.useFakeTimers();

      const { result } = await renderSync(['a1', 'a2']);
      await act(async () => {});
      await act(async () => {
        jest.advanceTimersByTime(30_001);
      });

      expect(result.current).toMatchObject({ ready: true, error: null, outstanding: 2 });
    });

    it('does not wait on a start Rust refused', async () => {
      missing.mockReturnValue(['a1', 'a2']);
      startsWith(FfiStartOutcome.Held);

      const { result } = await renderSync(['a1', 'a2']);
      await act(async () => {});

      expect(result.current).toMatchObject({ ready: true, error: null, outstanding: 2 });
      expect(mockListeners.get('timeStreamsStored')?.size ?? 0).toBe(0);
    });

    vaultIt('treats an engine that is not open yet as nothing fetched', async () => {
      missing.mockReturnValue(['a1']);
      startsWith(FfiStartOutcome.NotReady);

      const { result } = await renderSync(['a1']);
      await act(async () => {});

      expect(result.current).toMatchObject({ ready: true, outstanding: 1 });
    });

    it('waits on a fetch of the same streams already running', async () => {
      missing.mockReturnValue(['a1']);
      startsWith(FfiStartOutcome.Busy);

      const { result } = await renderSync(['a1']);
      await act(async () => {});
      expect(result.current.ready).toBe(false);

      await announce(['a1']);
      await act(async () => {});

      expect(result.current).toMatchObject({ ready: true, outstanding: 0 });
    });

    it('asks again for what is missing when the network comes back', async () => {
      missing.mockReturnValue(['a1', 'a2']);
      startsWith(FfiStartOutcome.Held);
      mockIsOnline = false;

      const { result, rerender } = await renderSync(['a1', 'a2']);
      await act(async () => {});
      expect(syncTimeStreams).toHaveBeenCalledTimes(1);

      startsWith(FfiStartOutcome.Started);
      mockIsOnline = true;
      await rerender({});
      await act(async () => {});

      expect(syncTimeStreams).toHaveBeenCalledTimes(2);
      expect(result.current.ready).toBe(false);
      await announce(['a1', 'a2']);
      await act(async () => {});
      expect(result.current).toMatchObject({ ready: true, outstanding: 0 });
    });

    vaultIt('asks for nothing on reconnect once every stream has landed', async () => {
      missing.mockReturnValue(['a1']);
      mockIsOnline = false;

      const { rerender } = await renderSync(['a1']);
      await act(async () => {});
      await announce(['a1']);
      await act(async () => {});

      mockIsOnline = true;
      await rerender({});
      await act(async () => {});

      expect(syncTimeStreams).toHaveBeenCalledTimes(1);
    });

    vaultIt('asks again on retry', async () => {
      missing.mockReturnValue(['a1']);
      startsWith(FfiStartOutcome.Held);

      const { result } = await renderSync(['a1']);
      await act(async () => {});
      expect(result.current.outstanding).toBe(1);

      await act(() => result.current.refetch());
      await act(async () => {});

      expect(syncTimeStreams).toHaveBeenCalledTimes(2);
    });
  });

  /// Scenario: the caller hands over the gap its screen read when it loaded, and
  /// that list is not re-read as streams land. Three of five arrive before the
  /// deadline, so a retry with the same list asks again for three already stored.
  /// Rust skips those, never announces them, and the retry reports them missing.
  ///
  /// Expected behaviour: a retry reads the gap afresh and waits only on what is
  /// still missing, while a new activity set takes the caller's list again.

  describe('a retry after some streams landed', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];

    beforeEach(() => {
      jest.clearAllMocks();
      mockListeners.clear();
      missing.mockReturnValue([]);
      startsWith(FfiStartOutcome.Started);
      mockIsOnline = true;
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('waits only on the streams still missing, not the list it was handed', async () => {
      jest.useFakeTimers();
      const { result } = await renderSync(ids, ids);
      await act(async () => {});
      await announce(['a', 'b', 'c']);
      await act(async () => {
        jest.advanceTimersByTime(30_001);
      });
      expect(result.current).toMatchObject({ ready: true, outstanding: 2 });

      missing.mockReturnValue(['d', 'e']);
      await act(() => result.current.refetch());
      await act(async () => {});
      expect(syncTimeStreams).toHaveBeenLastCalledWith(['d', 'e']);

      await announce(['d', 'e']);
      await act(async () => {});

      expect(result.current).toMatchObject({ ready: true, outstanding: 0 });
    });

    vaultIt('settles at once on retry when every stream has landed since', async () => {
      startsWith(FfiStartOutcome.Held);
      const { result } = await renderSync(ids, ids);
      await act(async () => {});
      expect(result.current.outstanding).toBe(5);

      missing.mockReturnValue([]);
      await act(() => result.current.refetch());
      await act(async () => {});

      expect(syncTimeStreams).toHaveBeenCalledTimes(1);
      expect(result.current).toMatchObject({ ready: true, outstanding: 0 });
    });

    it('takes the caller list again for a new activity set after a retry', async () => {
      startsWith(FfiStartOutcome.Held);
      const { result, rerender } = await renderHook(
        ({ all, known }: { all: string[]; known: string[] }) =>
          useSectionTimeStreamSync(all, known),
        { initialProps: { all: ['a'], known: ['a'] } }
      );
      await act(async () => {});
      await act(() => result.current.refetch());
      await act(async () => {});
      const readsBefore = missing.mock.calls.length;

      await rerender({ all: ['x', 'y'], known: ['y'] });
      await act(async () => {});

      expect(missing).toHaveBeenCalledTimes(readsBefore);
      expect(syncTimeStreams).toHaveBeenLastCalledWith(['y']);
    });
  });

  describe('a wait the caller has moved on from', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockListeners.clear();
      missing.mockReturnValue([]);
      startsWith(FfiStartOutcome.Started);
    });

    /// Scenario: switching sections quickly leaves the previous wait running.
    /// Nothing aborted it, so the older one settled against the new section's
    /// half-populated cache and flipped `ready` true early, and it lived on for
    /// the full thirty-second timeout past unmount.
    ///
    /// Expected behaviour: starting a new wait ends the one before it.
    it('does not flip the new wait ready when the old one settles', async () => {
      missing.mockReturnValue(['old']);
      const { result, rerender } = await renderHook(
        ({ ids }: { ids: string[] }) => useSectionTimeStreamSync(ids),
        { initialProps: { ids: ['old'] } }
      );
      await act(async () => {});
      expect(syncTimeStreams).toHaveBeenCalledWith(['old']);

      missing.mockReturnValue(['new']);
      await rerender({ ids: ['new'] });
      await act(async () => {});
      expect(result.current.ready).toBe(false);

      // The stream the first section was waiting on lands late.
      await announce(['old']);
      await act(async () => {});

      expect(result.current.ready).toBe(false);
    });

    it('is ready once the stream the current wait asked for lands', async () => {
      missing.mockReturnValue(['old']);
      const { result, rerender } = await renderHook(
        ({ ids }: { ids: string[] }) => useSectionTimeStreamSync(ids),
        { initialProps: { ids: ['old'] } }
      );
      await act(async () => {});

      missing.mockReturnValue(['new']);
      await rerender({ ids: ['new'] });
      await act(async () => {});

      await announce(['new']);
      await waitFor(() => expect(result.current.ready).toBe(true));
    });

    /// A wait that outlives its component keeps a subscription and a thirty
    /// second timer for nothing.
    it('drops its subscription when the component goes away', async () => {
      missing.mockReturnValue(['a1']);
      const { unmount } = await renderSync(['a1']);
      await act(async () => {});
      expect(mockListeners.get('timeStreamsStored')?.size).toBe(1);

      await unmount();
      await act(async () => {});

      expect(mockListeners.get('timeStreamsStored')?.size ?? 0).toBe(0);
    });
  });

  /// Scenario: the engine's reader pool refuses while a section card mounts, so
  /// the read of the missing streams or the request for them throws.
  ///
  /// Expected behaviour: the throw settles the hook into a failed state, with the
  /// error set, every requested activity counted outstanding and `ready` true, so
  /// the card shows a retry rather than a spinner that never ends.

  describe('an engine read that throws', () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);

    beforeEach(() => {
      jest.clearAllMocks();
      mockListeners.clear();
      missing.mockReturnValue([]);
      startsWith(FfiStartOutcome.Started);
      mockIsOnline = true;
      rejections.length = 0;
      process.on('unhandledRejection', onRejection);
    });

    afterEach(() => {
      process.off('unhandledRejection', onRejection);
    });

    /** Unhandled rejections are reported on a later macrotask. */
    async function settleRejections() {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    it('settles failed when reading the missing streams throws', async () => {
      missing.mockImplementation(() => {
        throw { tag: 'Database', message: 'reader pool refused' };
      });

      const { result } = await renderSync(['a1', 'a2']);
      await settleRejections();

      expect(rejections).toEqual([]);
      expect(result.current.ready).toBe(true);
      expect(result.current.error).not.toBeNull();
      expect(result.current.outstanding).toBe(2);
      expect(result.current.isFetching).toBe(false);
      expect(syncTimeStreams).not.toHaveBeenCalled();
    });

    it('settles failed when the request for the streams throws', async () => {
      missing.mockReturnValue(['a1']);
      syncTimeStreams.mockImplementation(() => {
        throw { tag: 'Database', message: 'writer refused' };
      });

      const { result } = await renderSync(['a1', 'a2']);
      await settleRejections();

      expect(rejections).toEqual([]);
      expect(result.current.ready).toBe(true);
      expect(result.current.error).not.toBeNull();
      expect(result.current.outstanding).toBe(1);
      expect(result.current.isFetching).toBe(false);
    });

    it('clears the failure when a retry succeeds', async () => {
      missing.mockImplementationOnce(() => {
        throw { tag: 'Database', message: 'reader pool refused' };
      });

      const { result } = await renderSync(['a1']);
      await settleRejections();
      expect(result.current.error).not.toBeNull();

      await act(() => result.current.refetch());
      await act(async () => {});

      expect(result.current).toMatchObject({ ready: true, error: null, outstanding: 0 });
    });
  });
});

vaultDescribe('titlesThroughSharedHeaders', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the explanation card and the section lap list drew their titles
   * from a hand-spread type role.
   * Expected behaviour: each title is the shared header's heading, at its type
   * size, found by the header role.
   */

  it('titles the explanation card through the card header', async () => {
    const { getByRole } = await render(
      <ExplanationCard title="Tide tables" rows={[{ key: 'a', text: 'Water rises' }]} />
    );
    const heading = getByRole('header');
    expect(heading.props.children).toBe('Tide tables');
    expect(StyleSheet.flatten(heading.props.style).fontSize).toBe(typography.cardTitle.fontSize);
  });

  it('titles the lap list through the card header with its controls beside it', async () => {
    const { getByTestId, getByRole } = await render(
      <SectionLapList
        isDark={false}
        records={[lappedRecord]}
        onExcludeLap={jest.fn()}
        onIncludeLap={jest.fn()}
      />
    );
    const heading = getByRole('header');
    expect(heading.props.children).toBe('sections.laps');
    expect(StyleSheet.flatten(heading.props.style).fontSize).toBe(typography.cardTitle.fontSize);
    expect(getByTestId('section-lap-header')).toContainElement(getByTestId('section-lap-edit'));
  });
});
