import { act, renderHook } from '@testing-library/react-native';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { useInsights } from '@/features/insights/hooks/useInsights';
import {
  computeInsightsFromData,
  fetchInsightsDataFromEngine,
} from '@/features/insights/lib/computeInsightsData';
import type { Insight } from '@/features/insights/types';
import { computeInsightFingerprint, useInsightsStore } from '@/features/insights/store';
import { getEngine } from '@/shared/native/engine';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
  ])
);

let mockHasWellnessSource = true;
let mockWellnessRows: { id: string; ctl: number; atl: number; hrv: number }[] = [];

jest.mock('@/features/wellness', () => ({
  useHasWellnessSource: () => mockHasWellnessSource,
  useWellness: () => ({ data: mockWellnessRows }),
}));

let mockIsMetric = true;

jest.mock('@/shared/app/useMetricSystem', () => ({
  useMetricSystem: () => mockIsMetric,
}));

jest.mock('@/features/insights/lib/computeInsightsData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/lib/computeInsightsData',
    [
      () => ({
        fetchInsightsDataFromEngine: jest.fn(),
        computeInsightsFromData: jest.fn(() => ({ insights: [], failed: false })),
      }),
      () => ({
        fetchInsightsDataFromEngine: jest.fn(),
        computeInsightsFromData: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/insights/lib/insightFingerprint', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/lib/insightFingerprint',
    [
      () => jest.requireActual('@/features/insights/lib/insightFingerprint'),
      () => ({
        readInsightFingerprint: jest.fn(async () => ''),
        writeInsightFingerprint: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const mockFetch = fetchInsightsDataFromEngine as jest.MockedFunction<
  typeof fetchInsightsDataFromEngine
>;

const mockCompute = computeInsightsFromData as jest.MockedFunction<typeof computeInsightsFromData>;

/** A weekly card with a constant id, as the generator gives it, and figures that move with the data. */
function weeklyCard(hours: number, isMetric = true): Insight {
  return {
    id: 'period_comparison-volume',
    line: `${hours} ${isMetric ? 'h' : 'hr'}`,
  } as unknown as Insight;
}

let idle: IdleScheduler;

let announce: (() => void)[] = [];

const engineInsightsSingleCompute = {
  subscribe: jest.fn((_event: string, cb: () => void) => {
    announce.push(cb);
    return () => {};
  }),
};

function runInteractions() {
  idle.flush();
}

afterAll(settleVariants);

describe('useInsights', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/insights/lib/computeInsightsData', 0);
    useVariant('@/features/insights/lib/insightFingerprint', 0);
  });

  /**
   * Scenario: the Insights tab's first visit lands while the launch is still
   * announcing activities and sections. Each announcement re-ran the whole
   * insights read, and two of them half a second apart cost 70 ms each under the
   * engine lock, on the thread drawing the tab the athlete just opened.
   * Expected behaviour: the visit reads once, and a burst of announcements
   * behind it collapses into one further read rather than one apiece.
   */

  /** Engine announcements, held so the test can fire them like the engine does. */

  describe('the engine read on the insights tab', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
      announce = [];
      mockGetEngine.mockReturnValue(
        engineInsightsSingleCompute as unknown as ReturnType<typeof getEngine>
      );
      mockFetch.mockReturnValue({
        insightsData: {
          sportTypes: [],
        },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      idle = stubIdleScheduler('queued');
    });

    afterEach(() => {
      idle.restore();
      jest.useRealTimers();
      mockHasWellnessSource = true;
    });

    /**
     * Scenario: the HRV trend the read carried was worked out from Garmin's
     * readings, while the library's first wellness source is another.
     *
     * Expected behaviour: the hook hands the trend's own sources to the screen
     * so the about text can name them, and none when the read has no trend.
     */
    it('carries the sources of the HRV trend it read', async () => {
      mockFetch.mockReturnValue({
        insightsData: { sportTypes: [], hrvTrend: { sources: ['Garmin'] } },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      const hook = await renderHook(() => useInsights());
      await act(() => idle.flush());
      expect(hook.result.current.hrvSources).toEqual(['Garmin']);
    });

    it('carries no HRV sources when the read has no trend', async () => {
      const hook = await renderHook(() => useInsights());
      await act(() => idle.flush());
      expect(hook.result.current.hrvSources).toBeUndefined();
    });
  });

  describe('the insights read on a tab visit', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
      announce = [];
      mockGetEngine.mockReturnValue(
        engineInsightsSingleCompute as unknown as ReturnType<typeof getEngine>
      );
      mockFetch.mockReturnValue({
        insightsData: { sportTypes: [] },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      idle = stubIdleScheduler('queued');
    });

    afterEach(() => {
      idle.restore();
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('collapses a burst of announcements into one further read', async () => {
      await renderHook(() => useInsights());
      await act(() => runInteractions());
      expect(mockFetch).toHaveBeenCalledTimes(1);

      for (let i = 0; i < 4; i += 1) {
        await act(() => {
          announce[0]?.();
          jest.advanceTimersByTime(120);
        });
        await act(() => runInteractions());
      }
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('reports a thrown engine read as failed and recovers on retry', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mockFetch.mockImplementationOnce(() => {
        throw new Error('database is locked');
      });
      const { result } = await renderHook(() => useInsights());
      await act(() => runInteractions());

      expect(result.current.failed).toBe(true);
      expect(result.current.insights).toEqual([]);

      await act(() => result.current.retry());
      await act(() => runInteractions());

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(result.current.failed).toBe(false);
    });
  });

  describe('the figures of a card already on the tab', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
      announce = [];
      mockIsMetric = true;
      mockWellnessRows = [];
      mockGetEngine.mockReturnValue(
        engineInsightsSingleCompute as unknown as ReturnType<typeof getEngine>
      );
      mockFetch.mockReturnValue({
        insightsData: { sportTypes: [], weeklyHours: 4 },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      mockCompute.mockImplementation((data, _t, isMetric) => {
        const weeklyHours = (data as unknown as { weeklyHours: number }).weeklyHours;
        return { insights: [weeklyCard(weeklyHours, isMetric)], failed: false } as ReturnType<
          typeof computeInsightsFromData
        >;
      });
      idle = stubIdleScheduler('queued');
    });

    afterEach(() => {
      idle.restore();
      jest.useRealTimers();
      mockCompute.mockImplementation(() => ({ insights: [], failed: false }));
    });

    /**
     * Scenario: the Insights tab stays mounted while the athlete records a
     * two-hour activity. The sync announces `activities`, the same weekly card
     * qualifies under the same id, and its figures change.
     * Expected behaviour: the card on the tab shows the new figures, not the
     * ones it had before the sync.
     */
    it('shows the new figures when a card keeps its id', async () => {
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      expect(hook.result.current.insights[0]?.line).toBe('4 h');

      mockFetch.mockReturnValue({
        insightsData: { sportTypes: [], weeklyHours: 6 },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      await act(() => {
        announce[0]?.();
      });
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(hook.result.current.insights[0]?.line).toBe('6 h');
    });

    /**
     * Scenario: a heart rate claim comes from the generator flagged new, the
     * athlete opens Insights and it is marked seen, and the engine still calls the
     * claim new on the next read.
     * Expected behaviour: the card comes back not new once its fingerprint is seen.
     */
    it('clears the generator flag on a card whose fingerprint was seen', async () => {
      mockCompute.mockImplementation(
        () =>
          ({
            insights: [{ id: 'efficiency_trend-s1', isNew: true } as unknown as Insight],
            failed: false,
          }) as ReturnType<typeof computeInsightsFromData>
      );
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      expect(hook.result.current.insights[0]?.isNew).toBe(true);

      await act(() => {
        hook.result.current.markAsSeen();
      });
      await act(() => {
        announce[0]?.();
      });
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(hook.result.current.insights[0]?.isNew).toBe(false);
    });

    /**
     * Scenario: the athlete switches the unit system while the tab is open.
     * The same card id is still on the list, with the same qualifying data.
     * Expected behaviour: the card is drawn in the new units.
     */
    it('shows the new units when the unit system changes', async () => {
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      expect(hook.result.current.insights[0]?.line).toBe('4 h');

      mockIsMetric = false;
      await act(() => hook.rerender({}));
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(hook.result.current.insights[0]?.line).toBe('4 hr');
    });

    /**
     * Scenario: a sync corrects an HRV reading several days back in the
     * wellness window. The newest day, the row count and its figures are
     * unchanged, so the latest-day key does not move.
     * Expected behaviour: the insights read runs again, since a day in the
     * window changed.
     */
    it('reads again when an earlier day in the wellness window is corrected', async () => {
      mockWellnessRows = [
        { id: '2026-12-18', ctl: 50, atl: 40, hrv: 60 },
        { id: '2026-12-19', ctl: 52, atl: 41, hrv: 55 },
        { id: '2026-12-20', ctl: 53, atl: 42, hrv: 58 },
      ];
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      expect(mockFetch).toHaveBeenCalledTimes(1);

      mockWellnessRows = [
        { id: '2026-12-18', ctl: 50, atl: 40, hrv: 60 },
        { id: '2026-12-19', ctl: 52, atl: 41, hrv: 61 },
        { id: '2026-12-20', ctl: 53, atl: 42, hrv: 58 },
      ];
      await act(() => hook.rerender({}));
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('the seen mark on the Insights tab', () => {
    const hrvCard = { id: 'hrv_trend', line: 'HRV steady' } as unknown as Insight;
    const recordCard = { id: 'section_pr-sec-1', line: 'Record' } as unknown as Insight;
    let cards: Insight[] = [];

    beforeEach(() => {
      jest.useFakeTimers();
      jest.clearAllMocks();
      announce = [];
      mockIsMetric = true;
      mockWellnessRows = [];
      useInsightsStore.setState({ lastSeenFingerprint: '', hasNewInsights: false });
      mockGetEngine.mockReturnValue(
        engineInsightsSingleCompute as unknown as ReturnType<typeof getEngine>
      );
      mockFetch.mockReturnValue({
        insightsData: { sportTypes: [] },
      } as unknown as ReturnType<typeof fetchInsightsDataFromEngine>);
      mockCompute.mockImplementation(
        () => ({ insights: cards, failed: false }) as ReturnType<typeof computeInsightsFromData>
      );
      idle = stubIdleScheduler('queued');
    });

    afterEach(() => {
      idle.restore();
      jest.useRealTimers();
      mockCompute.mockImplementation(() => ({ insights: [], failed: false }));
    });

    /**
     * Scenario: the Insights screen's focus effect marks the list seen. It
     * depended on the mark, and the mark changed with every list, so the effect
     * ran again on each recompute while the tab was still focused.
     * Expected behaviour: the mark keeps one identity while the list changes.
     */
    it('keeps one markAsSeen while the list changes, so a focus effect on it runs once', async () => {
      cards = [hrvCard];
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      const first = hook.result.current.markAsSeen;

      cards = [hrvCard, recordCard];
      await act(() => {
        announce[0]?.();
      });
      await act(() => {
        jest.advanceTimersByTime(2000);
      });
      await act(() => runInteractions());

      expect(hook.result.current.insights).toHaveLength(2);
      expect(hook.result.current.markAsSeen).toBe(first);
    });

    /**
     * Scenario: the tab is opened before its first compute has landed, so the
     * list is still empty and no library has been read.
     * Expected behaviour: the mark writes nothing, so the stored fingerprint
     * stays as the athlete left it and no card turns new.
     */
    it('writes no fingerprint for a list that has not been computed', async () => {
      useInsightsStore.setState({ lastSeenFingerprint: 'hrv_trend' });
      cards = [hrvCard];
      const hook = await renderHook(() => useInsights());

      await act(() => {
        hook.result.current.markAsSeen();
      });

      expect(useInsightsStore.getState().lastSeenFingerprint).toBe('hrv_trend');
    });

    /**
     * Scenario: the athlete last saw the HRV card. A sync adds a section record
     * card and they open the tab, so the record row is drawn as new.
     * Expected behaviour: the record row stays new while the tab shows it, and
     * marking the list seen stores the list the tab shows, the record included.
     */
    it('keeps the record row new until the list is marked seen, then stores the list shown', async () => {
      useInsightsStore.setState({
        lastSeenFingerprint: computeInsightFingerprint([hrvCard]),
      });
      cards = [hrvCard, recordCard];
      const hook = await renderHook(() => useInsights());
      await act(() => runInteractions());
      const isNewRecord = () =>
        hook.result.current.insights.find((i) => i.id === recordCard.id)?.isNew;

      expect(isNewRecord()).toBe(true);
      await act(() => hook.rerender({}));
      expect(isNewRecord()).toBe(true);

      await act(() => {
        hook.result.current.markAsSeen();
      });
      await act(() => hook.rerender({}));

      expect(useInsightsStore.getState().lastSeenFingerprint).toBe(
        computeInsightFingerprint([hrvCard, recordCard])
      );
      expect(isNewRecord()).toBe(false);
    });
  });
});
