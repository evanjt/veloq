import { fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BestEffortsScreen from '@/app/best-efforts';
import { ValueRow } from '@/shared/ui/ValueRow';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { fitness } from 'veloqrs';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/features/stats/hooks/useBestEfforts', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/stats/hooks/useBestEfforts',
    [
      () => ({
        useBestEfforts: () => ({
          data: {
            sports: [
              {
                sport: 'Swim',
                held: true,
                fetched: true,
                // Kind 1 is `BestEffortKind.Distance`.
                efforts: [
                  {
                    kind: 1,
                    checkpoint: 3800,
                    value: 0.7,
                    time: 5565,
                    activityId: 'long-swim',
                    activity: {
                      activityId: 'long-swim',
                      name: 'Lake crossing',
                      date: 1_772_524_800,
                    },
                  },
                  { kind: 1, checkpoint: 400, value: 1.2, time: 333 },
                  { kind: 1, checkpoint: 200, value: 0.9, time: 222 },
                  { kind: 1, checkpoint: 1500, value: null },
                ],
              },
            ],
            climbing: [],
          },
          isLoading: false,
          error: null,
          curves: { Swim: { fetched: true, status: 'idle', retry: jest.fn() } },
        }),
      }),
      () => ({
        useBestEfforts: (days: number, shown: unknown) => mockUseBestEfforts(days, shown),
      }),
      () => ({
        useBestEfforts: () => ({
          data: { sports: [], climbing: [] },
          isLoading: false,
          error: null,
          curves: {},
        }),
      }),
      () => ({
        useBestEfforts: () => mockRead(),
      }),
      () => ({
        useBestEfforts: () => mockReadBestEffortsReadFailure(),
      }),
      () => {
        const { FfiBestEffortKind } = jest.requireActual('@/__tests__/__shared__/veloqrsStub');
        return {
          useBestEfforts: () => ({
            data: {
              sports: [
                {
                  sport: 'Ride',
                  held: true,
                  fetched: true,
                  efforts: [
                    {
                      kind: FfiBestEffortKind.Duration,
                      checkpoint: 300,
                      value: 312.4,
                      activityId: 'ride-1',
                      activity: { activityId: 'ride-1', name: 'Lantern Loop', date: 1_772_524_800 },
                    },
                  ],
                },
                {
                  sport: 'Run',
                  held: true,
                  fetched: true,
                  efforts: [
                    {
                      kind: FfiBestEffortKind.Distance,
                      checkpoint: 5000,
                      value: 3.5,
                      time: 1428,
                      paceMetricText: '4:46',
                      paceImperialText: '7:40',
                      activityId: 'run-1',
                      activity: { activityId: 'run-1', name: 'Harbour Steps', date: 1_775_721_600 },
                    },
                  ],
                },
                { sport: 'Swim', held: true, fetched: true, efforts: [] },
              ],
              climbing: [],
            },
            isLoading: false,
            error: null,
            curves: {
              Ride: { fetched: true, status: 'idle', retry: jest.fn() },
              Run: { fetched: true, status: 'idle', retry: jest.fn() },
              Swim: { fetched: true, status: 'idle', retry: jest.fn() },
            },
          }),
        };
      },
      () => {
        const { FfiBestEffortKind } = jest.requireActual('@/__tests__/__shared__/veloqrsStub');
        // Five hours before the clock the test fixes, 2026-09-20 12:00 UTC.
        const fiveHoursBeforeClock = Date.UTC(2026, 8, 20, 7) / 1000;
        return {
          useBestEfforts: () => ({
            data: {
              sports: [
                {
                  sport: 'Ride',
                  held: true,
                  fetched: true,
                  efforts: [
                    {
                      kind: FfiBestEffortKind.Duration,
                      checkpoint: 300,
                      value: 312.4,
                      isNew: true,
                      activityId: 'ride-new',
                      activity: {
                        activityId: 'ride-new',
                        name: 'Lantern Loop',
                        date: fiveHoursBeforeClock,
                      },
                    },
                  ],
                },
                {
                  sport: 'Run',
                  held: true,
                  fetched: true,
                  efforts: [
                    {
                      kind: FfiBestEffortKind.Distance,
                      checkpoint: 5000,
                      value: 3.5,
                      time: 1428,
                      paceMetricText: '4:46',
                      paceImperialText: '7:40',
                      isNew: false,
                      activityId: 'run-1',
                      activity: { activityId: 'run-1', name: 'Harbour Steps', date: 1_775_721_600 },
                    },
                  ],
                },
                { sport: 'Swim', held: true, fetched: true, efforts: [] },
              ],
              climbing: [],
            },
            isLoading: false,
            error: null,
            curves: {
              Ride: { fetched: true, status: 'idle', retry: jest.fn() },
              Run: { fetched: true, status: 'idle', retry: jest.fn() },
              Swim: { fetched: true, status: 'idle', retry: jest.fn() },
            },
          }),
        };
      },
    ]
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => jest.requireActual('expo-router'),
    () => ({
      ...jest.requireActual('expo-router'),
      useLocalSearchParams: () => mockParams,
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn(async () => null),
        setSetting: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

let mockParams: { period?: string } = {};

const mockUseBestEfforts = jest.fn((_days: number, _shown: unknown): Record<string, unknown> => ({
  data: { sports: [], climbing: [] },
  isLoading: false,
  error: null,
  curves: {},
}));

function selected(id: string): boolean | undefined {
  return screen.getByTestId(`best-efforts-range-${id}`).props.accessibilityState?.selected;
}

/** The page under a query provider, as the app root gives it: the visit clears the cache. */
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <BestEffortsScreen />
    </QueryClientProvider>
  );
}

const mockRetryRide = jest.fn();

const mockRideStatus: { current: EngineBodyStatus } = { current: 'timedOut' };

function mockRead() {
  return {
    data: {
      sports: [
        { sport: 'Ride', held: true, fetched: false, efforts: [{ label: '5m', checkpoint: 300 }] },
        { sport: 'Run', held: true, fetched: true, efforts: [{ label: '5K', checkpoint: 5000 }] },
        {
          sport: 'Swim',
          held: true,
          fetched: true,
          efforts: [{ label: '400m', checkpoint: 400, value: 1.2, time: 333 }],
        },
      ],
      climbing: [],
    },
    isLoading: false,
    error: null,
    curves: {
      Ride: { fetched: false, status: mockRideStatus.current, retry: mockRetryRide },
      Run: { fetched: true, status: 'idle', retry: jest.fn() },
      Swim: { fetched: true, status: 'idle', retry: jest.fn() },
    },
  };
}

const mockReadError: { current: unknown } = { current: null };

const mockRefetch = jest.fn();

const unfetched = { fetched: false, status: 'idle', retry: jest.fn() };

function mockReadBestEffortsReadFailure() {
  if (mockReadError.current != null) {
    return {
      data: undefined,
      isLoading: false,
      error: mockReadError.current,
      refetch: mockRefetch,
      curves: { Ride: unfetched, Run: unfetched, Swim: unfetched },
    };
  }
  return {
    data: {
      sports: [
        {
          sport: 'Ride',
          held: true,
          fetched: true,
          efforts: [{ label: '5m', checkpoint: 300, value: 310, activityId: 'ride-a' }],
        },
        { sport: 'Run', held: true, fetched: true, efforts: [] },
        { sport: 'Swim', held: true, fetched: true, efforts: [] },
      ],
      climbing: [],
    },
    isLoading: false,
    error: null,
    refetch: mockRefetch,
    curves: {
      Ride: { ...unfetched, fetched: true },
      Run: { ...unfetched, fetched: true },
      Swim: { ...unfetched, fetched: true },
    },
  };
}

afterAll(settleVariants);

describe('best-efforts', () => {
  beforeAll(() => {
    useVariant('@/features/stats/hooks/useBestEfforts', 0);
    useVariant('@/shared/storage', 0);
  });

  describe('bestEffortRow', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/useBestEfforts', 0);
      useVariant('react-i18next', 0);
      useVariant('expo-router', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: Best Efforts, Season Bests and the climbing rows each drew a best
     * in a 48 dp label column and a 100 dp value column. At a large system text
     * size a time such as 1:32:45 in bold no longer fits 100 dp, so it wrapped
     * mid-value or ran into the activity name.
     *
     * Expected behaviour: one row draws a best on all three surfaces, and its
     * columns size from their content: no column carries a fixed width, the value
     * column never shrinks below its value, and the value uses tabular figures.
     */

    /** Every host element under a row, with its flattened style. */

    describe('ValueRow', () => {
      it('opens its activity from the whole row and states its date', async () => {
        const push = jest.spyOn(require('expo-router').router, 'push').mockImplementation(() => {});
        await render(
          <ValueRow
            testID="row"
            label="5K"
            value="4:10 /km"
            valueColor="#000"
            isLast={false}
            activity={{ id: 'reef-run', name: 'Reef loop', date: '9 Jan' }}
          />
        );

        expect(screen.getByText('9 Jan')).toBeTruthy();
        await fireEvent.press(
          screen.getByRole('button', { name: '5K, 4:10 /km, Reef loop, 9 Jan' })
        );
        expect(push).toHaveBeenCalledWith('/activity/reef-run');
        push.mockRestore();
      });
    });
  });

  describe('a new best on a row', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: a new best changed only its date colour and was not spoken as new.
     *
     * Expected behaviour: a new row carries the shine and says it is a new best in its label,
     * and a row that is not new carries neither.
     */
    it('carries the shine and the spoken label, and an unchanged row neither', async () => {
      const activity = { id: 'reef-run', name: 'Reef loop', date: '2 hours ago' };
      await render(
        <>
          <ValueRow
            testID="fresh"
            label="5K"
            value="19:40"
            valueColor="#000"
            isLast={false}
            isNew
            activity={activity}
          />
          <ValueRow
            testID="old"
            label="10K"
            value="41:10"
            valueColor="#000"
            isLast
            activity={{ ...activity, date: '9 Jan' }}
          />
        </>
      );

      expect(screen.getByTestId('fresh-shine')).toBeTruthy();
      expect(screen.getByTestId('fresh').props.accessibilityLabel).toContain('common.newBest');
      expect(screen.queryByTestId('old-shine')).toBeNull();
      expect(screen.getByTestId('old').props.accessibilityLabel).not.toContain('common.newBest');
    });
  });

  describe('bestEffortsEntryPeriod', () => {
    beforeAll(() => {
      useVariant('@/features/stats/hooks/useBestEfforts', 1);
      useVariant('react-i18next', 1);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: Fitness on 1Y links to Best Efforts. The screen read no params and
     * opened on 6M, so the bests it listed were not the bests Fitness had shown.
     *
     * Expected behaviour: the screen opens on the period its link names, asks the
     * engine for that window, and opens on the default for a link that names none
     * or one it does not offer.
     */

    beforeEach(() => {
      mockUseBestEfforts.mockClear();
      mockParams = {};
    });

    /**
     * Scenario: the engine marks the bests that are new in the reads that follow
     * a visit, and a second visit marks none.
     *
     * Expected behaviour: the page begins one visit when it mounts, ahead of its
     * first read, and a change of period begins no other.
     */
    describe('the visit the page begins', () => {
      it('is one per mount, ahead of the first read', async () => {
        const begin = fitness.beginBestEffortsVisit as jest.Mock;
        begin.mockClear();
        mockParams = {};
        await renderPage();
        await fireEvent.press(screen.getByTestId('best-efforts-range-1y'));

        expect(begin).toHaveBeenCalledTimes(1);
        expect(begin.mock.invocationCallOrder[0]).toBeLessThan(
          mockUseBestEfforts.mock.invocationCallOrder[0] as number
        );
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(365, expect.anything());
      });
    });

    /**
     * Scenario: a runner who has never cycled or swum opened the page and read a
     * Power card and a Swimming card, each saying there was nothing to show.
     *
     * Expected behaviour: only the held sports draw a card, in the usual order, and a
     * library holding nothing draws the one line.
     */
    describe('the cards a library holds', () => {
      const sportRead = (held: Record<string, boolean>) => ({
        data: {
          sports: ['Ride', 'Run', 'Swim'].map((sport) => ({
            sport,
            held: held[sport] === true,
            fetched: true,
            efforts: [],
          })),
          climbing: [],
        },
        isLoading: false,
        error: null,
        curves: {},
      });

      afterEach(() => {
        mockUseBestEfforts.mockImplementation(() => sportRead({}));
      });

      it('draws Running alone for a library of runs', async () => {
        mockUseBestEfforts.mockImplementation(() => sportRead({ Run: true }));
        await renderPage();

        expect(screen.getByTestId('best-efforts-section-Running')).toBeTruthy();
        expect(screen.queryByTestId('best-efforts-section-Cycling')).toBeNull();
        expect(screen.queryByTestId('best-efforts-section-Swimming')).toBeNull();
        expect(screen.queryByTestId('best-efforts-nothing-held')).toBeNull();
      });

      it('draws one line for a library holding none of the three', async () => {
        mockUseBestEfforts.mockImplementation(() => sportRead({}));
        await renderPage();

        expect(screen.getByTestId('best-efforts-nothing-held')).toBeTruthy();
        expect(screen.queryByTestId('best-efforts-section-Running')).toBeNull();
      });
    });

    /**
     * Scenario: a new best in the last month and in the whole history.
     *
     * Expected behaviour: those two chips shine, whichever period is showing, and
     * a read with no new period shines none.
     */
    describe('the period chips a new best changed', () => {
      const readWith = (newPeriods: number[]) => ({
        data: { sports: [], climbing: [], newPeriods },
        isLoading: false,
        error: null,
        curves: {},
      });

      const shining = () =>
        ['7d', '1m', '3m', '6m', '1y', 'all'].filter(
          (id) => screen.queryByTestId(`best-efforts-range-${id}-shine`) !== null
        );

      afterEach(() => {
        mockUseBestEfforts.mockImplementation(() => readWith([]));
      });

      it('shine for the periods the read names, and keep it across a change of period', async () => {
        mockUseBestEfforts.mockImplementation(() => readWith([30, 0]));
        mockParams = {};
        await renderPage();

        expect(shining()).toEqual(['1m', 'all']);
        expect(screen.getByTestId('best-efforts-range-1m').props.accessibilityLabel).toContain(
          'common.newBest'
        );

        await fireEvent.press(screen.getByTestId('best-efforts-range-1y'));
        expect(shining()).toEqual(['1m', 'all']);
      });

      it('shine none when the read names none', async () => {
        mockUseBestEfforts.mockImplementation(() => readWith([]));
        mockParams = {};
        await renderPage();

        expect(shining()).toEqual([]);
      });
    });

    /**
     * Scenario: nothing on the page said which card a new best sat in.
     *
     * Expected behaviour: one line under the chips is always present. It names the sections
     * with a new best, and says nothing is new when none is.
     */
    describe('the line that says what is new', () => {
      const readWithRide = (isNew: boolean) => ({
        data: {
          sports: [
            {
              sport: 'Ride',
              held: true,
              fetched: true,
              efforts: [
                {
                  kind: 0,
                  checkpoint: 300,
                  value: 310,
                  isNew,
                  activityId: 'ride-a',
                  activity: { activityId: 'ride-a', name: 'Lantern Loop', date: 1_772_524_800 },
                },
              ],
            },
          ],
          climbing: [],
        },
        isLoading: false,
        error: null,
        curves: { Ride: { fetched: true, status: 'idle', retry: jest.fn() } },
      });

      afterEach(() => {
        mockUseBestEfforts.mockImplementation(() => readWith([]));
      });
      const readWith = (newPeriods: number[]) => ({
        data: { sports: [], climbing: [], newPeriods },
        isLoading: false,
        error: null,
        curves: {},
      });

      it('names the section holding a new best, and marks its row', async () => {
        mockUseBestEfforts.mockImplementation(() => readWithRide(true) as never);
        mockParams = {};
        await renderPage();

        expect(screen.getByTestId('best-efforts-new-line')).toHaveTextContent(
          'bestEffortsScreen.newSince'
        );
        expect(screen.getByTestId('best-efforts-row-Cycling-300-shine')).toBeTruthy();
      });

      it('says nothing is new when no best is', async () => {
        mockUseBestEfforts.mockImplementation(() => readWithRide(false) as never);
        mockParams = {};
        await renderPage();

        expect(screen.getByTestId('best-efforts-new-line')).toHaveTextContent(
          'bestEffortsScreen.nothingNew'
        );
        expect(screen.queryByTestId('best-efforts-row-Cycling-300-shine')).toBeNull();
      });
    });

    describe('the period Best Efforts opens on', () => {
      it('is the one its link names', async () => {
        mockParams = { period: '1y' };
        await renderPage();

        expect(selected('1y')).toBe(true);
        expect(selected('6m')).toBe(false);
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(365, expect.anything());
      });

      it.each([
        ['no period', {}],
        ['an unknown period', { period: '2y' }],
      ])('is the default for a link with %s', async (_name, params) => {
        mockParams = params;
        await renderPage();

        expect(selected('6m')).toBe(true);
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(180, expect.anything());
      });
    });
  });
});
