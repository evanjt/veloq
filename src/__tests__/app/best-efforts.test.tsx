import React from 'react';
import { StyleSheet, Text, type TextStyle, type ViewStyle } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import BestEffortsScreen from '@/app/best-efforts';
import { ValueRow } from '@/shared/ui/ValueRow';
import { ClimbingBestRows } from '@/features/fitness/components/ClimbingBestRows';
import type { ClimbBest } from '@/features/stats';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { fitness } from 'veloqrs';
import { initialiseI18n } from '@/i18n';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import type { EngineBodyStatus } from '@/shared/native/engineBodies';
import { themePalette, verdictColor } from '@/theme';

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
                { sport: 'Swim', fetched: true, efforts: [] },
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
                { sport: 'Swim', fetched: true, efforts: [] },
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

function stylesUnder(row: ReactTestInstance): (ViewStyle & TextStyle)[] {
  const out: (ViewStyle & TextStyle)[] = [];
  const walk = (node: ReactTestInstance | string) => {
    if (typeof node === 'string') return;
    if (typeof node.type === 'string') {
      out.push((StyleSheet.flatten(node.props.style) ?? {}) as ViewStyle & TextStyle);
    }
    node.children.forEach(walk);
  };
  walk(row);
  return out;
}

function expectNoFixedWidth(row: ReactTestInstance) {
  const widths = stylesUnder(row)
    .map((style) => style.width)
    .filter((width) => typeof width === 'number');
  expect(widths).toEqual([]);
}

let mockParams: { period?: string } = {};

const mockUseBestEfforts = jest.fn((_days: number, _shown: unknown) => ({
  data: { sports: [], climbing: [] },
  isLoading: false,
  error: null,
  curves: {},
}));

function selected(id: string): boolean | undefined {
  return screen.getByTestId(`best-efforts-range-${id}`).props.accessibilityState?.selected;
}

const NOT_DOWNLOADED = 'statsScreen.curveNotDownloaded';

const NO_DATA = 'statsScreen.noEffortData';

const mockRetryRide = jest.fn();

const mockRideStatus: { current: EngineBodyStatus } = { current: 'timedOut' };

