/**
 * Scenario: the weekly summary drew its window choice by hand, once in its
 * empty state and once beside the totals, each time as a row of chips of its
 * own, so the two states could drift apart.
 *
 * Expected behaviour: one period picker holds the window choice in both states,
 * and each segment is a tab, so the choice reads the same on the card whatever
 * the window holds.
 */

import { render } from '@testing-library/react-native';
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
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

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

function wrapperWith(client: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client }, children);
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.setSystemTime(new Date(2026, 5, 17, 12));
});

describe('WeeklySummary period picker', () => {
  it.each([
    ['holds activities', STATS],
    ['holds none', NONE],
  ])('draws one period picker when the window %s', async (_, currentStats) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

  it('offers the week, month, three and six months, with no year segment', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
