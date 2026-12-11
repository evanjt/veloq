import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from 'i18next';
import React from 'react';
import { RangeCoverage } from 'veloqrs';

import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { formatFullDate, formatLoad } from '@/shared/format/format';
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

let client: QueryClient;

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

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe('WeeklySummary engine-judged totals', () => {
  /**
   * Scenario: the Health tab's summary judged its own arrows over windows it
   * built from whole calendar days, while the home card's engine read ended last
   * week at the same hour as now. On a Wednesday morning the two disagreed on the
   * same week, one up and one down.
   *
   * Expected behaviour: the summary paints every range's totals and arrows from
   * the fitness screen read, as the engine judged them, and a tap between ranges
   * reads nothing more.
   */
  const stats = (count: number, hours: number, km: number, load: number) => ({
    count,
    totalDuration: hours * 3600,
    totalDistance: km * 1000,
    totalTss: load,
  });

  const engine = {
    getFitnessScreenData: fitnessScreenRead({
      comparisons: (now) => ({
        week: summaryComparison(now, {
          currentStats: stats(2, 1.5, 30, 80),
          previousStats: stats(2, 1, 30, 70),
          moves: {
            count: { glyph: '→' },
            duration: { glyph: '↑', percent: 50 },
            distance: { glyph: '→' },
            load: { glyph: '↑', percent: 14 },
          },
        }),
        sixMonths: summaryComparison(now, {
          currentStats: stats(40, 60, 900, 1234.6),
          previousStats: stats(50, 80, 1200, 3600),
          moves: { count: { glyph: '↓', percent: 20 } },
        }),
      }),
    }),
    rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
    subscribe: jest.fn(() => () => {}),
  };

  beforeEach(() => {
    useEngine(engine);
  });

  it('draws the week up when the engine judged it up, with its percentage', async () => {
    const view = await renderSummary();

    await waitFor(() => expect(view.getByTestId('weekly-summary-duration')).toBeTruthy());
    expect(view.getByTestId('weekly-summary-duration-delta')).toHaveTextContent('↑ 50%');
    expect(view.getByText('vs last week so far')).toBeTruthy();
    // A flat move is drawn with no percentage.
    expect(view.getByTestId('weekly-summary-count-delta')).toHaveTextContent('→', {
      exact: true,
    });
  });

  vaultIt(
    'asks the engine for the moment it reads, so last week ends at the same hour',
    async () => {
      await renderSummary();

      await waitFor(() => expect(engine.getFitnessScreenData).toHaveBeenCalled());
      const [, windows] = engine.getFitnessScreenData.mock.calls[0];
      const now = new Date();
      const wall = Date.UTC(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        now.getHours(),
        now.getMinutes(),
        now.getSeconds()
      );
      expect(Math.abs(windows.nowWallSeconds * 1000 - wall)).toBeLessThan(5_000);
    }
  );

  it('switches range from the one read rather than reading per range', async () => {
    const view = await renderSummary();
    await waitFor(() => expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1));

    await fireEvent.press(view.getByTestId('weekly-summary-range-6m'));

    await waitFor(() => expect(view.getByText('40')).toBeTruthy());
    expect(view.getByTestId('weekly-summary-count-delta')).toHaveTextContent('↓ 20%');
    // Load is printed as every load card prints it, grouped in the app locale.
    expect(view.getByTestId('weekly-summary-tss')).toHaveTextContent(formatLoad(1234.6), {
      exact: false,
    });
    expect(formatLoad(1234.6)).toBe('1,235');
    // Nothing the six months has no earlier total of is judged.
    expect(view.queryByTestId('weekly-summary-duration-delta')).toBeNull();
    expect(engine.getFitnessScreenData).toHaveBeenCalledTimes(1);
  });
});

describe('WeeklySummary trends for a screen reader', () => {
  /**
   * Scenario: the weekly summary draws an arrow and a percentage beside each
   * total, and a screen reader read the arrow as "up arrow" whatever it meant.
   *
   * Expected behaviour: each trend is named with its judgement in words, and a
   * total with no judgement, such as load, with the direction it moved.
   */
  const engine = {
    getFitnessScreenData: fitnessScreenRead({
      comparisons: (now) => ({
        week: summaryComparison(now, {
          currentStats: { count: 5, totalDuration: 9000, totalDistance: 80000, totalTss: 120 },
          previousStats: { count: 3, totalDuration: 9000, totalDistance: 80000, totalTss: 90 },
          moves: {
            count: { glyph: '↑', percent: 67 },
            duration: { glyph: '→' },
            distance: { glyph: '→' },
            load: { glyph: '↑', percent: 33 },
          },
        }),
      }),
    }),
    rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
    subscribe: jest.fn(() => () => {}),
  };

  beforeEach(() => {
    useEngine(engine);
  });

  vaultIt('names each trend with its judgement and no arrow', async () => {
    const view = await renderSummary();

    await waitFor(() => expect(view.getByLabelText('improved, 67%')).toBeTruthy());
    expect(view.getByLabelText('rose, 33%')).toBeTruthy();
    expect(view.queryByLabelText(/[↑↓→]/)).toBeNull();
  });
});

describe('WeeklySummary calendar windows', () => {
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

  beforeEach(() => {
    // Local noon, so the date is the 17th in every zone.
    jest.setSystemTime(new Date(2026, 5, 17, 12));
    useEngine(engine);
  });

  it.each(['3m', '6m'] as const)(
    'shows the dates of both %s windows it compares',
    async (range) => {
      const view = await renderSummary();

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
      const view = await renderSummary();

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
    const view = await renderSummary();

    await waitFor(() =>
      expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(/\(15–21 Jun\)$/)
    );
    expect(view.queryByTestId('weekly-summary-header-subtitle')).toBeNull();
  });

  it('names the week in the app language, day first in en-AU', async () => {
    await changeLanguage('en-AU');
    try {
      const view = await renderSummary();

      expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(
        /#25 \(15–21 June\)$/
      );
    } finally {
      await changeLanguage('en-GB');
    }
  });
});
