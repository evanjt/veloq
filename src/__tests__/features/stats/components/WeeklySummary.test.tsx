import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from 'i18next';
import React from 'react';
import { StyleSheet } from 'react-native';
import { RangeCoverage } from 'veloqrs';
import { spacing } from '@/theme';
import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import {
  NO_TRAINING_CARDS,
  trainingWindows,
  type TrainingCardsRead,
} from '@/features/stats/hooks/useEngineStats';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { PERIOD_LABEL_KEYS } from '@/shared/app/period';
import { formatLoad } from '@/shared/format/format';
import { getEngine } from '@/shared/native/engine';
import {
  summaryComparison,
  fitnessScreenRead,
  wallSeconds,
} from '@/__tests__/__shared__/fitnessScreenRead';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
import { SegmentedSwitch } from '@/shared/ui/SegmentedSwitch';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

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

function wrapperWith(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
}

afterAll(settleVariants);

describe('WeeklySummary', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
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
      expect(view.getByTestId('weekly-summary-header-subtitle')).toHaveTextContent(/^vs .+ to .+$/);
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

    vaultIt('spaces the stat rows with the grid alone, nothing under the last row', async () => {
      const view = await renderSummary();
      await waitFor(() => expect(view.getByTestId('weekly-summary-duration')).toBeTruthy());

      const grid = StyleSheet.flatten(view.getByTestId('weekly-summary-stats').props.style);
      expect(grid.rowGap).toBe(spacing.sm);
      for (const stat of ['count', 'duration', 'distance', 'tss']) {
        const cell = StyleSheet.flatten(
          view.getByTestId(`weekly-summary-cell-${stat}`).props.style
        );
        expect(cell.marginBottom ?? 0).toBe(0);
      }
    });

    vaultIt('spaces the loading cells as the totals they become', () => {
      const pending: TrainingCardsRead = {
        windows: trainingWindows(new Date()),
        data: NO_TRAINING_CARDS,
        isPending: true,
        error: null,
        retry: () => {},
      };
      const view = render(<WeeklySummary training={pending} />, { wrapper });

      const hidden = { includeHiddenElements: true };
      const grid = StyleSheet.flatten(
        view.getByTestId('weekly-summary-skeleton-stats', hidden).props.style
      );
      expect(grid.rowGap).toBe(spacing.sm);
      const cells = view.getAllByTestId('weekly-summary-skeleton-cell', hidden);
      expect(cells).toHaveLength(4);
      for (const cell of cells) {
        expect(StyleSheet.flatten(cell.props.style).marginBottom ?? 0).toBe(0);
      }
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

    const SPANS = {
      '3m': { title: '1 Apr to 17 Jun 2026', subtitle: 'vs 1 Jan to 19 Mar 2026' },
      '6m': { title: '1 Jan to 17 Jun 2026', subtitle: 'vs 1 Jul to 15 Dec 2025' },
    } as const;

    beforeEach(() => {
      // Local noon, so the date is the 17th in every zone.
      jest.setSystemTime(new Date(2026, 5, 17, 12));
      useEngine(engine);
    });

    it.each(['3m', '6m'] as const)(
      'titles %s with its date span alone, the year once, the period words in the accessible name',
      async (range) => {
        const view = await renderSummary();

        await fireEvent.press(view.getByTestId(`weekly-summary-range-${range}`));

        const title = await waitFor(() => view.getByTestId('weekly-summary-header-title'));
        const subtitle = view.getByTestId('weekly-summary-header-subtitle');
        expect(title).toHaveTextContent(SPANS[range].title, { exact: true });
        expect(subtitle).toHaveTextContent(SPANS[range].subtitle, { exact: true });
        expect(title.props.accessibilityLabel).toBe(
          `${t(range === '3m' ? 'stats.monthAndTwoBefore' : 'stats.monthAndFiveBefore')}, ${SPANS[range].title}`
        );
        expect(subtitle.props.accessibilityLabel).toBe(
          `${t(range === '3m' ? 'stats.vsPrevious3Months' : 'stats.vsPrevious6Months')}, ${SPANS[range].subtitle.slice(3)}`
        );
      }
    );

    it('draws both years when the current span crosses a new year', async () => {
      const crossing = {
        getFitnessScreenData: fitnessScreenRead({
          comparisons: (now) => ({
            threeMonths: summaryComparison(now, {
              current: range(WINDOWS['3m'].current),
              previous: range(WINDOWS['3m'].previous),
              currentStats: STATS,
              previousStats: STATS,
            }),
            sixMonths: summaryComparison(now, {
              current: {
                startTs: wallSeconds(new Date(2025, 9, 1)),
                endTs: wallSeconds(new Date(2026, 0, 9, 12)),
              },
              previous: range(WINDOWS['6m'].previous),
              currentStats: STATS,
              previousStats: STATS,
            }),
          }),
        }),
        rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
        subscribe: jest.fn(() => () => {}),
      };
      useEngine(crossing);
      const view = await renderSummary();

      await fireEvent.press(view.getByTestId('weekly-summary-range-6m'));

      await waitFor(() =>
        expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(
          '1 Oct 2025 to 9 Jan 2026',
          { exact: true }
        )
      );
    });

    it('holds the totals height when a range is empty', async () => {
      const view = await renderSummary();
      await fireEvent.press(view.getByTestId('weekly-summary-range-3m'));
      await waitFor(() => expect(view.getByTestId('weekly-summary-duration')).toBeTruthy());
      fireEvent(view.getByTestId('weekly-summary-body'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 140 } },
      });

      await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

      await waitFor(() => expect(view.getByTestId('weekly-summary-empty')).toBeTruthy());
      expect(view.getByTestId('weekly-summary-body')).toHaveStyle({ minHeight: 140 });
    });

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

    vaultIt(
      'names the week with its dates and no number, the comparison in the subtitle',
      async () => {
        const view = await renderSummary();

        await waitFor(() =>
          expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(
            /^15 Jun to 21 Jun$/
          )
        );
        expect(view.getByTestId('weekly-summary-header-subtitle')).toHaveTextContent(
          /^vs .+ to .+$/
        );
      }
    );

    it('names the week in the app language, day first in en-AU', async () => {
      await changeLanguage('en-AU');
      try {
        const view = await renderSummary();

        expect(view.getByTestId('weekly-summary-header-title')).toHaveTextContent(
          /^15 June to 21 June$/
        );
      } finally {
        await changeLanguage('en-GB');
      }
    });
  });
});

describe('WeeklySummaryKeysOnly', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
  });

  // Mock split: react-i18next returns keys, where the main file initialises real i18n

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
    afterAll(() => {
      jest.restoreAllMocks();
    });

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

    vaultIt(
      'shows the failure line and Retry, not the empty state, for a thrown read',
      async () => {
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
      }
    );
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

    vaultIt('reads no census of its own and leaves the partial note to the page', async () => {
      coverageBy({ '2026-05-01': RangeCoverage.NotFetched });
      const view = await renderSummary();

      await fireEvent.press(view.getByTestId('weekly-summary-range-month'));

      await waitFor(() => expect(view.getByTestId('weekly-summary-count')).toBeTruthy());
      expect(view.queryByTestId('weekly-summary-partial')).toBeNull();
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

    vaultIt('says a week never downloaded is not downloaded, not empty', async () => {
      held = 0;
      coverageBy({ '2026-06-15': RangeCoverage.NotFetched });

      const view = await renderSummary();

      await waitFor(() => expect(view.getByText('stats.rangeNotDownloaded')).toBeTruthy());
    });
  });
});
