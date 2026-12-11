// Mock split: react-i18next returns keys, where the main file initialises real i18n
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { RangeCoverage } from 'veloqrs';

import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import { getEngine } from '@/shared/native/engine';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';
import { summaryComparison, fitnessScreenRead, wallSeconds } from '../__shared__/fitnessScreenRead';
import { WithScreenRead } from '../__shared__/withScreenRead';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

let client: QueryClient;

function wrapperWith(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

function useEngine(engine: object) {
  (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
    engine as unknown as ReturnType<typeof getEngine>
  );
}

const renderSummary = () =>
  render(<WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>, {
    wrapper,
  });

beforeEach(() => {
  jest.clearAllMocks();
  jest.setSystemTime(new Date(2026, 5, 17, 12));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('WeeklySummary period picker', () => {
  /**
   * Scenario: the weekly summary drew its window choice by hand, once in its
   * empty state and once beside the totals, each time as a row of chips of its
   * own, so the two states could drift apart.
   *
   * Expected behaviour: one period picker holds the window choice in both states,
   * and each segment is a tab, so the choice reads the same on the card whatever
   * the window holds.
   */
  const STATS = { count: 3, totalDuration: 7200, totalDistance: 60000, totalTss: 90 };
  const NONE = { count: 0, totalDuration: 0, totalDistance: 0, totalTss: 0 };

  const range = (start: Date, end: Date) => ({
    startTs: wallSeconds(start),
    endTs: wallSeconds(end),
  });

  /** An engine read whose current window holds the given totals. */
  function engineHolding(currentStats: typeof STATS) {
    const of = (now: number) =>
      summaryComparison(now, {
        current: range(new Date(2026, 3, 1), new Date(2026, 5, 17, 12)),
        previous: range(new Date(2026, 0, 1), new Date(2026, 2, 19, 12)),
        currentStats,
        previousStats: STATS,
        currentCoverage: RangeCoverage.Loaded,
      });
    return {
      getFitnessScreenData: fitnessScreenRead({
        comparisons: (now) => ({ threeMonths: of(now), sixMonths: of(now) }),
      }),
      rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
      subscribe: jest.fn(() => () => {}),
    };
  }

  vaultIt.each([
    ['holds activities', STATS],
    ['holds none', NONE],
  ])('draws one period picker when the window %s', async (_, currentStats) => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineHolding(currentStats) as unknown as ReturnType<typeof getEngine>
    );

    const view = await render(
      <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
      { wrapper: wrapperWith(client) }
    );

    const pickers = view.UNSAFE_getAllByType(SegmentedSwitch);
    expect(pickers).toHaveLength(1);
    expect(pickers[0]?.props.testID).toBe('weekly-summary-range');
    expect(view.getByTestId('weekly-summary-range-month').props.accessibilityRole).toBe('tab');
  });

  vaultIt('offers the week, month, three and six months, with no year segment', async () => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineHolding(STATS) as unknown as ReturnType<typeof getEngine>
    );

    const view = await render(
      <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
      { wrapper: wrapperWith(client) }
    );

    for (const range of ['week', 'month', '3m', '6m']) {
      expect(view.getByTestId(`weekly-summary-range-${range}`)).toBeTruthy();
    }
    expect(view.queryByTestId('weekly-summary-range-year')).toBeNull();
  });
});

