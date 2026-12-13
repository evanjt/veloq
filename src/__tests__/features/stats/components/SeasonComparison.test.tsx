import React from 'react';
import { StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage } from 'veloqrs';
import ChartDataSheet from '@/app/sheets/chart-data';
import { SeasonComparison } from '@/features/stats/components/SeasonComparison';
import { layout, typography, verdictColor, themePalette } from '@/theme';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { getEngine } from '@/shared/native/engine';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import {
  capturePans,
  scrub,
  scrubPan,
  pressAndLift,
  release,
} from '@/__tests__/__shared__/chartScrub';
import { CLOCK_EDGES, localDay } from '@/__tests__/__shared__/clockEdges';
import { fitnessScreenRead } from '@/__tests__/__shared__/fitnessScreenRead';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
import * as Haptics from 'expo-haptics';
import { formatFullDate, getIntlLocale } from '@/shared/format/format';
import { markedRowStyle } from '@/shared/ui/Card';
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

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => ({ isDark: true }) }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => mockParams,
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

const mockPush = jest.fn();

let mockParams: { request?: string } = {};

const WIDTH = 360;

const monthName = (index: number) =>
  new Date(2026, index, 1).toLocaleDateString(getIntlLocale(), { month: 'short' });

let client: QueryClient;

let pans: ReturnType<typeof capturePans>;

async function renderChart() {
  pans = capturePans();
  await render(
    <QueryClientProvider client={client}>
      <WithScreenRead>{(training) => <SeasonComparison training={training} />}</WithScreenRead>
    </QueryClientProvider>
  );
  const chart = await waitFor(() => screen.getByTestId('season-chart-surface'));
  await act(async () => {
    await fireEvent(chart!, 'layout', { nativeEvent: { layout: { width: WIDTH, height: 200 } } });
  });
}

function summaryGround() {
  let node = screen
    .UNSAFE_getAllByType(View)
    .find((view) => StyleSheet.flatten(view.props.style)?.minHeight === 44)?.parent;
  while (node && StyleSheet.flatten(node.props.style)?.backgroundColor === undefined) {
    node = node.parent;
  }
  return StyleSheet.flatten(node?.props.style)?.backgroundColor;
}

afterAll(settleVariants);

