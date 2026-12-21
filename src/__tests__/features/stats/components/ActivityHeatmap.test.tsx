import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { RangeCoverage, type FitnessScreenWindows } from 'veloqrs';
import ChartDataSheet from '@/app/sheets/chart-data';
import { ActivityHeatmap } from '@/features/stats/components/ActivityHeatmap';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import { dayStartEpochSeconds } from '@/shared/time/startDate';
import { CLOCK_EDGES, localDay } from '@/__tests__/__shared__/clockEdges';
import {
  fitnessScreenRead,
  NO_FITNESS_PARTS,
  noComparisons,
  summaryComparison,
} from '@/__tests__/__shared__/fitnessScreenRead';
import { WithScreenRead } from '@/__tests__/__shared__/withScreenRead';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { SeasonComparison } from '@/features/stats/components/SeasonComparison';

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

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
      useLocalSearchParams: () => mockParams,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: jest.fn() },
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@expo/vector-icons/MaterialCommunityIcons',
    [
      () => jest.requireActual('@expo/vector-icons/MaterialCommunityIcons'),
      () => 'MaterialCommunityIcons',
    ],
    1
  )
);

jest.mock('@shopify/react-native-skia', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@shopify/react-native-skia', [
    () => require('@/__tests__/__shared__/nativeViewStandIns').mockSkia(),
    () => {
      const canvas = {
        drawRRect: jest.fn(),
        drawCircle: jest.fn(),
        drawRect: jest.fn(),
        drawLine: jest.fn(),
      };
      const recorder = {
        beginRecording: () => canvas,
        finishRecordingAsPicture: () => ({}),
      };
      return {
        Canvas: ({ children }: { children?: React.ReactNode }) => children ?? null,
        Picture: () => null,
        Skia: {
          PictureRecorder: () => recorder,
          XYWHRect: jest.fn(),
          RRectXY: jest.fn(),
          Paint: () => ({ setColor: jest.fn(), setStrokeWidth: jest.fn() }),
          Color: jest.fn(),
        },
      };
    },
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({ isDark: false }),
      }),
    ],
    1
  )
);

const mockPush = jest.fn();

const mockParams: { request?: string } = {};

const listeners = new Map<string, Set<() => void>>();

const heatmapDays = jest.fn(() => [
  { date: '2026-01-01', intensity: 3, maxDuration: 3600, totalDuration: 3600, activityCount: 1 },
]);

const engineActivityHeatmapKeysOnlyI18n = {
  subscribe: (event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  },
  getFitnessScreenData: fitnessScreenRead({ heatmap: heatmapDays }),
};

function renderHeatmap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WithScreenRead>{(training) => <ActivityHeatmap training={training} />}</WithScreenRead>
    </QueryClientProvider>
  );
}

async function emit(event: string) {
  await act(() => {
    listeners.get(event)?.forEach((cb) => cb());
  });
}

const totalsFitnessCalendarRead = (count: number, hours: number) => ({
  count,
  totalDuration: hours * 3600,
  totalDistance: count * 10_000,
  totalTss: count * 50,
});

const engineFitnessCalendarRead = {
  subscribe: jest.fn((event: string, cb: () => void) => {
    const set = listeners.get(event) ?? new Set<() => void>();
    set.add(cb);
    listeners.set(event, set);
    return () => set.delete(cb);
  }),
  rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
  getFitnessScreenData: jest.fn((_spanDays: number[], windows: FitnessScreenWindows) => ({
    ...NO_FITNESS_PARTS,
    heatmap: [
      {
        date: windows.heatmapLastDay,
        intensity: 3,
        maxDuration: 6000,
        totalDuration: 6000,
        activityCount: 2,
      },
    ],
    months: [{ year: new Date().getFullYear(), month: 1, stats: totalsFitnessCalendarRead(2, 4) }],
    seasonYear: summaryComparison(windows.nowWallSeconds, {
      currentStats: totalsFitnessCalendarRead(2, 4),
      previousStats: totalsFitnessCalendarRead(1, 2),
    }),
    seasonMonths: [
      summaryComparison(windows.nowWallSeconds, {
        currentStats: totalsFitnessCalendarRead(1, 1),
        previousStats: totalsFitnessCalendarRead(0, 0),
      }),
    ],
    comparisons: noComparisons(windows.nowWallSeconds),
  })),
  getActivityHeatmap: jest.fn(() => []),
  getMonthlyStats: jest.fn(() => []),
};

