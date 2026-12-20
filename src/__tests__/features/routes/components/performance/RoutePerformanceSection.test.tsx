import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { RoutePerformanceSection } from '@/features/routes/components/performance/RoutePerformanceSection';
import { navigateTo } from '@/shared/app/navigation';
import { colors, darkColors } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { getEngine } from '@/shared/native/engine';
import { MapPreferencesProvider } from '@/features/settings/stores/MapPreferencesContext';
import { PerformanceChartPanel } from '@/features/routes/components/section';
import { layoutViews } from '@/__tests__/__shared__/layoutViews';
import { viewOffered } from '@/__tests__/__shared__/performanceViewMenu';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useTheme: () => ({ isDark: mockRoute.isDark }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/app/NetworkContext', () => ({ useIsOnline: () => true }));

jest.mock('@/features/settings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/settings', [
    () => ({
      useMapPreferences: () => ({
        preferences: { smartFallback: 'theme' },
        getStyleForActivity: () => 'light',
      }),
    }),
    () => ({
      useMapPreferences: () => ({
        preferences: { smartFallback: 'theme' },
        getStyleForActivity: () => 'dark',
      }),
    }),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'light',
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'dark',
        }),
      }),
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
    ]
  )
);

jest.mock('@/features/routes/components/section', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/section',
    [
      () => ({
        PerformanceChartPanel: () => null,
      }),
      () => ({
        PerformanceChartPanel: (props: never) => {
          mockPanelProps = props;
          return null;
        },
      }),
      () => jest.requireActual('@/features/routes/components/section'),
    ]
  )
);

jest.mock('@/features/routes/hooks/useSectionDetailData', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDetailData',
    [
      () => ({
        useRouteDetailPerformance: () => ({ data: null, error: undefined }),
      }),
      () => ({
        useRouteDetailPerformance: (...args: unknown[]) => {
          mockRouteRead(...args);
          return { data: mockPerformance, error: undefined };
        },
      }),
      () => jest.requireActual('@/features/routes/hooks/useSectionDetailData'),
      () => ({
        useRouteDetailPerformance: () => ({
          error: undefined,
          data: {
            chartData: {
              hasReverseRuns: false,
              bestTimeIsRecord: true,
              points: [
                ['older', 1, 1300],
                ['mine', 9, 1200],
                ['newer', 12, 1250],
              ].map(([id, day, time]) => ({
                lapId: id,
                activityId: id,
                activityName: `Tidal flats ${id}`,
                activityDate: new Date(2026, 4, day as number).getTime() / 1000,
                speed: 6000 / (time as number),
                sectionTime: time,
                sectionDistance: 6000,
                direction: 'same',
                isBest: id === 'mine',
                outsideDistanceBand: false,
                matchPercentage: 98,
                offScale: 1,
                estimated: false,
              })),
            },
          },
        }),
      }),
    ]
  )
);

