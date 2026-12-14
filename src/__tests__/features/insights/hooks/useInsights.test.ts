import { act, renderHook } from '@testing-library/react-native';
import { stubIdleScheduler, type IdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { useInsights } from '@/features/insights/hooks/useInsights';
import {
  computeInsightsFromData,
  fetchInsightsDataFromEngine,
} from '@/features/insights/lib/computeInsightsData';
import { getEngine } from '@/shared/native/engine';
import type { StalePrOpportunity } from 'veloqrs';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { generateSectionChangedInsights } from '@/features/insights/generators/sectionChanged';
import { useInsightsStore } from '@/features/insights/store';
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

jest.mock('@/features/wellness', () => ({
  useHasWellnessSource: () => mockHasWellnessSource,
  useWellness: () => ({ data: [] }),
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

async function announceOnce() {
  await act(() => {
    announce[0]?.();
  });
  await act(() => runInteractions());
}

const NOW = 1_760_000_000_000;

const t = (key: string) => key;

const OPPORTUNITY = {
  sectionId: 'climb',
  sectionName: 'The Climb',
  bestTimeSecs: 372,
  daysSinceLast: 40,
  traversalCount: 6,
  fitnessMetric: 'power',
  currentValue: 252,
  previousValue: 238,
  gainPercent: 6,
  unit: 'W',
  sportType: 'Ride',
} as unknown as StalePrOpportunity;

function generated() {
  return [
    ...generateStalePRInsights([OPPORTUNITY], t, NOW),
    ...generateSectionChangedInsights(
      [{ sectionId: 'flat', sectionName: 'Flat', kind: 'recut', at: NOW - 3_600_000 }],
      NOW,
      t
    ),
  ];
}

async function renderInsights() {
  const hook = await renderHook(() => useInsights());
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  return hook;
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

  describe('the form on the insights tab', () => {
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
          form: { formZone: 'fresh', formText: '+18', formAsPercent: false },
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
     * Scenario: a files-only library has no wellness source. Form is not a
     * wellness reading, so the tab still shows the form the engine read.
     *
     * Expected behaviour: the form the engine read is on the tab.
     */
    it('is on the tab with no wellness source', async () => {
      mockHasWellnessSource = false;
      const hook = await renderHook(() => useInsights());
      await act(() => idle.flush());

      expect(hook.result.current.form).toMatchObject({ zone: 'fresh', asPercent: false });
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

    vaultIt('reads once on the visit itself', async () => {
      await renderHook(() => useInsights());
      await act(() => runInteractions());

      expect(mockFetch).toHaveBeenCalledTimes(1);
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

    vaultIt('still reads again once the announcements settle', async () => {
      await renderHook(() => useInsights());
      await act(() => runInteractions());

      await announceOnce();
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
});

vaultDescribe('useInsights', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/insights/lib/computeInsightsData', 1);
    useVariant('@/features/insights/lib/insightFingerprint', 1);
  });

  /**
   * Scenario: one stale PR opportunity and one section the detector recut. The
   * athlete opens Insights, `markAsSeen` stores both ids, and the dot stayed on
   * both cards on every later visit because the generators set it themselves.
   *
   * Expected behaviour: the dot comes from the fingerprint diff alone, so a card
   * whose id is in the stored fingerprint has none, and one whose id is not has
   * one.
   */

  describe('the new dot on a stale PR and a section-changed card', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      (getEngine as jest.Mock).mockReturnValue({ subscribe: jest.fn(() => () => {}) });
      (fetchInsightsDataFromEngine as jest.Mock).mockReturnValue({
        insightsData: { sportTypes: [] },
      });
      (computeInsightsFromData as jest.Mock).mockImplementation(() => ({
        insights: generated(),
        failed: false,
      }));
      idle = stubIdleScheduler('immediate');
    });

    afterEach(() => {
      idle.restore();
      jest.useRealTimers();
      jest.restoreAllMocks();
      useInsightsStore.getState().reset();
    });

    it('is gone once the stored fingerprint holds the ids', async () => {
      const ids = generated().map((i) => i.id);
      useInsightsStore.setState({ lastSeenFingerprint: [...ids].sort().join('|') });

      const { result } = await renderInsights();

      expect(result.current.insights.map((i) => [i.id, i.isNew])).toEqual(
        ids.map((id) => [id, false])
      );
    });

    it('is there while the stored fingerprint does not hold them', async () => {
      useInsightsStore.setState({ lastSeenFingerprint: 'some_other_card' });

      const { result } = await renderInsights();

      expect(result.current.insights).toHaveLength(2);
      expect(result.current.insights.every((i) => i.isNew)).toBe(true);
    });
  });
});