function renderCards() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WithScreenRead>
        {(training) => (
          <>
            <ActivityHeatmap training={training} />
            <SeasonComparison training={training} />
          </>
        )}
      </WithScreenRead>
    </QueryClientProvider>
  );
}

afterAll(settleVariants);

describe('ActivityHeatmap', () => {
  beforeAll(() => {
    useVariant('expo-router', 0);
    useVariant('react-native-iap', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
    useVariant('@shopify/react-native-skia', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('ActivityHeatmap', () => {
    beforeAll(() => {
      useVariant('expo-router', 0);
      useVariant('react-native-iap', 0);
      useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    });

    beforeAll(async () => {
      await initialiseI18n();
    });

    /**
     * Scenario: the year heatmap read the engine's own intensity cache and then
     * looped a parsed array of activity bodies over the top of it, to fill dates it
     * believed the cache did not cover.
     *
     * Expected behaviour: the cache is the whole answer. It is derived from
     * `activity_metrics` on every metrics write (`write_activity_metrics`)
     * and rebuilt from that table by migration, and `activity_metrics` covers
     * exactly what `activity_bodies` covers, so there is nothing left to supplement.
     */

    describe('engine day cache', () => {
      const today = new Date().toISOString().slice(0, 10);

      /** The heatmap part of the fitness screen read, asked over the drawn grid. */
      const heatmapDays = jest.fn((_firstDay: string, _lastDay: string) => [
        { date: today, intensity: 3, maxDuration: 6000, totalDuration: 6000, activityCount: 1 },
      ]);

      const engine = {
        subscribe: () => () => {},
        getFitnessScreenData: fitnessScreenRead({ heatmap: heatmapDays }),
        getFeedCards: jest.fn(() => []),
        rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
      };

      let client: QueryClient;

      function wrapper({ children }: { children: React.ReactNode }) {
        return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
      }

      beforeEach(() => {
        jest.clearAllMocks();
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      describe('ActivityHeatmap', () => {
        it('reads the engine cache and no activity bodies', async () => {
          await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(heatmapDays).toHaveBeenCalled());
          expect(engine.getFeedCards).not.toHaveBeenCalled();
        });

        it('shows the empty state when the cache holds no day, rather than waiting for an array', async () => {
          heatmapDays.mockReturnValueOnce([]);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(heatmapDays).toHaveBeenCalled());
          expect(view.queryByTestId('activity-heatmap-count')).toBeNull();
          expect(engine.getFeedCards).not.toHaveBeenCalled();
        });
      });

      describe.each(CLOCK_EDGES)('ActivityHeatmap on %s', (_name, at) => {
        beforeEach(() => jest.setSystemTime(at));

        it('asks for the drawn grid, from its first Monday to today, and counts today', async () => {
          heatmapDays.mockReturnValueOnce([
            {
              date: localDay(at),
              intensity: 3,
              maxDuration: 6000,
              totalDuration: 6000,
              activityCount: 1,
            },
          ]);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(heatmapDays).toHaveBeenCalled());
          const [startDate, endDate] = heatmapDays.mock.calls[0] as unknown as [string, string];
          expect(endDate).toBe(localDay(at));
          // Fifty-one whole weeks before the Monday that opens this week.
          expect(startDate).toBe(localDay(at, -(51 * 7 + ((at.getDay() + 6) % 7))));
          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
        });
      });

      /** Today, `offset` local days from now, as the engine keys a heatmap row. */
      function dayFrom(offset: number): string {
        return localDay(new Date(), offset);
      }

      describe('ActivityHeatmap header', () => {
        beforeEach(() => jest.setSystemTime(new Date(2026, 5, 17, 12, 0)));

        it('counts activities, not active days, and only those inside the grid', async () => {
          // Wednesday 17 June 2026: the grid opens on Monday 23 June 2025, 359 days back.
          heatmapDays.mockReturnValueOnce([
            {
              date: dayFrom(-360),
              intensity: 2,
              maxDuration: 3600,
              totalDuration: 3600,
              activityCount: 1,
            },
            {
              date: dayFrom(-359),
              intensity: 1,
              maxDuration: 1800,
              totalDuration: 1800,
              activityCount: 1,
            },
            { date: dayFrom(-3), intensity: 0, maxDuration: 0, totalDuration: 0, activityCount: 1 },
            {
              date: dayFrom(-1),
              intensity: 1,
              maxDuration: 1800,
              totalDuration: 1800,
              activityCount: 1,
            },
            {
              date: dayFrom(0),
              intensity: 3,
              maxDuration: 6000,
              totalDuration: 6000,
              activityCount: 2,
            },
          ]);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          expect(view.getByTestId('activity-heatmap-count')).toHaveTextContent(/^5 /);
        });

        it('counts a day whose only activity has no moving time', async () => {
          heatmapDays.mockReturnValueOnce([
            { date: dayFrom(-3), intensity: 0, maxDuration: 0, totalDuration: 0, activityCount: 1 },
          ]);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          expect(view.getByTestId('activity-heatmap-count')).toHaveTextContent(/^1 /);
        });

        it.each([
          ['January', new Date(2026, 0, 15, 12, 0), 'Jan 20, 2025 to Jan 15, 2026'],
          ['July', new Date(2026, 6, 15, 12, 0), 'Jul 21, 2025 to Jul 15, 2026'],
          ['October', new Date(2026, 9, 15, 12, 0), 'Oct 20, 2025 to Oct 15, 2026'],
        ])('states the drawn range in %s', async (_name, at, range) => {
          jest.setSystemTime(at);
          heatmapDays.mockReturnValueOnce([
            {
              date: localDay(at),
              intensity: 3,
              maxDuration: 6000,
              totalDuration: 6000,
              activityCount: 1,
            },
          ]);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() =>
            expect(view.getByTestId('activity-heatmap-header-subtitle')).toBeTruthy()
          );
          expect(view.getByTestId('activity-heatmap-header-subtitle')).toHaveTextContent(range);
        });

        it('states no range on the empty state', async () => {
          heatmapDays.mockReturnValueOnce([]);
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.Empty);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(heatmapDays).toHaveBeenCalled());
          expect(view.queryByTestId('activity-heatmap-header-subtitle')).toBeNull();
        });
      });

      describe('ActivityHeatmap over a range never downloaded', () => {
        it('says the range is not downloaded rather than empty', async () => {
          heatmapDays.mockReturnValueOnce([]);
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByText('Not downloaded yet')).toBeTruthy());
          expect(view.queryByText(/No activity data/)).toBeNull();
        });

        it('keeps the empty state for a range the census says is empty', async () => {
          heatmapDays.mockReturnValueOnce([]);
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.Empty);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByText(/No activity data/)).toBeTruthy());
          expect(view.queryByText('Not downloaded yet')).toBeNull();
        });

        it('leaves the partial note to the page', async () => {
          engine.rangeCoverage.mockReturnValueOnce(RangeCoverage.NotFetched);

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-days')).toBeTruthy());
          expect(view.queryByTestId('activity-heatmap-partial')).toBeNull();
        });

        it('asks the census about the drawn range', async () => {
          jest.setSystemTime(new Date(2026, 8, 23, 12, 0));

          await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(engine.rangeCoverage).toHaveBeenCalled());
          expect(engine.rangeCoverage).toHaveBeenCalledWith('2025-09-29', '2026-09-23');
        });
      });
    });

    /**
     * Scenario: the activity calendar is a drawn grid. Its colour stands for the
     * day's total moving time, and each day it draws holds activities a reader
     * may want to look at.
     *
     * Expected behaviour: the legend names that measure and its four bins, every
     * day with activities is a cell a finger can press, and pressing it selects
     * that day and opens nothing. A screen reader meets none of those cells:
     * it gets one adjustable element that steps through the active days, reads
     * each with its date, count and total time, and selects the day it holds.
     */

    describe('calendar days', () => {
      const NOW = new Date(2026, 5, 17, 12, 0);
      const TWO_RUNS = localDay(NOW, -2);
      const ONE_RIDE = localDay(NOW, -1);

      const card = (
        id: string,
        name: string,
        sport: string,
        day: string,
        hour: number,
        moving: number
      ) => ({
        id,
        name,
        sportType: sport,
        startDateLocal: `${day}T${String(hour).padStart(2, '0')}:00:00`,
        movingTime: moving,
        distance: 10_000,
        trainingLoad: 40,
        hasWeather: false,
        hasGps: true,
        hasAltitude: false,
      });

      const CARDS: Record<string, ReturnType<typeof card>[]> = {
        [TWO_RUNS]: [
          card('run-am', 'Harbour loop', 'Run', TWO_RUNS, 7, 55 * 60),
          card('run-pm', 'Park loop', 'Run', TWO_RUNS, 18, 55 * 60),
        ],
        [ONE_RIDE]: [card('ride-1', 'Valley ride', 'Ride', ONE_RIDE, 9, 65 * 60)],
      };

      const TWO_DAYS = [
        {
          date: TWO_RUNS,
          intensity: 3,
          maxDuration: 55 * 60,
          totalDuration: 110 * 60,
          activityCount: 2,
        },
        {
          date: ONE_RIDE,
          intensity: 2,
          maxDuration: 65 * 60,
          totalDuration: 65 * 60,
          activityCount: 1,
        },
      ];

      const heatmapDays = jest.fn((_firstDay: string, _lastDay: string) => TWO_DAYS);

      const engine = {
        subscribe: () => () => {},
        getFitnessScreenData: fitnessScreenRead({ heatmap: heatmapDays }),
        getFeedCards: jest.fn((start: number, _end: number) => {
          const day = Object.keys(CARDS).find((d) => dayStartEpochSeconds(d) === start);
          return day ? CARDS[day] : [];
        }),
        rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
      };

      let client: QueryClient;

      function wrapper({ children }: { children: React.ReactNode }) {
        return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
      }

      const pushedRoutes = () => mockPush.mock.calls.map(([target]) => target);

      /** A day's cell, which a finger reaches and a screen reader does not. */
      const dayCell = (view: Awaited<ReturnType<typeof render>>, date: string) =>
        view.getByTestId(`activity-heatmap-day-${date}`, { includeHiddenElements: true });

      async function renderHeatmap(
        props: { drawn?: boolean; onDaySelect?: (date: string | null) => void } = {}
      ) {
        const view = await render(
          <WithScreenRead>
            {(training) => <ActivityHeatmap training={training} {...props} />}
          </WithScreenRead>,
          { wrapper }
        );
        await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
        return view;
      }

      beforeEach(() => {
        jest.clearAllMocks();
        delete mockParams.request;
        jest.setSystemTime(NOW);
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      describe('ActivityHeatmap days', () => {
        it('selects the pressed day, marks it, and opens nothing', async () => {
          const onDaySelect = jest.fn();
          const view = await renderHeatmap({ onDaySelect });

          await fireEvent.press(dayCell(view, TWO_RUNS));
          await act(async () => {});

          expect(onDaySelect).toHaveBeenLastCalledWith(TWO_RUNS);
          expect(pushedRoutes()).toEqual([]);
          expect(
            view.getByTestId('activity-heatmap-highlight', { includeHiddenElements: true })
          ).toBeTruthy();
        });

        it('clears the selection when the selected day is pressed again', async () => {
          const onDaySelect = jest.fn();
          const view = await renderHeatmap({ onDaySelect });

          await fireEvent.press(dayCell(view, ONE_RIDE));
          await fireEvent.press(dayCell(view, ONE_RIDE));

          expect(onDaySelect).toHaveBeenLastCalledWith(null);
          expect(
            view.queryByTestId('activity-heatmap-highlight', { includeHiddenElements: true })
          ).toBeNull();
        });
      });

      describe('ActivityHeatmap days for a screen reader', () => {
        it('holds the latest active day and reads its date, count and total time', async () => {
          const view = await renderHeatmap();

          const calendar = view.getByRole('adjustable');
          expect(calendar.props.accessibilityLabel).toBe('Activity calendar');
          expect(calendar.props.accessibilityValue).toEqual({
            text: 'Jun 16, 2026, 1 activity, 1 h 5 min in total',
          });
        });
      });

      describe('ActivityHeatmap read without seeing it', () => {
        it('speaks the days trained and the peak daily time, and lists each day with its total', async () => {
          const view = await renderHeatmap();

          const plot = view.getByTestId('activity-heatmap-plot');
          expect(plot.props.accessibilityRole).toBe('image');
          expect(plot.props.accessibilityLabel).toMatch(
            /^Activity calendar, .+ to Jun 17, 2026: active on 2 of \d+ days\. Peak 1 h 50 min on Jun 15, 2026$/
          );

          await act(async () => {
            plot.props.onAccessibilityAction({ nativeEvent: { actionName: 'showData' } });
          });
          const sheet = pushedRoutes().at(-1);
          expect(sheet.pathname).toBe('sheets/chart-data');
          mockParams.request = sheet.params.request;
          const table = await render(<ChartDataSheet />);
          expect(table.getAllByTestId(/^chart-data-row-/)).toHaveLength(2);
          expect(table.getByText('1 h 50 min')).toBeTruthy();
          expect(table.getByText('Daily time')).toBeTruthy();
        });
      });
    });
  });
});

