/**
 * Scenario: the summary's 3M and 6M ranges start on the first of a calendar
 * month, two and five months back, so they cover 61 to 184 days depending on
 * the date. Every other period picker uses the same 3M and 6M labels for a
 * trailing span of 90 and 180 days, and the summary shows no dates at all.
 *
 * Expected behaviour: the summary names both windows the engine compared by
 * their dates, and no chip or heading on a calendar range reads as a trailing
 * period.
 */

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from 'i18next';
import React from 'react';
import { RangeCoverage } from 'veloqrs';

import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { formatFullDate } from '@/shared/format/format';
import { getEngine } from '@/shared/native/engine';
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
const STATS = { count: 3, totalDuration: 7200, totalDistance: 60000, totalTss: 90 };

/** The windows the engine answers for 17 June 2026 at noon. */
const WINDOWS = {
  '3m': {
    current: [new Date(2026, 3, 1), new Date(2026, 5, 17, 12)],
    previous: [new Date(2026, 0, 1), new Date(2026, 2, 19, 12)],
  },
  '6m': {
    current: [new Date(2026, 0, 1), new Date(2026, 5, 17, 12)],
    previous: [new Date(2025, 6, 1), new Date(2025, 11, 15, 12)],
  },
} as const;

const range = ([start, end]: readonly [Date, Date]) => ({
  startTs: wallSeconds(start),
  endTs: wallSeconds(end),
});

const engine = {
  getFitnessScreenData: fitnessScreenRead({
    comparisons: (now) => {
      const of = (w: (typeof WINDOWS)['3m' | '6m']) =>
        summaryComparison(now, {
          current: range(w.current),
          previous: range(w.previous),
          currentStats: STATS,
          previousStats: STATS,
        });
      return { threeMonths: of(WINDOWS['3m']), sixMonths: of(WINDOWS['6m']) };
    },
  }),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  subscribe: jest.fn(() => () => {}),
};

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

/** Every label the shared period vocabulary shows, short and long, lower-cased. */
function trailingPeriodTexts(): Set<string> {
  const keys = [
    ...Object.values(PERIOD_LABEL_KEYS.short),
    ...Object.values(PERIOD_LABEL_KEYS.long),
  ];
  return new Set(keys.map((key) => t(key).toLowerCase()));
}

function rangeText(start: Date, end: Date): string {
  return t('stats.calendarRange', { start: formatFullDate(start), end: formatFullDate(end) });
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
  // Local noon, so the date is the 17th in every zone.
  jest.setSystemTime(new Date(2026, 5, 17, 12));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
    engine as unknown as ReturnType<typeof getEngine>
  );
});

describe('WeeklySummary calendar windows', () => {
  it.each(['3m', '6m'] as const)(
    'shows the dates of both %s windows it compares',
    async (range) => {
      const view = await render(
        <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
        { wrapper }
      );

      await fireEvent.press(view.getByTestId(`weekly-summary-range-${range}`));

      const windows = WINDOWS[range];
      await waitFor(() =>
        expect(view.getByTestId('weekly-summary-previous-range')).toHaveTextContent(
          rangeText(windows.previous[0], windows.previous[1])
        )
      );
      expect(view.getByTestId('weekly-summary-header-subtitle')).toHaveTextContent(
        rangeText(windows.current[0], windows.current[1])
      );
    }
  );

  vaultIt.each(['3m', '6m'] as const)(
    'labels the %s chip and heading apart from every trailing period',
    async (range) => {
      const view = await render(
        <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
        { wrapper }
      );

      await fireEvent.press(view.getByTestId(`weekly-summary-range-${range}`));

      const trailing = trailingPeriodTexts();
      const heading = await waitFor(() => view.getByTestId('weekly-summary-header-title'));
      const chip = view.getByTestId(`weekly-summary-range-${range}`);
      const texts = [String(heading.props.children), chip.props.accessibilityLabel].map((text) =>
        String(text).toLowerCase()
      );
      for (const text of texts) {
        expect(trailing).not.toContain(text);
        expect(text).not.toMatch(/^last /);
      }
    }
  );

  vaultIt('prints the week once, in its title, with no subtitle repeating it', async () => {
    const view = await render(
      <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
      { wrapper }
    );

    await waitFor(() =>
      expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(/\(15–21 Jun\)$/)
    );
    expect(view.queryByTestId('weekly-summary-header-subtitle')).toBeNull();
  });

  it('names the week in the app language, day first in en-AU', async () => {
    await changeLanguage('en-AU');
    try {
      const view = await render(
        <WithScreenRead>{(training) => <WeeklySummary training={training} />}</WithScreenRead>,
        { wrapper }
      );

      expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(
        /#25 \(15–21 June\)$/
      );
    } finally {
      await changeLanguage('en-GB');
    }
  });
});