describe('WeeklySummary read failure', () => {
  /**
   * Scenario: the engine throws while the fitness tab's weekly summary reads
   * its totals.
   *
   * Expected behaviour: the card shows the engine failure line and a Retry in
   * place of "no activities in this period", and Retry reads again.
   */
  const engine = {
    getFitnessScreenData: jest.fn(() => {
      throw { tag: 'Database', inner: { msg: 'disk' } };
    }),
    rangeCoverage: jest.fn(() => 0),
    subscribe: jest.fn(() => () => {}),
  };

  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (getEngine as jest.Mock).mockReturnValue(engine);
  });

  vaultIt('shows the failure line and Retry, not the empty state, for a thrown read', async () => {
    const view = await render(
      <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
      { wrapper: wrapperWith(client) }
    );
    await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

    await waitFor(() => expect(view.getByTestId('weekly-summary-failed')).toBeTruthy());
    expect(view.getByText('engine.failure.database')).toBeTruthy();
    expect(view.queryByTestId('weekly-summary-empty')).toBeNull();

    const calls = engine.getFitnessScreenData.mock.calls.length;
    await fireEvent.press(view.getByText('common.retry'));
    await waitFor(() =>
      expect(engine.getFitnessScreenData.mock.calls.length).toBeGreaterThan(calls)
    );
  });
});
describe('WeeklySummary over a range never downloaded', () => {
  /**
   * Scenario: an account with years of rides on a device that has downloaded
   * ninety days. The summary on `month` or `6m` totals what is held and, for a
   * period the device never pulled, says there were no activities in it.
   *
   * Expected behaviour: the engine's comparison carries each period's census
   * answer, and the card reads no census of its own. A period never downloaded
   * says so in place of the empty state, and a period partly downloaded, or
   * compared against one, carries a quiet line under the totals.
   */

  /** Totals for any window: three activities, or none. */
  function totals(count: number) {
    return {
      count,
      totalDuration: count * 3600,
      totalDistance: count * 20000,
      totalTss: count * 40,
    };
  }

  /** The windows the engine answers for Wednesday 17 June 2026 at noon. */
  const NOON = new Date(2026, 5, 17, 12);
  const WINDOWS = {
    week: [new Date(2026, 5, 15), new Date(2026, 5, 8), new Date(2026, 5, 10, 12)],
    month: [new Date(2026, 5, 1), new Date(2026, 4, 1), new Date(2026, 4, 17, 12)],
    sixMonths: [new Date(2026, 0, 1), new Date(2025, 6, 1), new Date(2025, 11, 17, 12)],
  } as const;

  /** How many activities every window the read answers holds. */
  let held = 3;

  /** The census answer for the period starting on each local day, `YYYY-MM-DD`. */
  let coverage: Record<string, RangeCoverage> = {};

  const day = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const coverageOf = (start: Date) => coverage[day(start)] ?? RangeCoverage.Loaded;

  const engine = {
    getFitnessScreenData: fitnessScreenRead({
      comparisons: (now) => {
        const of = ([currentStart, previousStart, previousEnd]: readonly [Date, Date, Date]) =>
          summaryComparison(now, {
            current: { startTs: wallSeconds(currentStart), endTs: wallSeconds(NOON) },
            previous: { startTs: wallSeconds(previousStart), endTs: wallSeconds(previousEnd) },
            currentStats: totals(held),
            previousStats: totals(held),
            currentCoverage: coverageOf(currentStart),
            previousCoverage: coverageOf(previousStart),
          });
        return {
          week: of(WINDOWS.week),
          month: of(WINDOWS.month),
          sixMonths: of(WINDOWS.sixMonths),
        };
      },
    }),
    rangeCoverage: jest.fn((_oldest: string, _newest: string) => RangeCoverage.Loaded),
    subscribe: jest.fn(() => () => {}),
  };

  function coverageBy(answers: Record<string, RangeCoverage>) {
    coverage = answers;
  }

  beforeEach(() => {
    // Local noon, so the date is the 17th in every zone; the suite's UTC instant is the 18th east of UTC+12.
    jest.setSystemTime(NOON);
    held = 3;
    coverage = {};
    useEngine(engine);
  });

  vaultIt('reads no census of its own, the comparison carrying both periods', async () => {
    coverageBy({ '2026-05-01': RangeCoverage.NotFetched });
    const view = await renderSummary();

    await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

    await waitFor(() => expect(view.getByTestId('weekly-summary-partial')).toBeTruthy());
    expect(engine.rangeCoverage).not.toHaveBeenCalled();
  });

  it('says a month never downloaded is not downloaded, not empty', async () => {
    held = 0;
    coverageBy({ '2026-06-01': RangeCoverage.NotFetched });

    const view = await renderSummary();
    await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

    await waitFor(() => expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy());
    expect(view.queryByText('stats.noActivitiesInPeriod')).toBeNull();
  });

  it('keeps the empty state for a month the census says is empty', async () => {
    held = 0;
    coverageBy({ '2026-06-01': RangeCoverage.Empty });

    const view = await renderSummary();
    await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

    await waitFor(() => expect(view.getByText('stats.noActivitiesInPeriod')).toBeTruthy());
    expect(view.queryByText('stats.rangeNotDownloaded')).toBeNull();
  });

  it('adds a quiet line when the six months are partly downloaded', async () => {
    coverageBy({ '2026-01-01': RangeCoverage.NotFetched });

    const view = await renderSummary();
    await fireEvent.press(view.getByTestId('weekly-summary-range-6m'));

    await waitFor(() => expect(view.getByTestId('weekly-summary-count')).toBeTruthy());
    expect(view.getByTestId('weekly-summary-partial')).toBeTruthy();
  });

  vaultIt('adds the quiet line when the period compared against is not downloaded', async () => {
    coverageBy({ '2025-07-01': RangeCoverage.NotFetched });

    const view = await renderSummary();
    await fireEvent.press(view.getByTestId('weekly-summary-range-6m'));

    await waitFor(() => expect(view.getByTestId('weekly-summary-count')).toBeTruthy());
    expect(view.getByTestId('weekly-summary-partial')).toBeTruthy();
  });

  vaultIt('carries no line when both periods are downloaded', async () => {
    const view = await renderSummary();
    await fireEvent.press(view.getByTestId('weekly-summary-range-6m'));

    await waitFor(() => expect(view.getByTestId('weekly-summary-count')).toBeTruthy());
    expect(view.queryByTestId('weekly-summary-partial')).toBeNull();
  });

  vaultIt('says a week never downloaded is not downloaded, not empty', async () => {
    held = 0;
    coverageBy({ '2026-06-15': RangeCoverage.NotFetched });

    const view = await renderSummary();

    await waitFor(() => expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy());
  });
});