describe('ActivityHeatmapKeysOnlyI18n', () => {
  beforeAll(() => {
    useVariant('expo-router', 2);
    useVariant('react-native-iap', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@shopify/react-native-skia', 1);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
  });

  // Mock split: react-i18next returns keys and Skia is a hand-built recorder

  /**
   * Scenario: the heatmap read the engine's day cache inside a memo keyed on
   * the `activities` prop, a proxy that usually moves with a sync and is not the
   * event. A sync that fills the cache without changing the prop never reached
   * the grid.
   *
   * Expected behaviour: the fitness screen read the grid paints from follows
   * the `activities` channel.
   */

  // The shared Skia mock has the components but not the imperative recorder the
  // grid is drawn with, so this file stands one up.

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    (getEngine as jest.Mock).mockReturnValue(engineActivityHeatmapKeysOnlyI18n);
  });

  describe('ActivityHeatmap', () => {
    it('re-reads the day cache when activities change', async () => {
      await renderHeatmap();
      await waitFor(() => expect(heatmapDays).toHaveBeenCalledTimes(1));

      await emit('activities');
      await waitFor(() => expect(heatmapDays).toHaveBeenCalledTimes(2));
    });

    it('renders on an engine that throws and still re-reads on the next event', async () => {
      heatmapDays.mockImplementation(() => {
        throw new Error('engine down');
      });
      const view = await renderHeatmap();
      await waitFor(() => expect(heatmapDays).toHaveBeenCalledTimes(1));
      expect(view.getByText('stats.activityCalendar')).toBeTruthy();

      await emit('activities');
      await waitFor(() => expect(heatmapDays).toHaveBeenCalledTimes(2));
    });
  });
});