jest.mock('@/features/routes/hooks/useRoutePerformances', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useRoutePerformances',
    [
      () => ({
        useRoutePerformances: () => ({
          routeGroup: { id: 'harbour_loop', name: 'Harbour loop', activityCount: 3 },
          performances: [],
          bestForwardRecord: null,
          bestReverseRecord: null,
          bestForwardIsRecord: false,
          bestReverseIsRecord: false,
          currentDirectionBest: null,
          forwardStats: null,
          reverseStats: null,
          currentRank: null,
          attemptCount: 0,
          percentileRank: null,
          trendCurves: [],
          error: undefined,
        }),
      }),
      () => ({
        useRoutePerformances: () => ({
          routeGroup: { id: 'r_1', name: 'Lake loop', activityCount: 4 },
          performances: [],
          currentDirectionBest: null,
          bestForwardRecord: null,
          bestReverseRecord: null,
          bestForwardIsRecord: false,
          bestReverseIsRecord: false,
          forwardStats: null,
          reverseStats: null,
          ...mockStanding,
          percentileRank: null,
          trendCurves: [],
          error: undefined,
        }),
      }),
      () => ({
        useRoutePerformances: () => ({
          routeGroup: { id: 'r_1', name: 'Lake loop', activityCount: 5 },
          performances: [
            {
              activityId: 'a_1',
              date: new Date(),
              name: 'x',
              speed: 6,
              duration: 125.6,
              direction: 'same',
              isRecord: true,
            },
          ],
          currentDirectionBest: { bestTime: 125.6, bestSpeed: 6, activityDate: new Date() },
          bestForwardRecord: null,
          bestReverseRecord: null,
          bestForwardIsRecord: true,
          bestReverseIsRecord: false,
          forwardStats: null,
          reverseStats: null,
          currentRank: 1,
          attemptCount: 4,
          percentileRank: null,
          trendCurves: {},
          error: undefined,
        }),
      }),
      () => jest.requireActual('@/features/routes/hooks/useRoutePerformances'),
      () => ({
        useRoutePerformances: () => ({
          routeGroup: { id: 'flats', name: 'Tidal flats', activityCount: 3 },
          performances: [
            attempt('older', 1, 1300),
            attempt('mine', 9, 1200),
            attempt('newer', 12, 1250),
          ],
          currentDirectionBest: mockRoute.currentDirectionBest,
          bestForwardRecord: null,
          bestReverseRecord: null,
          bestForwardIsRecord: false,
          bestReverseIsRecord: false,
          forwardStats: null,
          reverseStats: null,
          currentRank: mockRoute.currentRank,
          attemptCount: 3,
          percentileRank: null,
          trendCurves: {},
          error: undefined,
        }),
      }),
    ]
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars && ('improvement' in vars || 'gap' in vars || 'delta' in vars)
            ? `${key}|${JSON.stringify(vars)}`
            : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, vars?: Record<string, unknown>) =>
          vars ? `${key}|${JSON.stringify(vars)}` : key,
      }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

let mockStanding: Record<string, unknown> = { currentRank: null, attemptCount: 0 };

let mockPanelProps: { chartData: { sectionTime: number; isBest: boolean }[] } | null = null;

const mockPerformance = {
  chartData: {
    points: [
      {
        lapId: 'a_1',
        activityId: 'a_1',
        activityName: 'Lake loop',
        activityDate: 1_790_000_000,
        speed: 6,
        sectionTime: 125.6,
        sectionDistance: 750,
        direction: 'same',
        isBest: true,
        outsideDistanceBand: false,
        matchPercentage: 98,
        offScale: 1,
        estimated: false,
      },
    ],
    hasReverseRuns: false,
    bestTimeSecs: 125.6,
    bestTimeIsRecord: true,
  },
};

const mockRouteRead = jest.fn();

const getRoutePerformances = jest.fn(() => ({ performances: [] }));

const mockRoute = {
  isDark: false,
  currentDirectionBest: null as { bestTime: number; bestSpeed: number; activityDate: Date } | null,
  currentRank: null as number | null,
};

const withPreferences = (node: React.ReactElement) => (
  <MapPreferencesProvider>{node}</MapPreferencesProvider>
);

const attempt = (id: string, day: number, duration: number) => ({
  activityId: id,
  name: `Tidal flats ${id}`,
  date: new Date(2026, 4, day),
  speed: 6000 / duration,
  duration,
  direction: 'same',
  matchPercentage: 98,
  outsideDistanceBand: false,
  isRecord: id === 'mine',
});

afterAll(settleVariants);

