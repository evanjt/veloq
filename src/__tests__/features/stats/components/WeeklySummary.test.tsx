import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from 'i18next';
import React from 'react';
import { RangeCoverage } from 'veloqrs';
import { WeeklySummary } from '@/features/stats/components/WeeklySummary';
import {
  NO_TRAINING_CARDS,
  trainingWindows,
  type TrainingCardsRead,
} from '@/features/stats/hooks/useEngineStats';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { ABSENT } from '@/shared/format/absent';
import { formatLoad } from '@/shared/format/format';
import { getEngine } from '@/shared/native/engine';
import {
  summaryComparison,
  fitnessScreenRead,
  wallSeconds,
} from '@/__tests__/__shared__/fitnessScreenRead';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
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
      loadlessCount: 0,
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

    it('draws no loading skeleton for a read that has not answered', () => {
      const pending: TrainingCardsRead = {
        windows: trainingWindows(new Date()),
        data: NO_TRAINING_CARDS,
        isPending: true,
        error: null,
        retry: () => {},
      };
      const view = render(<WeeklySummary training={pending} />, { wrapper });

      const hidden = { includeHiddenElements: true };
      expect(view.queryByTestId('weekly-summary-skeleton', hidden)).toBeNull();
      expect(view.getByTestId('weekly-summary-empty')).toBeTruthy();
    });
  });

  describe('WeeklySummary load trend withheld for activities without load', () => {
    /**
     * Scenario: two of this week's five activities have no recorded load and none of last
     * week's did, so the engine withholds the load arrow and the card gave no reason for it.
     *
     * Expected behaviour: beside the load figure, the card says how many activities have no
     * recorded load. A drawn arrow, or a period the device has not downloaded, gets no such line.
     */
    const stats = (count: number, load: number, loadless: number) => ({
      count,
      totalDuration: count * 3600,
      totalDistance: count * 10000,
      totalTss: load,
      loadlessCount: loadless,
    });

    const engineWith = (part: Parameters<typeof summaryComparison>[1]) => ({
      getFitnessScreenData: fitnessScreenRead({
        comparisons: (now) => ({ week: summaryComparison(now, part) }),
      }),
      rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
      subscribe: jest.fn(() => () => {}),
    });

    it('names the activities with no recorded load beside a withheld load trend', async () => {
      useEngine(
        engineWith({
          currentStats: stats(5, 240, 2),
          previousStats: stats(5, 300, 0),
        })
      );

      const view = await renderSummary();

      await waitFor(() => expect(view.getByTestId('weekly-summary-tss')).toBeTruthy());
      expect(view.queryByTestId('weekly-summary-tss-delta')).toBeNull();
      expect(view.getByTestId('weekly-summary-tss-caption')).toHaveTextContent(
        '2 without a recorded load'
      );
    });

    it('counts the earlier period too, since its share alone can withhold the arrow', async () => {
      useEngine(
        engineWith({
          currentStats: stats(5, 240, 0),
          previousStats: stats(4, 300, 3),
        })
      );

      const view = await renderSummary();

      await waitFor(() => expect(view.getByTestId('weekly-summary-tss-caption')).toBeTruthy());
      expect(view.getByTestId('weekly-summary-tss-caption')).toHaveTextContent(
        '3 without a recorded load'
      );
    });

    it('draws no such line beside a load arrow the engine drew', async () => {
      useEngine(
        engineWith({
          currentStats: stats(5, 240, 1),
          previousStats: stats(5, 300, 0),
          moves: { load: { glyph: '↓', percent: 20 } },
        })
      );

      const view = await renderSummary();

      await waitFor(() => expect(view.getByTestId('weekly-summary-tss-delta')).toBeTruthy());
      expect(view.queryByTestId('weekly-summary-tss-caption')).toBeNull();
    });

    /**
     * Scenario: all three of this week's activities came from a source with no load, so the
     * week's total was zero and the card drew "Load 0", a figure the athlete could read as a
     * week with no load at all.
     *
     * Expected behaviour: the load figure is left blank, and the caption still says how many
     * activities have no recorded load. A week with one load among them shows its total.
     */
    vaultIt('leaves the load blank for a week whose activities all lack a load', async () => {
      useEngine(
        engineWith({
          currentStats: stats(3, 0, 3),
          previousStats: stats(5, 300, 0),
        })
      );

      const view = await renderSummary();

      await waitFor(() => expect(view.getByTestId('weekly-summary-tss')).toBeTruthy());
      expect(view.getByTestId('weekly-summary-tss')).toHaveTextContent(ABSENT, { exact: false });
      expect(view.queryByText(formatLoad(0), { exact: true })).toBeNull();
      expect(view.getByTestId('weekly-summary-tss-caption')).toHaveTextContent(
        '3 without a recorded load'
      );
    });

    it('draws no such line while the period is not downloaded', async () => {
      useEngine(
        engineWith({
          currentStats: stats(5, 240, 2),
          previousStats: stats(5, 300, 0),
          currentCoverage: RangeCoverage.NotFetched,
        })
      );

      const view = await renderSummary();

      await waitFor(() => expect(view.getByTestId('weekly-summary-tss')).toBeTruthy());
      expect(view.queryByTestId('weekly-summary-tss-caption')).toBeNull();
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
    const STATS = {
      count: 3,
      totalDuration: 7200,
      totalDistance: 60000,
      totalTss: 90,
      loadlessCount: 0,
    };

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
        loadlessCount: 0,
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
  });
});