function mockRead() {
  return {
    data: {
      sports: [
        { sport: 'Ride', fetched: false, efforts: [{ label: '5m', checkpoint: 300 }] },
        { sport: 'Run', fetched: true, efforts: [{ label: '5K', checkpoint: 5000 }] },
        {
          sport: 'Swim',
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

function renderScreen() {
  return render(<BestEffortsScreen />);
}

function rideSection() {
  return screen.getByTestId('best-efforts-section-Cycling');
}

const THROWN = { tag: 'Database', inner: { msg: 'disk' } };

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
          fetched: true,
          efforts: [{ label: '5m', checkpoint: 300, value: 310, activityId: 'ride-a' }],
        },
        { sport: 'Run', fetched: true, efforts: [] },
        { sport: 'Swim', fetched: true, efforts: [] },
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
      vaultIt('sizes its columns from content and keeps the value whole', async () => {
        await render(
          <ValueRow
            testID="row"
            label="Ironman"
            value="1:32:45"
            secondary="0:57 /100m"
            valueColor="#000"
            isLast
          />
        );

        expectNoFixedWidth(screen.getByTestId('row'));

        const value = StyleSheet.flatten(screen.getByText('1:32:45', { exact: true }).props.style);
        expect(value.fontVariant).toContain('tabular-nums');

        const valueColumn = screen.getByTestId('row-value');
        expect(StyleSheet.flatten(valueColumn.props.style).flexShrink).toBe(0);
      });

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

    describe('the surfaces that draw a best', () => {
      vaultIt('draw Best Efforts rows with no fixed column', async () => {
        await render(<BestEffortsScreen />);

        expectNoFixedWidth(screen.getByTestId('best-efforts-row-Swimming-3800'));
        expectNoFixedWidth(screen.getByTestId('best-efforts-row-Swimming-400'));
      });

      vaultIt('draw one not-downloaded caption per card and none inside its rows', async () => {
        await initialiseI18n('en-GB');
        await render(<BestEffortsScreen />);

        const swimming = screen.getByTestId('best-efforts-section-Swimming');
        expect(
          within(swimming).getByTestId('best-efforts-activities-not-downloaded-Swimming')
        ).toHaveTextContent('2 of these bests come from activities not downloaded yet');
        expect(within(swimming).queryAllByText("This activity hasn't come down yet")).toHaveLength(
          0
        );
        expect(within(swimming).getByTestId('best-efforts-no-effort-Swimming')).toHaveTextContent(
          'No effort yet: 1.5K'
        );
      });

      vaultIt('draw climbing rows with no fixed column', async () => {
        const bests = [
          { label: '60m', windowS: 3600, vam: 1250, wattsPerKg: 3.4, activityId: 'long-swim' },
        ] as ClimbBest[];
        await render(<ClimbingBestRows bests={bests} />);

        expectNoFixedWidth(screen.getByTestId('season-bests-climbing-3600'));
      });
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
        await render(<BestEffortsScreen />);
        await fireEvent.press(screen.getByTestId('best-efforts-range-1y'));

        expect(begin).toHaveBeenCalledTimes(1);
        expect(begin.mock.invocationCallOrder[0]).toBeLessThan(
          mockUseBestEfforts.mock.invocationCallOrder[0] as number
        );
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(365, expect.anything());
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
        await render(<BestEffortsScreen />);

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
        await render(<BestEffortsScreen />);

        expect(shining()).toEqual([]);
      });
    });

    describe('the period Best Efforts opens on', () => {
      it('is the one its link names', async () => {
        mockParams = { period: '1y' };
        await render(<BestEffortsScreen />);

        expect(selected('1y')).toBe(true);
        expect(selected('6m')).toBe(false);
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(365, expect.anything());
      });

      it.each([
        ['no period', {}],
        ['an unknown period', { period: '2y' }],
      ])('is the default for a link with %s', async (_name, params) => {
        mockParams = params;
        await render(<BestEffortsScreen />);

        expect(selected('6m')).toBe(true);
        expect(mockUseBestEfforts).toHaveBeenLastCalledWith(180, expect.anything());
      });
    });
  });
});

