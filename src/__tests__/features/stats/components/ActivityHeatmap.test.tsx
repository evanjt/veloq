import {
  act,
  fireEvent,
  isHiddenFromAccessibility,
  render,
  waitFor,
  screen,
} from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import { RangeCoverage, type FitnessScreenWindows } from 'veloqrs';
import ChartDataSheet from '@/app/sheets/chart-data';
import { ActivityHeatmap } from '@/features/stats/components/ActivityHeatmap';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { changeLanguage, initialiseI18n } from '@/i18n';
import { chartStyles, typography } from '@/theme';
import { formatFullDate } from '@/shared/format/format';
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
import { HEATMAP_PITCH, HEATMAP_WEEKS } from '@/features/stats/lib/heatmapGrid';
import { Gesture } from 'react-native-gesture-handler';
import { SwipeableTabs } from '@/shared/ui';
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

const totals = { count: 2, totalDuration: 7200, totalDistance: 20_000, totalTss: 100 };

const engine = {
  subscribe: () => () => {},
  rangeCoverage: () => RangeCoverage.Loaded,
  getFitnessScreenData: (_spanDays: number[], windows: FitnessScreenWindows) => ({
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
    months: [],
    seasonYear: summaryComparison(windows.nowWallSeconds, {
      currentStats: totals,
      previousStats: totals,
    }),
    seasonMonths: [
      summaryComparison(windows.nowWallSeconds, { currentStats: totals, previousStats: totals }),
    ],
    comparisons: noComparisons(windows.nowWallSeconds),
  }),
};

type Pan = ReturnType<typeof Gesture.Pan>;

type Native = ReturnType<typeof Gesture.Native>;