describe('fitnessCalendarRead', () => {
  beforeAll(() => {
    useVariant('expo-router', 2);
    useVariant('react-native-iap', 0);
    useVariant('@expo/vector-icons/MaterialCommunityIcons', 0);
    useVariant('@shopify/react-native-skia', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the heatmap and season cards each asked the engine for their own
   * part, a call per part and a refresh rule per card, though every part is
   * fixed for as long as the tab stays mounted.
   *
   * Expected behaviour: the two cards paint from the fitness screen read over
   * the windows they draw, one call on mount and one when activities change,
   * and neither reaches for a per-part read.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engineFitnessCalendarRead as unknown as ReturnType<typeof getEngine>
    );
  });

  describe.each(CLOCK_EDGES)('the fitness screen read on %s', (_name, at) => {
    beforeEach(() => jest.setSystemTime(at));

    it('names the heatmap grid, the two calendar years and the to-date spans by the local calendar', async () => {
      await renderCards();

      await waitFor(() =>
        expect(engineFitnessCalendarRead.getFitnessScreenData).toHaveBeenCalled()
      );
      const [, windows] = engineFitnessCalendarRead.getFitnessScreenData.mock.calls[0] as [
        number[],
        FitnessScreenWindows,
      ];
      const iso = (ts: number) => new Date(ts * 1000).toISOString();
      const year = at.getFullYear();

      // Fifty-one whole weeks before the Monday that opens this week, to today.
      expect(windows.heatmapFirstDay).toBe(localDay(at, -(51 * 7 + ((at.getDay() + 6) % 7))));
      expect(windows.heatmapLastDay).toBe(localDay(at));
      expect(iso(windows.months.startTs)).toBe(`${year - 1}-01-01T00:00:00.000Z`);
      expect(iso(windows.months.endTs)).toBe(`${localDay(at)}T23:59:59.000Z`);
    });
  });
});