describe('RoutePerformanceSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/features/routes/components/section', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks/useRoutePerformances', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-iap', 0);
  });

  describe('routePerformanceActivityLink', () => {
    beforeAll(() => {
      useVariant('@/features/settings', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/routes/hooks/useRoutePerformances', 0);
      useVariant('react-i18next', 0);
    });

    /**
     * Scenario: the activity Route tab opens the route page from its header card.
     *
     * Expected behaviour: the route page is told which activity it was opened
     * from, so its chart and selected attempt start on that activity, as a section
     * opened from the same activity does.
     */

    beforeEach(() => jest.mocked(navigateTo).mockClear());

    it('opens the route page carrying the activity it was opened from', async () => {
      const view = await render(
        <RoutePerformanceSection routeGroups={[]} activityId="a1" activityType="Ride" />
      );

      fireEvent.press(view.getByRole('button', { name: 'Harbour loop' }));

      expect(navigateTo).toHaveBeenCalledTimes(1);
      expect(navigateTo).toHaveBeenCalledWith('/route/harbour_loop?activityId=a1');
    });

    it('carries the activity id escaped so the route page reads it back whole', async () => {
      const view = await render(
        <RoutePerformanceSection routeGroups={[]} activityId="a 1&b" activityType="Ride" />
      );

      fireEvent.press(view.getByRole('button', { name: 'Harbour loop' }));

      expect(navigateTo).toHaveBeenCalledWith('/route/harbour_loop?activityId=a%201%26b');
    });
  });

  describe('routePerformanceLineKey', () => {
    beforeAll(() => {
      useVariant('@/features/settings', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/features/routes/hooks/useRoutePerformances', 1);
      useVariant('react-i18next', 1);
    });

    /**
     * Scenario: the Route tab shows the activity's route page, and the activity map
     * beside it already names its own lines.
     *
     * Expected behaviour: the route page draws no key of its own. The activity line
     * and the matched route are keyed in the activity map's layers menu, under its
     * routes row, so the page is not a second legend for the same two lines. A
     * record's standing line opens the page with the exact time the screen hands
     * it, the improvement for a record and the gap for a slower attempt, since the
     * tab no longer carries either.
     */

    beforeEach(() => {
      mockStanding = { currentRank: null, attemptCount: 0 };
    });

    vaultIt('draws no line key on the route page', async () => {
      const view = await render(
        <RoutePerformanceSection routeGroups={[]} activityId="a_1" activityType="Ride" />
      );

      expect(view.queryByTestId('route-key-activity')).toBeNull();
      expect(view.queryByTestId('route-key-route')).toBeNull();
      expect(view.queryByText('activityDetail.lineKeyActivity')).toBeNull();
      expect(view.queryByText('activityDetail.lineKeyRoute')).toBeNull();
    });

    vaultIt('states how much a record beat the previous best by', async () => {
      mockStanding = { currentRank: 1, attemptCount: 5 };
      const view = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          improvementSeconds={14}
        />
      );

      expect(view.getByText('routes.standingBestBy|{"total":5,"improvement":"14 s"}')).toBeTruthy();
    });

    vaultIt('names the best alone when the screen has no improvement to hand over', async () => {
      mockStanding = { currentRank: 1, attemptCount: 5 };
      const view = await render(
        <RoutePerformanceSection routeGroups={[]} activityId="a_1" activityType="Ride" />
      );

      expect(view.getByText('routes.standingBest')).toBeTruthy();
    });

    it('opens the page with the record time to the second', async () => {
      mockStanding = { currentRank: 1, attemptCount: 5 };
      const view = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          improvementSeconds={65}
        />
      );

      expect(view.getByTestId('route-standing').props.children).toBe(
        'routes.standingBestBy|{"total":5,"improvement":"1:05"}'
      );
    });

    it("states a slower attempt's gap as the engine's route highlight gives it", async () => {
      mockStanding = {
        currentRank: 3,
        attemptCount: 4,
        performances: [{ activityId: 'a_1', movingTime: 1000, direction: 'same', speed: 5 }],
        currentDirectionBest: { bestTime: 980 },
      };
      const view = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          gapToBestSeconds={95}
        />
      );

      expect(view.getByTestId('route-standing').props.children).toBe(
        'routes.standingRank|{"rank":3,"total":4,"gap":"1:35"}'
      );
    });

    it('states the gain over usual from the route highlight, and nothing when there is none', async () => {
      mockStanding = {
        currentRank: 2,
        attemptCount: 4,
        performances: [{ activityId: 'a_1', movingTime: 1000, direction: 'same', speed: 5 }],
        currentDirectionBest: { bestTime: 980 },
      };
      const faster = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          gapToBestSeconds={95}
          usualGapSeconds={30}
        />
      );
      expect(faster.getByTestId('route-faster-than-usual').props.children).toBe(
        'routes.fasterThanUsual|{"delta":"30 s"}'
      );

      const none = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          gapToBestSeconds={95}
          usualGapSeconds={null}
        />
      );
      expect(none.queryByTestId('route-faster-than-usual')).toBeNull();
    });

    vaultIt('puts the standing line above the route header', async () => {
      mockStanding = { currentRank: 3, attemptCount: 4 };
      const view = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          gapToBestSeconds={95}
        />
      );

      const order = JSON.stringify(view.toJSON());
      expect(order.indexOf('route-standing')).toBeGreaterThan(-1);
      expect(order.indexOf('route-standing')).toBeLessThan(order.indexOf('Lake loop'));
    });
  });
});