vaultDescribe('best-efforts', () => {
  beforeAll(() => {
    useVariant('@/features/stats/hooks/useBestEfforts', 2);
    useVariant('@/shared/storage', 1);
  });

  describe('bestEffortsClimbingExperimental', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('@/features/stats/hooks/useBestEfforts', 2);
      useVariant('react-i18next', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: climbing bests are an experimental feature, off by default.
     *
     * Expected behaviour: Best Efforts draws no climbing card while the feature is off, and one per
     * climbing sport with it on.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeEach(() => {
      useDebugStore.setState({ experimentalFeatures: {} });
    });

    describe('climbing bests on Best Efforts', () => {
      it('draws no climbing card while the feature is off', async () => {
        await render(<BestEffortsScreen />);

        expect(screen.getByTestId('best-efforts-section-Cycling')).toBeTruthy();
        expect(screen.queryByTestId('best-efforts-climbing-Cycling')).toBeNull();
        expect(screen.queryByText('Climbing')).toBeNull();
      });

      it('draws the climbing card with the feature on', async () => {
        useDebugStore.setState({ experimentalFeatures: { climbingBests: true } });
        await render(<BestEffortsScreen />);

        expect(screen.getByTestId('best-efforts-climbing-Cycling')).toBeTruthy();
      });
    });
  });

  describe('bestEffortsNotDownloaded', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 3);
      useVariant('react-i18next', 1);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: a sport's curve on Best Efforts that was never fetched, whose
     * on-demand wait then ran out or was refused. The screen said "No best effort
     * data available", which reads as an athlete with no efforts, and offered no
     * way to ask again.
     *
     * Expected behaviour: a curve never fetched says it was not downloaded, with a
     * Retry once the wait is over that asks for it again. A fetched curve with no
     * efforts keeps the no-data line.
     */

    /** Cycling never fetched, running fetched with no efforts, swimming fetched with one. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockRideStatus.current = 'timedOut';
    });

    describe('a Best Efforts curve that was never fetched', () => {
      it.each<EngineBodyStatus>(['timedOut', 'refused'])(
        'says not downloaded with a Retry that asks again once the wait is %s',
        async (status) => {
          mockRideStatus.current = status;
          await renderScreen();

          const section = rideSection();
          expect(screen.getByTestId('best-efforts-not-downloaded-Cycling')).toBeTruthy();
          expect(section).toHaveTextContent(new RegExp(NOT_DOWNLOADED));
          expect(section).not.toHaveTextContent(new RegExp(NO_DATA));

          await fireEvent.press(screen.getByTestId('best-efforts-not-downloaded-Cycling-retry'));
          expect(mockRetryRide).toHaveBeenCalledTimes(1);
        }
      );

      it('waits without a Retry while the curve is still being fetched', async () => {
        mockRideStatus.current = 'waiting';
        await renderScreen();

        expect(screen.queryByTestId('best-efforts-not-downloaded-Cycling')).toBeNull();
        expect(screen.queryByTestId('best-efforts-not-downloaded-Cycling-retry')).toBeNull();
        expect(rideSection()).not.toHaveTextContent(new RegExp(NO_DATA));
      });

      it('keeps the no-data line for a fetched curve with no efforts', async () => {
        await renderScreen();

        const run = screen.getByTestId('best-efforts-section-Running');
        expect(run).toHaveTextContent(new RegExp(NO_DATA));
        expect(screen.queryByTestId('best-efforts-not-downloaded-Running')).toBeNull();
      });

      it('titles every sport card as a heading, so a screen reader can skim between them', async () => {
        await renderScreen();

        expect(screen.getByRole('header', { name: 'bestEffortsScreen.powerBests' })).toBeTruthy();
        expect(screen.getByRole('header', { name: 'filters.running' })).toBeTruthy();
      });
    });
  });

  describe('bestEffortsReadFailure', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 4);
      useVariant('react-i18next', 1);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: the engine throws while Best Efforts reads its bests.
     *
     * Expected behaviour: a thrown bests read shows one failure with a Retry that
     * reads again, in place of cards that each claim their curve was never
     * downloaded. A read that answers names no activity for a best the device
     * does not hold, and that row says so.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      mockReadError.current = null;
    });

    describe('a Best Efforts read that threw', () => {
      it('shows one failure with a Retry in place of the sport and climbing cards', () => {
        mockReadError.current = THROWN;
        render(<BestEffortsScreen />);

        expect(screen.getByTestId('best-efforts-read-failed')).toBeTruthy();
        expect(screen.getByText('engine.failure.database')).toBeTruthy();
        for (const sport of ['Cycling', 'Running', 'Swimming']) {
          expect(screen.queryByTestId(`best-efforts-not-downloaded-${sport}`)).toBeNull();
          expect(screen.queryByTestId(`best-efforts-section-${sport}`)).toBeNull();
        }
        expect(screen.queryByTestId('best-efforts-climbing-Cycling')).toBeNull();

        fireEvent.press(screen.getByText('common.retry'));
        expect(mockRefetch).toHaveBeenCalledTimes(1);
      });
    });

    describe('a best whose activity the device does not hold', () => {
      it('still says not downloaded for a best whose activity the read did not find', () => {
        render(<BestEffortsScreen />);

        expect(screen.getByTestId('best-efforts-activities-not-downloaded-Cycling')).toBeTruthy();
      });
    });
  });

  describe('bestEffortsRowLabel', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 5);
      useVariant('react-i18next', 0);
      useVariant('expo-router', 0);
    });

    /**
     * Scenario: a Best Efforts row tied to a cached activity is one pressable, so a
     * screen reader speaks its label in place of what the row draws.
     *
     * Expected behaviour: the label carries the duration, the value with its unit,
     * the activity name and its date, the strings the row draws.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe('a Best Efforts row tied to a cached activity', () => {
      it('speaks the duration, the watts, the activity name and the date', () => {
        render(<BestEffortsScreen />);

        const row = screen.getByTestId('best-efforts-row-Cycling-300');
        expect(row.props.accessibilityLabel).toBe('5 min, 312 W, Lantern Loop, 2026-03-03');
      });

      // A run distance leads with its finish time over its pace, and is spoken in the same order.
      it('speaks the elapsed time and the pace in the order a run row draws them', () => {
        render(<BestEffortsScreen />);

        const drawn = screen
          .getByTestId('best-efforts-row-Running-5000-value')
          .findAllByType(Text)
          .map((node) => node.props.children as string);
        expect(drawn).toEqual(['23:48', expect.stringMatching(/^\d+:\d{2}\/(km|mi)$/)]);
        const label = screen.getByTestId('best-efforts-row-Running-5000').props
          .accessibilityLabel as string;
        expect(label).toBe(`5K, ${drawn.join(', ')}, Harbour Steps, 2026-04-09`);
      });
    });
  });

  describe('a new best effort', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 6);
      useVariant('react-i18next', 0);
      useVariant('expo-router', 0);
    });

    let now: jest.SpyInstance<number, []>;
    beforeEach(() => {
      now = jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 8, 20, 12));
    });

    afterEach(() => {
      now.mockRestore();
    });

    /**
     * Scenario: a Best Efforts row whose best is new since the last visit dated its
     * activity by the day, so a best set this morning read like one set in April.
     *
     * Expected behaviour: the new row's date line says how long before now its
     * activity started, in the record tone. Every other row keeps its day in the
     * secondary tone.
     */
    it('draws its date line as the time since the start, in the record tone', () => {
      render(<BestEffortsScreen />);

      const row = screen.getByTestId('best-efforts-row-Cycling-300');
      const since = within(row).getByText('5 hours ago');
      expect(StyleSheet.flatten(since.props.style).color).toBe(verdictColor('record', false));
    });

    it('keeps the day on the date line of a best that is not new', () => {
      render(<BestEffortsScreen />);

      const row = screen.getByTestId('best-efforts-row-Running-5000');
      const day = within(row).getByText('2026-04-09');
      expect(StyleSheet.flatten(day.props.style).color).toBe(themePalette(false).textSecondary);
    });
  });

  describe('bestEffortsSubtitle', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/stats/hooks/useBestEfforts', 2);
      useVariant('react-i18next', 0);
      useVariant('expo-router', 1);
    });

    /**
     * Scenario: Best Efforts on a trailing window called its bests personal records, and the best of
     * seven days is not one. A footnote under the list told the athlete to tap a row, which each
     * row's chevron already shows and which rows with no source activity do not honour.
     *
     * Expected behaviour: a trailing window draws no subtitle, since the range control
     * above it already names the window. The whole history keeps "personal records", and no
     * tap-a-row footnote is drawn.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    describe('the Best Efforts subtitle', () => {
      it('draws no subtitle on a trailing window, and never calls its bests records', async () => {
        mockParams = { period: '7d' };
        await render(<BestEffortsScreen />);

        expect(screen.queryByText('Bests from the last 7 days.')).toBeNull();
        expect(screen.queryByText(/record/i)).toBeNull();
      });

      it('keeps personal records for the whole history', async () => {
        mockParams = { period: 'all' };
        await render(<BestEffortsScreen />);

        expect(screen.getByText(/^Personal records/)).toBeTruthy();
      });

      it('draws no tap-a-row footnote', async () => {
        mockParams = { period: '6m' };
        await render(<BestEffortsScreen />);

        expect(screen.queryByText(/tap a row/i)).toBeNull();
      });
    });
  });
});