const TABS = [
  { key: 'calendar', label: 'Calendar' },
  { key: 'other', label: 'Other' },
];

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

        vaultIt('draws the grid from the cache alone', async () => {
          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          expect(heatmapDays).toHaveBeenCalled();
        });

        vaultIt(
          'caps the weekday, month and legend labels, which sit at the cell pitch',
          async () => {
            const view = await render(
              <WithScreenRead>
                {(training) => <ActivityHeatmap training={training} />}
              </WithScreenRead>,
              { wrapper }
            );

            await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
            const labels = [
              view.getByTestId('activity-heatmap-count'),
              ...[
                'activity-heatmap-gutter',
                'activity-heatmap-scroll',
                'activity-heatmap-legend',
              ].flatMap((id) => view.getByTestId(id).findAllByType(Text)),
            ];
            expect(labels.length).toBeGreaterThan(10);
            for (const label of labels) {
              expect(label.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
            }
          }
        );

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

      const MONTH_NAMES = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;

      /** The left offset a label is drawn at, from itself or the view that holds it. */
      function leftOf(node: ReturnType<Awaited<ReturnType<typeof render>>['getByText']>): number {
        let at: typeof node | null = node;
        while (at) {
          const left = StyleSheet.flatten(at.props.style)?.left;
          if (typeof left === 'number') return left;
          at = at.parent as typeof node | null;
        }
        throw new Error('a month label with no left offset');
      }

      describe('ActivityHeatmap month labels', () => {
        vaultIt('keeps the leftmost labels apart on 24 September 2026', async () => {
          jest.setSystemTime(new Date(2026, 8, 24, 12, 0));

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          const lefts = view
            .getAllByText(MONTH_NAMES)
            .map(leftOf)
            .sort((a, b) => a - b);
          for (let i = 1; i < lefts.length; i++) {
            expect(lefts[i] - lefts[i - 1]).toBeGreaterThanOrEqual(36);
          }
        });
      });

      describe('ActivityHeatmap year in view', () => {
        /** A 360 dp screen: 296 px inside the card, less the weekday gutter. */
        const VIEWPORT = 272;

        vaultIt(
          'pins the year of the leftmost visible column and labels January with its own',
          async () => {
            jest.setSystemTime(new Date(2027, 0, 10, 12, 0));

            const view = await render(
              <WithScreenRead>
                {(training) => <ActivityHeatmap training={training} />}
              </WithScreenRead>,
              { wrapper }
            );
            await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
            await fireEvent(view.getByTestId('activity-heatmap-scroll'), 'layout', {
              nativeEvent: { layout: { width: VIEWPORT, height: 100, x: 0, y: 0 } },
            });

            expect(view.getByTestId('activity-heatmap-year')).toHaveTextContent('2026');
            expect(view.getByText('2027')).toBeTruthy();
            expect(
              StyleSheet.flatten(view.getByTestId('activity-heatmap-months').props.style).height
            ).toBe(typography.caption.lineHeight);
          }
        );

        vaultIt.each([
          ['July', new Date(2026, 6, 15, 12, 0), '2026'],
          ['October', new Date(2026, 9, 15, 12, 0), '2026'],
          ['January', new Date(2026, 0, 15, 12, 0), '2025'],
        ])('shows a year in the opening view in %s', async (_name, at, year) => {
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
          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          await fireEvent(view.getByTestId('activity-heatmap-scroll'), 'layout', {
            nativeEvent: { layout: { width: VIEWPORT, height: 100, x: 0, y: 0 } },
          });

          expect(view.getByTestId('activity-heatmap-year')).toHaveTextContent(year);
        });

        vaultIt('follows the scroll back to the first column', async () => {
          jest.setSystemTime(new Date(2026, 8, 23, 12, 0));

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );
          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          const scroll = view.getByTestId('activity-heatmap-scroll');
          await fireEvent(scroll, 'layout', {
            nativeEvent: { layout: { width: VIEWPORT, height: 100, x: 0, y: 0 } },
          });
          expect(view.getByTestId('activity-heatmap-year')).toHaveTextContent('2026');

          await fireEvent.scroll(scroll, {
            nativeEvent: {
              contentOffset: { x: 0, y: 0 },
              contentSize: { width: 624, height: 84 },
              layoutMeasurement: { width: VIEWPORT, height: 84 },
            },
          });

          expect(view.getByTestId('activity-heatmap-year')).toHaveTextContent('2025');
        });
      });

      describe('ActivityHeatmap in the app language', () => {
        beforeAll(async () => {
          await initialiseI18n();
          await changeLanguage('de-DE');
        });
        afterAll(async () => {
          await changeLanguage('en-US');
        });

        vaultIt('names months and weekdays in that language', async () => {
          jest.setSystemTime(new Date(2026, 9, 15, 12, 0));

          const view = await render(
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} />}
            </WithScreenRead>,
            { wrapper }
          );

          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
          expect(view.getByText('Mo')).toBeTruthy();
          expect(view.getByText('Mi')).toBeTruthy();
          expect(view.getByText('Okt')).toBeTruthy();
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
      const EMPTY_DAY = localDay(NOW, -3);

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

      /** Twenty active days, every third day back from yesterday. */
      const TWENTY_DAYS = Array.from({ length: 20 }, (_, i) => ({
        date: localDay(NOW, -1 - 3 * i),
        intensity: 1,
        maxDuration: 30 * 60,
        totalDuration: 30 * 60,
        activityCount: 1,
      }));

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

      const step = async (node: ReactTestInstance, actionName: string) => {
        await act(async () => {
          node.props.onAccessibilityAction({ nativeEvent: { actionName } });
        });
      };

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

      describe('ActivityHeatmap legend', () => {
        vaultIt('names the daily time and its four bins', async () => {
          const view = await renderHeatmap();

          expect(view.getByText('Daily time')).toBeTruthy();
          expect(view.getByText('Up to 45 min')).toBeTruthy();
          expect(view.getByText('45 min to 1.5 h')).toBeTruthy();
          expect(view.getByText('1.5 to 2.5 h')).toBeTruthy();
          expect(view.getByText('Over 2.5 h')).toBeTruthy();
          expect(view.queryByText('Less')).toBeNull();
          expect(view.queryByText('More')).toBeNull();
        });
      });

      describe('ActivityHeatmap labels', () => {
        vaultIt(
          'sets the month, weekday and legend labels at the chart label size or above',
          async () => {
            const view = await renderHeatmap();

            for (const part of [
              'activity-heatmap-months',
              'activity-heatmap-gutter',
              'activity-heatmap-legend',
            ]) {
              const labels = view.getByTestId(part).findAll((node) => node.type === Text);
              expect(labels.length).toBeGreaterThan(0);
              for (const label of labels) {
                const style = StyleSheet.flatten(label.props.style) as { fontSize?: number };
                expect(style.fontSize).toBeGreaterThanOrEqual(chartStyles.chartLabel.fontSize);
              }
            }
          }
        );
      });

      describe('ActivityHeatmap days', () => {
        vaultIt('leaves a day with no activity out of the cells', async () => {
          const view = await renderHeatmap();

          expect(
            view.queryByTestId(`activity-heatmap-day-${EMPTY_DAY}`, { includeHiddenElements: true })
          ).toBeNull();
        });

        vaultIt('reads no activity, whatever is pressed', async () => {
          const view = await renderHeatmap();

          await fireEvent.press(dayCell(view, ONE_RIDE));
          await act(async () => {});

          expect(engine.getFeedCards).not.toHaveBeenCalled();
        });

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

        vaultIt('mounts no day controls while the grid is held undrawn', async () => {
          const view = await renderHeatmap({ drawn: false });

          expect(
            view.queryByTestId(`activity-heatmap-day-${ONE_RIDE}`, { includeHiddenElements: true })
          ).toBeNull();
          expect(view.queryByRole('adjustable')).toBeNull();
        });
      });

      describe('ActivityHeatmap header subtitle', () => {
        const subtitle = (view: Awaited<ReturnType<typeof render>>) =>
          view.getByTestId('activity-heatmap-header-subtitle');

        vaultIt('states the range while no day is held', async () => {
          const view = await renderHeatmap();

          expect(subtitle(view)).toHaveTextContent(/ to /);
          expect(subtitle(view)).not.toHaveTextContent(formatFullDate(ONE_RIDE));
        });

        vaultIt('reserves no height for a second line', async () => {
          const view = await renderHeatmap();
          const style = StyleSheet.flatten(subtitle(view).props.style);

          expect(style.minHeight).toBeUndefined();
          expect(subtitle(view).props.numberOfLines).toBeUndefined();
        });

        vaultIt(
          'keeps the range and states the pressed day in the panel after the grid',
          async () => {
            const view = await renderHeatmap();
            const range = subtitle(view).props.children;

            await fireEvent.press(dayCell(view, ONE_RIDE));
            await act(async () => {});

            expect(subtitle(view).props.children).toBe(range);
            expect(view.getByTestId('activity-heatmap-day-line')).toHaveTextContent(
              new RegExp(`^${formatFullDate(ONE_RIDE)} · 1 activity · `)
            );
          }
        );

        vaultIt('keeps the panel and its cell count while days are pressed in turn', async () => {
          const view = await renderHeatmap();
          const cellCount = () => view.queryAllByTestId(/^activity-heatmap-day-cell-/).length;
          const before = cellCount();

          await fireEvent.press(dayCell(view, ONE_RIDE));
          await act(async () => {});
          const held = cellCount();
          await fireEvent.press(dayCell(view, ONE_RIDE));

          expect(view.getByTestId('activity-heatmap-day-panel')).toBeTruthy();
          expect(held).toBe(before);
          expect(cellCount()).toBe(before);
        });
      });

      describe('ActivityHeatmap days for a screen reader', () => {
        vaultIt(
          'is one adjustable element over twenty active days, with no day cell of its own',
          async () => {
            heatmapDays.mockReturnValueOnce(TWENTY_DAYS);
            const view = await renderHeatmap();

            expect(view.queryAllByRole('button', { name: /activity/ })).toHaveLength(0);
            for (const day of TWENTY_DAYS) {
              expect(isHiddenFromAccessibility(dayCell(view, day.date))).toBe(true);
            }
            const calendar = view.getAllByRole('adjustable');
            expect(calendar).toHaveLength(1);
            expect(
              calendar[0].props.accessibilityActions.map((a: { name: string }) => a.name)
            ).toEqual(expect.arrayContaining(['increment', 'decrement']));
          }
        );

        it('holds the latest active day and reads its date, count and total time', async () => {
          const view = await renderHeatmap();

          const calendar = view.getByRole('adjustable');
          expect(calendar.props.accessibilityLabel).toBe('Activity calendar');
          expect(calendar.props.accessibilityValue).toEqual({
            text: 'Jun 16, 2026, 1 activity, 1 h 5 min in total',
          });
        });

        vaultIt(
          'steps back and forward through the active days and stops at either end',
          async () => {
            const view = await renderHeatmap();
            const value = () => view.getByRole('adjustable').props.accessibilityValue.text;

            await step(view.getByRole('adjustable'), 'increment');
            expect(value()).toBe('Jun 16, 2026, 1 activity, 1 h 5 min in total');

            await step(view.getByRole('adjustable'), 'decrement');
            expect(value()).toBe('Jun 15, 2026, 2 activities, 1 h 50 min in total');

            await step(view.getByRole('adjustable'), 'decrement');
            expect(value()).toBe('Jun 15, 2026, 2 activities, 1 h 50 min in total');

            await step(view.getByRole('adjustable'), 'increment');
            expect(value()).toBe('Jun 16, 2026, 1 activity, 1 h 5 min in total');
          }
        );

        vaultIt('marks the day it holds on the grid', async () => {
          const view = await renderHeatmap();

          await step(view.getByRole('adjustable'), 'decrement');

          const highlight = view.getByTestId('activity-heatmap-highlight', {
            includeHiddenElements: true,
          });
          const cell = StyleSheet.flatten(dayCell(view, TWO_RUNS).props.style) as {
            left: number;
            top: number;
          };
          const mark = StyleSheet.flatten(highlight.props.style) as { left: number; top: number };
          expect(mark.left - cell.left).toBe(mark.top - cell.top);
          expect(Math.abs(mark.left - cell.left)).toBeLessThan(4);
        });

        vaultIt('selects the day it holds when activated, and opens nothing', async () => {
          const onDaySelect = jest.fn();
          const view = await renderHeatmap({ onDaySelect });

          await step(view.getByRole('adjustable'), 'activate');
          await act(async () => {});

          expect(onDaySelect).toHaveBeenLastCalledWith(ONE_RIDE);
          expect(pushedRoutes()).toEqual([]);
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

        vaultIt('keeps the day cells and the stepped days beside the plot', async () => {
          const view = await renderHeatmap();

          const plot = view.getByTestId('activity-heatmap-plot');
          expect(
            plot.findAll((node) => node.props.testID === `activity-heatmap-day-${ONE_RIDE}`)
          ).toHaveLength(0);
          expect(
            plot.findAll((node) => node.props.accessibilityRole === 'adjustable')
          ).toHaveLength(0);
          expect(dayCell(view, ONE_RIDE)).toBeTruthy();
        });
      });
    });

    /**
     * Scenario: the fitness screen read throws, so the calendar has no days to draw.
     *
     * Expected behaviour: the calendar says the read failed and offers Retry, as the
     * weekly card does, rather than telling the athlete to complete activities. A
     * retry that succeeds draws the grid.
     */

    describe('read failure', () => {
      const today = new Date().toISOString().slice(0, 10);
      const okRead = fitnessScreenRead({
        heatmap: () => [
          { date: today, intensity: 3, maxDuration: 6000, totalDuration: 6000, activityCount: 1 },
        ],
      });

      let failing = true;
      const engine = {
        subscribe: () => () => {},
        getFitnessScreenData: jest.fn((...args: unknown[]) => {
          if (failing) throw new Error('engine read failed');
          return (okRead as (...a: unknown[]) => unknown)(...args);
        }),
        getFeedCards: jest.fn(() => []),
        rangeCoverage: jest.fn(() => RangeCoverage.Loaded),
      };

      beforeAll(async () => {
        await changeLanguage('en-AU');
      });

      afterAll(async () => {
        await changeLanguage('en-US');
      });

      beforeEach(() => {
        failing = true;
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      function mount() {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(
          <QueryClientProvider client={client}>
            <WithScreenRead>{(training) => <ActivityHeatmap training={training} />}</WithScreenRead>
          </QueryClientProvider>
        );
      }

      describe('ActivityHeatmap read failure', () => {
        vaultIt('shows the failure and Retry, not the empty prompt', async () => {
          const view = await mount();
          await waitFor(() => expect(view.getByTestId('activity-heatmap-failed')).toBeTruthy());
          expect(view.queryByText(/complete/i)).toBeNull();
        });

        vaultIt('draws the grid after Retry succeeds', async () => {
          const view = await mount();
          await waitFor(() => expect(view.getByTestId('activity-heatmap-failed')).toBeTruthy());
          failing = false;
          fireEvent.press(view.getByText(/retry/i));
          await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
        });
      });
    });
  });

  vaultDescribe('ActivityHeatmap', () => {
    beforeAll(() => {
      useVariant('expo-router', 1);
      useVariant('react-native-iap', 0);
      useVariant('@expo/vector-icons/MaterialCommunityIcons', 1);
    });

    describe('activityHeatmapFirstFrame', () => {
      /**
       * Scenario: the fitness tab's calendar card mounts with its read already
       * cached, so it has its data on the first commit.
       *
       * Expected behaviour: until the screen's stage for its canvas, the card paints
       * its count and a placeholder the size of the grid with no Skia canvas in it,
       * so the canvas landing moves nothing; on that stage the grid is drawn.
       */

      beforeAll(async () => {
        await initialiseI18n();
      });

      beforeEach(() => {
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      it('paints the count and a grid-sized placeholder before its canvas, then draws the grid', async () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const card = (drawn: boolean) => (
          <QueryClientProvider client={client}>
            <WithScreenRead>
              {(training) => <ActivityHeatmap training={training} drawn={drawn} />}
            </WithScreenRead>
          </QueryClientProvider>
        );

        // Warm the screen read, as an earlier mount or another card would have.
        const warm = await render(card(true));
        await waitFor(() => expect(screen.getByTestId('activity-heatmap-count')).toBeTruthy());
        await warm.unmount();

        const view = await render(card(false));
        expect(screen.getByTestId('activity-heatmap-count')).toBeTruthy();
        const placeholder = StyleSheet.flatten(
          screen.getByTestId('activity-heatmap-placeholder').props.style
        );
        expect(placeholder.width).toBe(HEATMAP_WEEKS * HEATMAP_PITCH);
        expect(placeholder.height).toBe(7 * HEATMAP_PITCH);
        expect(screen.queryAllByTestId('skia-canvas')).toHaveLength(0);

        await view.rerender(card(true));
        expect(screen.queryAllByTestId('skia-canvas')).toHaveLength(1);
        expect(screen.queryByTestId('activity-heatmap-placeholder')).toBeNull();
      });
    });

    describe('swipeableTabsCalendarGrid', () => {
      /**
       * Scenario: the calendar grid sits on a tab pager's page and scrolls sideways,
       * and a sideways pan on it paged the tabs instead of scrolling the grid.
       *
       * Expected behaviour: the pager's pan waits for the grid's own gesture to fail,
       * so a pan that starts on the grid scrolls it, and only while the grid is mounted.
       */

      beforeAll(async () => {
        await initialiseI18n();
      });

      beforeEach(() => {
        (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
          engine as unknown as ReturnType<typeof getEngine>
        );
      });

      afterEach(() => jest.restoreAllMocks());

      it('makes the pager wait for the calendar grid before it pages', async () => {
        const pans: Pan[] = [];
        const natives: Native[] = [];
        const realPan = Gesture.Pan.bind(Gesture);
        const realNative = Gesture.Native.bind(Gesture);
        jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
          const gesture = realPan();
          pans.push(gesture);
          return gesture;
        });
        jest.spyOn(Gesture, 'Native').mockImplementation(() => {
          const gesture = realNative();
          natives.push(gesture);
          return gesture;
        });

        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        await render(
          <QueryClientProvider client={client}>
            <WithScreenRead>
              {(training) => (
                <SwipeableTabs
                  tabs={TABS}
                  activeTab="calendar"
                  onTabChange={jest.fn()}
                  isDark={false}
                >
                  <ActivityHeatmap training={training} drawn />
                  <React.Fragment />
                </SwipeableTabs>
              )}
            </WithScreenRead>
          </QueryClientProvider>
        );
        await waitFor(() => expect(screen.getByTestId('activity-heatmap-scroll')).toBeTruthy());

        const grid = natives[natives.length - 1];
        expect(grid).toBeDefined();
        expect(pans[pans.length - 1]!.config.requireToFail ?? []).toContain(grid);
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

    vaultIt('ignores an event it does not depend on', async () => {
      await renderHeatmap();
      await waitFor(() => expect(heatmapDays).toHaveBeenCalledTimes(1));

      await emit('sections');
      expect(heatmapDays).toHaveBeenCalledTimes(1);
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

  describe('the fitness screen read behind the calendar cards', () => {
    vaultIt('paints both cards from one call and no per-part read', async () => {
      const view = await renderCards();

      await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
      expect(view.getByText('4h')).toBeTruthy();
      expect(view.getByText('2h')).toBeTruthy();
      expect(engineFitnessCalendarRead.getFitnessScreenData).toHaveBeenCalledTimes(1);
      expect(engineFitnessCalendarRead.getActivityHeatmap).not.toHaveBeenCalled();
      expect(engineFitnessCalendarRead.getMonthlyStats).not.toHaveBeenCalled();
    });

    vaultIt('reads once more when activities change, not once per card', async () => {
      const view = await renderCards();
      await waitFor(() => expect(view.getByText('4h')).toBeTruthy());

      await emit('activities');

      await waitFor(() =>
        expect(engineFitnessCalendarRead.getFitnessScreenData).toHaveBeenCalledTimes(2)
      );
    });

    vaultIt('ignores an event the read does not depend on', async () => {
      const view = await renderCards();
      await waitFor(() => expect(view.getByText('4h')).toBeTruthy());

      await emit('sections');

      expect(engineFitnessCalendarRead.getFitnessScreenData).toHaveBeenCalledTimes(1);
    });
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

  describe('the calendar draws the span the read answers', () => {
    // Sunday 18 October 2026; a first sync holds back to Monday 20 July.
    beforeEach(() => jest.setSystemTime(new Date(2026, 9, 18, 10, 0)));

    function answer(calendarFirstDay: string, calendarOlderOwed: number) {
      engineFitnessCalendarRead.getFitnessScreenData.mockImplementation(
        (_spanDays: number[], windows: FitnessScreenWindows) => ({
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
          calendarFirstDay,
          calendarOlderOwed,
          months: [],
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
        })
      );
    }

    const gridWidth = (view: Awaited<ReturnType<typeof renderCards>>) =>
      StyleSheet.flatten(view.getByTestId('activity-heatmap-months').props.style).width;

    afterEach(() => engineFitnessCalendarRead.getFitnessScreenData.mockReset());

    vaultIt('draws the weeks from the first day held and counts the older ones owed', async () => {
      answer('2026-07-20', 37);
      const view = await renderCards();

      await waitFor(() => expect(view.getByTestId('activity-heatmap-count')).toBeTruthy());
      expect(gridWidth(view)).toBe(13 * HEATMAP_PITCH);
      expect(view.getByTestId('activity-heatmap-older-owed')).toHaveTextContent(
        '37 older activities this year are not downloaded'
      );
    });

    vaultIt('grows the grid on the read after a widened window, and drops the count', async () => {
      answer('2026-07-20', 37);
      const view = await renderCards();
      await waitFor(() => expect(gridWidth(view)).toBe(13 * HEATMAP_PITCH));

      answer('2025-10-20', 0);
      await emit('activities');

      await waitFor(() => expect(gridWidth(view)).toBe(HEATMAP_WEEKS * HEATMAP_PITCH));
      expect(view.queryByTestId('activity-heatmap-older-owed')).toBeNull();
    });

    vaultIt('names one older activity in the singular', async () => {
      answer('2026-07-20', 1);
      const view = await renderCards();

      await waitFor(() =>
        expect(view.getByTestId('activity-heatmap-older-owed')).toHaveTextContent(
          '1 older activity this year is not downloaded'
        )
      );
    });
  });
});