vaultDescribe('RoutePerformanceSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 1);
    useVariant('@/features/routes/components/section', 1);
    useVariant('@/features/routes/hooks/useSectionDetailData', 1);
    useVariant('@/features/routes/hooks/useRoutePerformances', 2);
    useVariant('react-i18next', 2);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-iap', 0);
  });

  describe('routePerformanceEngineChart', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 2);
      useVariant('@/shared/app', 0);
      useVariant('@/features/settings', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/features/routes/components/section', 1);
      useVariant('@/features/routes/hooks/useSectionDetailData', 1);
      useVariant('@/features/routes/hooks/useRoutePerformances', 2);
      useVariant('@/shared/native/engine', 0);
      useVariant('react-native-iap', 0);
    });

    /**
     * Scenario: the Route tab for an activity whose route best is 125.6 s, with five
     * activities in the group and four timed comparable attempts in its direction.
     *
     * Expected behaviour: the chart points are the engine's route chart as read
     * (unrounded time), the header and standing line count the same attempts, the
     * best reads as one figure, and the trophy follows the engine's record flag.
     */

    it('asks both route reads for the activity own sport, so bests, trend and chart agree', async () => {
      mockRouteRead.mockClear();
      await render(
        <RoutePerformanceSection routeGroups={[]} activityId="a_1" activityType="Run" />
      );

      expect(mockRouteRead).toHaveBeenCalled();
      for (const call of mockRouteRead.mock.calls) {
        expect(call[2]).toBe('Run');
      }
    });

    it('draws the engine chart as read and shows one best and one count', async () => {
      const view = await render(
        <RoutePerformanceSection
          routeGroups={[]}
          activityId="a_1"
          activityType="Ride"
          improvementSeconds={null}
        />
      );

      expect(mockPanelProps?.chartData.map((p) => p.sectionTime)).toEqual([125.6]);
      expect(mockPanelProps?.chartData[0]?.isBest).toBe(true);
      expect(view.queryByText(/"count":5/)).toBeNull();
      expect(view.getByText(/maps\.activitiesCount\|\{"count":4\}/)).toBeTruthy();
      expect(view.getByText('2:06')).toBeTruthy();
      expect(view.queryByText('2:05')).toBeNull();
      expect(
        view
          .getByRole('button', { name: 'Lake loop' })
          .findAllByType(MaterialCommunityIcons)
          .filter((icon) => icon.props.name === 'trophy')
      ).toHaveLength(1);
    });
  });

  describe('routePerformanceMount', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app', 0);
      useVariant('@/features/settings', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/routes/components/section', 0);
      useVariant('@/features/routes/hooks/useSectionDetailData', 2);
      useVariant('@/features/routes/hooks/useRoutePerformances', 3);
      useVariant('@/shared/native/engine', 1);
      useVariant('react-native-iap', 0);
    });

    /**
     * Scenario: the activity Route tab opens for an activity whose group the detail bundle already holds.
     * Expected behaviour: the card reads that group's performances and never lists every group in the library.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      (getEngine as jest.Mock).mockReturnValue({
        subscribe: () => () => undefined,
        getRoutePerformances,
      });
    });

    it('reads the matched group from the bundle without listing every group', async () => {
      const group = { groupId: 'g1', activityIds: ['a1', 'a2'], customName: 'Harbour loop' };
      const view = await render(
        <RoutePerformanceSection
          activityId="a1"
          activityType="Ride"
          routeGroups={[group] as never}
        />
      );
      expect(getRoutePerformances).toHaveBeenCalledWith('g1', 'a1', 'Ride');
      expect(view.getByRole('button', { name: 'Harbour loop' })).toBeTruthy();
    });
  });

  describe('routePerformancePanel', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 3);
      useVariant('@/shared/app', 1);
      useVariant('@/features/settings', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 2);
      useVariant('@/features/routes/components/section', 2);
      useVariant('@/features/routes/hooks/useSectionDetailData', 3);
      useVariant('@/features/routes/hooks/useRoutePerformances', 4);
      useVariant('@/shared/native/engine', 0);
      useVariant('react-native-iap', 0);
    });

    /**
     * Scenario: the activity screen's Route tab charts the route's history with
     * this activity in it.
     *
     * Expected behaviour: it draws the same panel as the route page, with the
     * selected-attempt card opening on this activity, which has nowhere to open,
     * and no view choice where only the attempts over time can be drawn.
     */

    it('draws the panel with its card on this activity', async () => {
      const view = await render(
        withPreferences(
          <RoutePerformanceSection routeGroups={[]} activityId="mine" activityType="Ride" />
        )
      );
      await layoutViews(view, 400, 220);

      expect(view.UNSAFE_getAllByType(PerformanceChartPanel)).toHaveLength(1);
      const card = within(view.getByTestId('selected-attempt-card'));
      expect(card.getByText('Tidal flats mine')).toBeTruthy();
      expect(card.getByTestId('selected-attempt-this-activity')).toBeTruthy();
      expect(card.queryByText('sections.attemptOpen')).toBeNull();
      expect(viewOffered(view, 'scatter')).toBe(true);
      expect(viewOffered(view, 'histogram')).toBe(false);
      expect(viewOffered(view, 'delta')).toBe(false);
      expect(view.getByTestId('scatter-legend')).toBeTruthy();
    });

    describe.each([
      { isDark: false, gold: colors.achievement },
      { isDark: true, gold: darkColors.achievement },
    ])('the current-best trophy on the route header (dark $isDark)', ({ isDark, gold }) => {
      beforeEach(() => {
        mockRoute.isDark = isDark;
        mockRoute.currentDirectionBest = {
          bestTime: 1200,
          bestSpeed: 6000 / 1200,
          activityDate: new Date(2026, 4, 9),
        };
        mockRoute.currentRank = 1;
      });

      afterEach(() => {
        mockRoute.isDark = false;
        mockRoute.currentDirectionBest = null;
        mockRoute.currentRank = null;
      });

      it('draws the trophy in the gold of the active theme', async () => {
        const view = await render(
          withPreferences(
            <RoutePerformanceSection routeGroups={[]} activityId="mine" activityType="Ride" />
          )
        );

        const header = view.getByRole('button', { name: 'Tidal flats' });
        const trophies = header
          .findAllByType(MaterialCommunityIcons)
          .filter((icon) => icon.props.name === 'trophy');
        expect(trophies).toHaveLength(1);
        expect(trophies[0].props.color).toBe(gold);
      });
    });
  });
});
