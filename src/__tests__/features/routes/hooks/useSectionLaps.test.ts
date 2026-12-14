import { Alert } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { useSectionLaps, hasPartialExclusion } from '@/features/routes/hooks/useSectionLaps';
import { useSectionLedger, type BundledLedger } from '@/features/routes/hooks/useSectionLedger';
import * as visibility from '../../../../../modules/veloqrs/src/delegates/sections/visibility';
import { getEngine } from '@/shared/native/engine';
import type { SectionPerformanceRecord } from '@/features/routes/hooks/useSectionPerformances';
import { informSectionWriteRefused } from '@/features/routes/lib/sectionWriteRefusal';

jest.mock('@/features/routes/lib/sectionWriteRefusal', () => ({
  informSectionWriteRefused: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).sections,
  })
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('@/features/routes/hooks/useEngine', () => ({
  useEngineSubscription: () => 0,
}));

const engine = {
  excludeSectionLap: jest.fn(() => true),
  includeSectionLap: jest.fn(() => true),
  runSectionBoundsEdit: jest.fn((): Promise<unknown[] | null> => Promise.resolve([])),
  unpinSection: jest.fn(() => true),
  // The real `useEngineRead` subscribes, so the stub answers that too.
  subscribe: () => () => {},
};

function record(
  activityId: string,
  starts: number[],
  excluded: number[] = []
): SectionPerformanceRecord {
  return {
    activityId,
    activityName: activityId,
    activityDate: new Date('2026-08-01'),
    laps: starts.map((s, i) => ({
      id: `${activityId}-${s}`,
      activityId,
      time: 100 + i,
      pace: 3,
      distance: 300,
      direction: 'same' as const,
      startIndex: s,
      endIndex: s + 30,
      avgHr: null,
      avgPower: null,
      excluded: excluded.includes(s),
    })),
    lapCount: starts.length,
    bestTime: 100,
    bestPace: 3,
    avgTime: 100,
    avgPace: 3,
    direction: 'same',
  } as SectionPerformanceRecord;
}