describe('SeasonComparison', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('expo-router', 0);
    useVariant('expo-haptics', 0);
  });

  describe('SeasonComparison', () => {
    describe('the season chart from the engine monthly aggregate', () => {
      /**
       * Scenario: the season chart plots the last two calendar years month by month.
       * It summed a parsed array of every activity body in that window to do it.
       *
       * Expected behaviour: the twenty-four bars come from the engine's own monthly
       * aggregate. No body is read and none is parsed, so the cost is the bars rather
       * than the library.
       */
      const YEAR = new Date().getFullYear();

      const ROWS = [
        {
          year: YEAR - 1,
          month: 1,
          stats: { count: 2, totalDuration: 7200, totalDistance: 60000, totalTss: 75 },
        },
        {
          year: YEAR,
          month: 1,
          stats: { count: 1, totalDuration: 3600, totalDistance: 40000, totalTss: 50 },
        },
        {
          year: YEAR,
          month: 3,
          stats: { count: 1, totalDuration: 10800, totalDistance: 90000, totalTss: 120 },
        },
      ];

      /** Sums the monthly fixture over the months that start inside a window. */
      function periodFrom(startTs: number, endTs: number) {
        const inside = ROWS.filter((r) => {
          const first = Date.UTC(r.year, r.month - 1, 1) / 1000;
          return first >= startTs && first <= endTs;
        });
        const sum = (key: 'totalDuration' | 'totalDistance' | 'totalTss') =>
          inside.reduce((acc, r) => acc + r.stats[key], 0);
        return {
          count: inside.length,
          totalDuration: sum('totalDuration'),
          totalDistance: sum('totalDistance'),
          totalTss: sum('totalTss'),
        };
      }

      /** The monthly rows of the fitness screen read, asked over the span it names. */
      const monthlyRows = jest.fn((_startTs: number, _endTs: number) => ROWS);

      const engine = {
        getFitnessScreenData: fitnessScreenRead({ months: monthlyRows, period: periodFrom }),
        getFeedCards: jest.fn(() => []),
        subscribe: jest.fn(() => () => {}),
      };

      let client: QueryClient;

      function wrapper({ children }: { children: React.ReactNode }) {
        return React.createElement(QueryClientProvider, { client }, children);
      }

      beforeEach(() => {
        jest.clearAllMocks();
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      describe('SeasonComparison', () => {
        it('totals the year from the engine aggregate, with no activities given', async () => {
          const view = await render(
            <WithScreenRead>
              {(training) => <SeasonComparison training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          // 3600 + 10800 seconds this year, 7200 last, in hours to one decimal.
          await waitFor(() => expect(view.getByText('4h')).toBeTruthy());
          expect(view.getByText('2h')).toBeTruthy();
        });

        it.each([
          ['metric', '130', '60', 'km'],
          ['imperial', '80.8', '37.3', 'mi'],
        ] as const)(
          'totals the distance in %s units, labelled in the unit it is read in',
          async (preference, current, previous, unit) => {
            useUnitPreference.setState({ unitPreference: preference });
            const view = await render(
              <WithScreenRead>
                {(training) => <SeasonComparison training={training} />}
              </WithScreenRead>,
              { wrapper }
            );
            await waitFor(() => expect(view.getByText('4h')).toBeTruthy());

            await fireEvent.press(view.getByText('activity.distance'));

            await waitFor(() => expect(view.getByText(`${current}${unit}`)).toBeTruthy());
            expect(view.getByText(`${previous}${unit}`)).toBeTruthy();
          }
        );

        vaultIt('reads no activity bodies', async () => {
          await render(
            <WithScreenRead>
              {(training) => <SeasonComparison training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(monthlyRows).toHaveBeenCalled());
          expect(engine.getFeedCards).not.toHaveBeenCalled();
        });

        it('asks the engine for the two calendar years the chart shows', async () => {
          await render(
            <WithScreenRead>
              {(training) => <SeasonComparison training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(monthlyRows).toHaveBeenCalled());
          const [startTs, endTs] = monthlyRows.mock.calls[0] as unknown as [number, number];
          expect(new Date(startTs * 1000).getUTCFullYear()).toBe(YEAR - 1);
          expect(new Date(startTs * 1000).getUTCMonth()).toBe(0);
          expect(endTs).toBeGreaterThanOrEqual(Math.floor(Date.now() / 1000) - 86400);
        });
      });

      describe.each(CLOCK_EDGES)('SeasonComparison on %s', (_name, at) => {
        beforeEach(() => jest.setSystemTime(at));

        it('asks for 1 January last year through the end of today, by the local calendar', async () => {
          await render(
            <WithScreenRead>
              {(training) => <SeasonComparison training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(monthlyRows).toHaveBeenCalled());
          const [startTs, endTs] = monthlyRows.mock.calls[0] as unknown as [number, number];
          expect(new Date(startTs * 1000).toISOString()).toBe(
            `${at.getFullYear() - 1}-01-01T00:00:00.000Z`
          );
          expect(new Date(endTs * 1000).toISOString()).toBe(`${localDay(at)}T23:59:59.000Z`);
        });
      });
    });

    describe('the season comparison summary and tooltip', () => {
      /**
       * The season comparison card's summary and tooltip: which series each value
       * belongs to, the change between the years, and what it says about a range the
       * device never downloaded.
       */
      /** Wednesday 17 June 2026, the clock each test sets in local time. */
      const YEAR = 2026;

      function month(year: number, m: number, hours: number) {
        return {
          year,
          month: m,
          stats: { count: 1, totalDuration: hours * 3600, totalDistance: 1000, totalTss: 10 },
        };
      }

      /** Sums the monthly fixture over the months that start inside a window, as the engine would for whole months. */
      function periodFrom(rows: ReturnType<typeof month>[], startTs: number, endTs: number) {
        const inside = rows.filter((r) => {
          const first = Date.UTC(r.year, r.month - 1, 1) / 1000;
          return first >= startTs && first <= endTs;
        });
        const sum = (key: 'totalDuration' | 'totalDistance' | 'totalTss') =>
          inside.reduce((acc, r) => acc + r.stats[key], 0);
        return {
          count: inside.length,
          totalDuration: sum('totalDuration'),
          totalDistance: sum('totalDistance'),
          totalTss: sum('totalTss'),
        };
      }

      const DEFAULT_ROWS = [month(YEAR - 1, 1, 2), month(YEAR, 1, 4)];
      let rows = DEFAULT_ROWS;

      function setRows(next: typeof DEFAULT_ROWS) {
        rows = next;
      }

      /** The first instant of the periods the device holds only part of. */
      let owedFrom: number[] = [];

      const engine = {
        getFitnessScreenData: fitnessScreenRead({
          months: () => rows,
          period: (startTs, endTs) => periodFrom(rows, startTs, endTs),
          coverage: (startTs) =>
            owedFrom.includes(startTs) ? RangeCoverage.NotFetched : RangeCoverage.Loaded,
        }),
        rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
        subscribe: jest.fn(() => () => {}),
      };

      let client: QueryClient;

      let pans: ReturnType<typeof capturePans>;

      function renderCard() {
        pans = capturePans();
        return render(
          <QueryClientProvider client={client}>
            <WithScreenRead>
              {(training) => <SeasonComparison training={training} />}
            </WithScreenRead>
          </QueryClientProvider>
        );
      }

      /** Long-press the first month, which opens the tooltip on January. */
      async function scrubJanuary() {
        const chart = screen.getByTestId('season-chart-surface');
        await act(async () => {
          await fireEvent(chart!, 'layout', {
            nativeEvent: { layout: { width: 360, height: 200 } },
          });
        });
        await scrub(scrubPan(pans), 10);
      }

      beforeEach(() => {
        jest.clearAllMocks();
        // Local noon, so the date is the 17th in every zone; the suite's UTC instant is the 18th east of UTC+12.
        jest.setSystemTime(new Date(2026, 5, 17, 12));
        rows = DEFAULT_ROWS;
        owedFrom = [];
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      afterEach(() => {
        client.clear();
        jest.restoreAllMocks();
      });

      describe('SeasonComparison series', () => {
        vaultIt(
          'names each series once, beside its colour, with no separate legend row',
          async () => {
            await renderCard();

            await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
            const previousDot = screen.getByTestId('season-summary-dot-previous');
            const currentDot = screen.getByTestId('season-summary-dot-current');
            expect(screen.getAllByText('2025')).toHaveLength(1);
            expect(screen.getAllByText('2026')).toHaveLength(1);
            expect(previousDot).toBeTruthy();
            expect(currentDot).toBeTruthy();
            expect(screen.queryByText('stats.previous')).toBeNull();
            expect(screen.queryByText('stats.current')).toBeNull();
          }
        );

        vaultIt('draws the series dots round, the mark every other series key uses', async () => {
          await renderCard();

          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          for (const id of ['season-summary-dot-previous', 'season-summary-dot-current']) {
            expect(StyleSheet.flatten(screen.getByTestId(id).props.style).borderRadius).toBe(
              layout.borderRadiusFull
            );
          }
        });

        vaultIt('draws the tooltip dots round beside each year', async () => {
          await renderCard();
          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          await scrubJanuary();

          for (const id of ['season-tooltip-dot-previous', 'season-tooltip-dot-current']) {
            expect(StyleSheet.flatten(screen.getByTestId(id).props.style).borderRadius).toBe(
              layout.borderRadiusFull
            );
          }
        });
      });

      describe('SeasonComparison year totals', () => {
        vaultIt(
          'draws each year as a stat tile, its value over the year in the stats label role',
          async () => {
            await renderCard();

            await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
            expect(screen.getByTestId('season-summary-current-value')).toHaveTextContent('4h');
            expect(screen.getByTestId('season-summary-previous-value')).toHaveTextContent('2h');
            const year = StyleSheet.flatten(screen.getByText(String(YEAR)).props.style);
            expect(year.textTransform).toBe(typography.label.textTransform);
            expect(screen.getByLabelText(`${YEAR}, 4h`)).toBeTruthy();
          }
        );

        vaultIt('draws the scrubbed month the same way', async () => {
          await renderCard();
          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          await scrubJanuary();

          expect(screen.getByTestId('season-tooltip-current-value')).toHaveTextContent('4h');
          expect(screen.getByLabelText(`${YEAR - 1}, 2h`)).toBeTruthy();
        });
      });

      describe('SeasonComparison month letters', () => {
        vaultIt('caps the twelve letters, which share the chart width in one row', async () => {
          await renderCard();

          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          const letters = screen.getAllByTestId(/^season-month-label-/);
          expect(letters).toHaveLength(12);
          for (const letter of letters) {
            expect(letter.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
          }
        });
      });

      describe('SeasonComparison change between years', () => {
        it('states the change against a baseline', async () => {
          await renderCard();

          await waitFor(() => expect(screen.getByText('+100%')).toBeTruthy());
        });

        it('prints a year level with last year as 0% on the neutral rung', async () => {
          setRows([month(YEAR - 1, 1, 4), month(YEAR, 1, 4)]);

          await renderCard();

          const change = await waitFor(() => screen.getByText('0%'));
          expect(StyleSheet.flatten(change.props.style).color).toBe(verdictColor('neutral', false));
          expect(screen.queryByText('+0%')).toBeNull();
        });

        it('prints a fall that rounds to nothing as 0% on the neutral rung, not -0%', async () => {
          setRows([month(YEAR - 1, 1, 100.3), month(YEAR, 1, 100)]);

          await renderCard();

          const change = await waitFor(() => screen.getByText('0%'));
          expect(StyleSheet.flatten(change.props.style).color).toBe(verdictColor('neutral', false));
          expect(screen.queryByText('-0%')).toBeNull();
        });

        it('states no change when last year is empty', async () => {
          setRows([month(YEAR, 1, 4)]);

          await renderCard();

          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          expect(screen.getByText('0h')).toBeTruthy();
          expect(screen.queryByText(/%/)).toBeNull();
        });

        it('states no change in the tooltip for a month empty last year', async () => {
          setRows([month(YEAR - 1, 3, 2), month(YEAR, 1, 4)]);

          await renderCard();
          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          await scrubJanuary();

          expect(screen.getByTestId('season-tooltip')).toBeTruthy();
          expect(screen.queryByText(/%/)).toBeNull();
        });

        vaultIt('names both years beside their values in the tooltip', async () => {
          await renderCard();
          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          await scrubJanuary();

          expect(screen.getByTestId('season-tooltip')).toBeTruthy();
          expect(screen.getByText(String(YEAR - 1))).toBeTruthy();
          expect(screen.getByText(String(YEAR))).toBeTruthy();
        });

        it('prints no change for a last year the device holds only part of', async () => {
          setRows([month(YEAR - 1, 1, 2), month(YEAR, 1, 4)]);
          owedFrom = [Date.UTC(YEAR - 1, 0, 1) / 1000];

          await renderCard();

          await waitFor(() => expect(screen.getByText('4h')).toBeTruthy());
          expect(screen.getByText('2h')).toBeTruthy();
          expect(screen.queryByText(/%/)).toBeNull();
          await scrubJanuary();
          expect(screen.getByTestId('season-tooltip')).toBeTruthy();
          expect(screen.queryByText(/%/)).toBeNull();
        });

        it('states the change in the tooltip for a month with a baseline', async () => {
          setRows([month(YEAR - 1, 1, 4), month(YEAR, 1, 2)]);

          await renderCard();
          await waitFor(() => expect(screen.getByText('2h')).toBeTruthy());
          await scrubJanuary();

          expect(screen.getByText('-50%')).toBeTruthy();
        });
      });

      describe('SeasonComparison over a range never downloaded', () => {
        it('says the two years are not downloaded rather than empty', async () => {
          setRows([]);
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

          await renderCard();

          await waitFor(() => expect(screen.getByText('stats.rangeNotDownloaded')).toBeTruthy());
          expect(screen.queryByText('stats.noActivityData')).toBeNull();
        });

        it('keeps the empty state for two years the census says are empty', async () => {
          setRows([]);
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.Empty);

          await renderCard();

          await waitFor(() => expect(screen.getByText('stats.noActivityData')).toBeTruthy());
          expect(screen.queryByText('stats.rangeNotDownloaded')).toBeNull();
        });

        vaultIt('leaves the partial note to the page', async () => {
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

          await renderCard();

          await waitFor(() => expect(screen.getByText('stats.seasonComparison')).toBeTruthy());
          expect(screen.queryByTestId('season-comparison-partial')).toBeNull();
        });

        vaultIt('asks the census about 1 January last year through today', async () => {
          await renderCard();

          await waitFor(() => expect(engine.rangeCoverage).toHaveBeenCalled());
          expect(engine.rangeCoverage).toHaveBeenCalledWith(`${YEAR - 1}-01-01`, `${YEAR}-06-17`);
        });
      });

      describe('SeasonComparison in the app language', () => {
        beforeAll(async () => {
          await initialiseI18n();
          await changeLanguage('ja');
        });
        afterAll(async () => {
          await changeLanguage('en-US');
        });

        vaultIt('names the months in that language', async () => {
          await renderCard();
          await waitFor(() => expect(screen.getByText('1月')).toBeTruthy());
          await scrubJanuary();

          expect(screen.getAllByText('1月').length).toBeGreaterThanOrEqual(2);
        });
      });

      describe('SeasonComparison read without seeing it', () => {
        beforeAll(async () => {
          await initialiseI18n();
          await changeLanguage('en-GB');
        });

        vaultIt(
          'speaks both years month by month, this year only up to its current month',
          async () => {
            setRows([
              month(YEAR - 1, 1, 2),
              month(YEAR - 1, 12, 6),
              month(YEAR, 1, 4),
              month(YEAR, 6, 3),
            ]);
            await renderCard();
            await waitFor(() => expect(screen.getByText('7h')).toBeTruthy());

            const plot = screen.getByTestId('season-chart-plot');
            expect(plot.props.accessibilityRole).toBe('image');
            expect(plot.props.accessibilityLabel).toBe(
              'Year comparison, Hours. 2025, Jan to Dec: latest 6 h, range 0 h to 6 h, average 0.7 h. ' +
                '2026, Jan to Jun: latest 3 h, range 0 h to 4 h, average 1.2 h'
            );

            await fireEvent.press(screen.getByTestId('season-chart-plot-show-data'));
            const call = mockPush.mock.calls.at(-1)?.[0];
            expect(call?.pathname).toBe('sheets/chart-data');
            mockParams = { request: call.params.request };
            await render(<ChartDataSheet />);
            expect(screen.getAllByTestId(/^chart-data-row-/)).toHaveLength(12);
            const today = new Date();
            expect(
              screen.getByText(
                `${formatFullDate(new Date(YEAR - 1, 0, 1))} to ${formatFullDate(today)}`
              )
            ).toBeTruthy();
          }
        );
      });
    });
  });

  describe('seasonScrubHaptic', () => {
    /**
     * Scenario: scrubbing the season comparison chart showed the month tooltip with
     * no haptic, where the same scrub on the fitness chart gives a light tick.
     *
     * Expected behaviour: the scrub fires one light impact when it starts, the
     * month under the finger is the one shown, and lifting the finger closes the
     * tooltip.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
        getFitnessScreenData: fitnessScreenRead({
          months: () => [
            {
              year: 2026,
              month: 1,
              stats: { count: 1, totalDuration: 7200, totalDistance: 1000, totalTss: 10 },
            },
            {
              year: 2026,
              month: 12,
              stats: { count: 1, totalDuration: 3600, totalDistance: 1000, totalTss: 10 },
            },
          ],
        }),
        subscribe: () => () => {},
      } as unknown as ReturnType<typeof getEngine>);
      client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    });

    afterEach(() => {
      client.clear();
      jest.restoreAllMocks();
    });

    describe('season comparison scrub', () => {
      vaultIt('fires one light impact when the scrub starts', async () => {
        await renderChart();

        await scrub(scrubPan(pans), 10);

        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
      });

      vaultIt('fires no impact for a touch lifted without moving', async () => {
        await renderChart();

        await pressAndLift(scrubPan(pans), 10, 50);

        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      });

      it('shows the first and last month at the chart edges and closes on release', async () => {
        await renderChart();
        const pan = scrubPan(pans);

        await scrub(pan, WIDTH - 1);
        expect(screen.getByTestId('season-tooltip').props.children).toBe(monthName(11));

        await scrub(pan, 1);
        expect(screen.getByTestId('season-tooltip').props.children).toBe(monthName(0));

        await release(pan);
        expect(screen.queryByTestId('season-tooltip')).toBeNull();
      });

      it('switches month at the boundary between two twelfths of the width', async () => {
        await renderChart();

        // March spans x 60 to 90 of 360, so 89 is still March and 91 is April.
        const pan = scrubPan(pans);
        await scrub(pan, 89);
        expect(screen.getByTestId('season-tooltip').props.children).toBe(monthName(2));

        await scrub(pan, 91);
        expect(screen.getByTestId('season-tooltip').props.children).toBe(monthName(3));
      });
    });
  });
});

vaultDescribe('seasonRegionTint', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('expo-router', 1);
    useVariant('expo-haptics', 1);
  });

  afterEach(() => jest.restoreAllMocks());

  /** The ground the summary strip sits on: the nearest ancestor of its row that paints one. */

  it('draws the season summary with a visible dark region tint', async () => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue({
      getFitnessScreenData: fitnessScreenRead({
        months: () => [
          {
            year: 2026,
            month: 1,
            stats: { count: 1, totalDuration: 3600, totalDistance: 40000, totalTss: 50 },
          },
        ],
      }),
      subscribe: () => () => {},
    } as unknown as ReturnType<typeof getEngine>);
    const built = capturePans();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = await render(
      <QueryClientProvider client={client}>
        <WithScreenRead>{(training) => <SeasonComparison training={training} />}</WithScreenRead>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(summaryGround()).toBe(themePalette(true).surfaceTinted);
    });

    const chart = view.UNSAFE_getAllByType(View).find((node) => node.props.onLayout);
    await act(async () => {
      await fireEvent(chart!, 'layout', { nativeEvent: { layout: { width: 360, height: 200 } } });
    });
    await scrub(scrubPan(built), 10);
    expect(summaryGround()).toBe(markedRowStyle.backgroundColor);
    await view.unmount();
    client.clear();
  });
});