describe('sectionDetailBundleReads', () => {
  /**
   * Scenario: the section screen was built around one bundle call and grew back
   * to seven. Several of those reads are keyed on the section id alone, so they
   * belong in the bundle the screen already makes.
   *
   * Expected behaviour: given the bundle's values, each hook uses them and makes
   * no engine call of its own, and falls back to its own read when it has none.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    (getEngine as jest.Mock).mockReturnValue(engine);
  });

  describe('the excluded laps come from the screen read', () => {
    vaultIt('reads nothing of its own: the lap list carries each lap flagged', async () => {
      await renderHook(() => useSectionLaps('sec1'));

      expect(visibility).not.toHaveProperty('getExcludedSectionLaps');
    });
  });

  describe('the ledger comes from the bundle', () => {
    const bundled: BundledLedger = {
      history: [{ id: 1, at: '2026-01-01', kind: 'trim', details: null, geometryVersion: 2 }],
      geometryVersions: [
        { version: 1, createdAt: '2026-01-01', milestone: false, pinned: false },
        { version: 2, createdAt: '2026-02-01', milestone: true, pinned: true },
      ],
      pinnedVersion: 2,
    };

    it('uses the bundled ledger and reads nothing', async () => {
      const { result } = await renderHook(() => useSectionLedger('sec1', bundled));

      expect(result.current.pinnedVersion).toBe(2);
      expect(result.current.versions.map((v) => v.version)).toEqual([2, 1]);
    });

    vaultIt('reads nothing and is empty when the bundle carried none', async () => {
      const { result } = await renderHook(() => useSectionLedger('sec1'));

      expect(result.current.history).toEqual([]);
    });

    it('leaves the ledger to the re-read bundle after a revert or an unpin', async () => {
      const { result, rerender } = await renderHook(
        ({ ledger }: { ledger: typeof bundled }) => useSectionLedger('sec1', ledger),
        { initialProps: { ledger: bundled } }
      );

      await act(async () => {
        expect(await result.current.revert(1)).toBe(true);
      });
      expect(engine.runSectionBoundsEdit).toHaveBeenCalledWith({
        kind: 'revert',
        sectionId: 'sec1',
        version: 1,
      });
      await act(() => {
        expect(result.current.unpin()).toBe(true);
      });
      expect(engine.unpinSection).toHaveBeenCalledWith('sec1');

      await rerender({
        ledger: {
          ...bundled,
          pinnedVersion: null,
          geometryVersions: bundled.geometryVersions.map((v) => ({ ...v, pinned: false })),
        },
      });
      expect(result.current.pinnedVersion).toBeNull();
    });

    vaultIt('does not touch the engine for a revert it was not asked to make', async () => {
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      engine.runSectionBoundsEdit.mockResolvedValueOnce(null);
      const { result } = await renderHook(() => useSectionLedger('sec1', bundled));

      await act(async () => {
        expect(await result.current.revert(1)).toBe(false);
      });
      expect(result.current.pinnedVersion).toBe(2);
    });
  });
});

describe('useSectionLaps', () => {
  /** Laps as the screen read returns them, the excluded ones flagged. */

  describe('useSectionLaps', () => {
    it('moves one lap both ways by its junction key', async () => {
      const engine = {
        excludeSectionLap: jest.fn(() => true),
        includeSectionLap: jest.fn(() => true),
      };
      (getEngine as jest.Mock).mockReturnValue(engine);
      const { result } = await renderHook(() => useSectionLaps('sec1'));

      await act(() => result.current.excludeLap('a', 10));
      expect(engine.excludeSectionLap).toHaveBeenCalledWith('sec1', 'a', 10);

      await act(() => result.current.includeLap('a', 40));
      expect(engine.includeSectionLap).toHaveBeenCalledWith('sec1', 'a', 40);
    });

    it('informs once when the engine refuses a lap move, and not when it accepts', async () => {
      const refusing = {
        excludeSectionLap: jest.fn(() => false),
        includeSectionLap: jest.fn(() => false),
      };
      (getEngine as jest.Mock).mockReturnValue(refusing);
      const { result } = await renderHook(() => useSectionLaps('sec1'));

      await act(() => result.current.excludeLap('a', 10));
      expect(informSectionWriteRefused).toHaveBeenCalledTimes(1);
      await act(() => result.current.includeLap('a', 10));
      expect(informSectionWriteRefused).toHaveBeenCalledTimes(2);

      (informSectionWriteRefused as jest.Mock).mockClear();
      (getEngine as jest.Mock).mockReturnValue({
        excludeSectionLap: jest.fn(() => true),
        includeSectionLap: jest.fn(() => true),
      });
      await act(() => result.current.excludeLap('a', 10));
      expect(informSectionWriteRefused).not.toHaveBeenCalled();
    });

    vaultIt('does nothing without an engine', async () => {
      (getEngine as jest.Mock).mockReturnValue(null);
      const { result } = await renderHook(() => useSectionLaps('sec1'));
      expect(() => result.current.excludeLap('a', 10)).not.toThrow();
    });
  });

  describe('hasPartialExclusion', () => {
    it('is true only when some, not all, laps of a lapped activity are out', () => {
      expect(hasPartialExclusion([record('a', [10, 40, 70]), record('b', [5])])).toBe(false);
      expect(hasPartialExclusion([record('a', [10, 40, 70], [40]), record('b', [5])])).toBe(true);
      expect(hasPartialExclusion([record('a', [10, 40, 70], [10, 40, 70])])).toBe(false);
      expect(hasPartialExclusion([record('b', [5], [5])])).toBe(false);
    });

    vaultIt('sees a two-lap activity with one lap out', () => {
      expect(hasPartialExclusion([record('a', [10, 40], [40])])).toBe(true);
    });

    vaultIt('is false with no records', () => {
      expect(hasPartialExclusion([])).toBe(false);
    });
  });
});
