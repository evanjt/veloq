/**
 * Scenario: the route page answers one sport and one range at a time from the
 * route performance read, the way the section page reads its own.
 *
 * Expected behaviour: opening the route makes that read once over every date
 * and the engine's default sport, the range menu and one sport menu listing
 * each sport the read counts are on screen, a range re-reads at its range, the efficiency
 * card draws the trend the read carries for the sport on screen, and the
 * per-sport and excluded-attempt reads the page used to make are never made.
 * Below the chart the summary, calendar and wellness cards are drawn from the
 * same read, and the summary's First is the read's oldest attempt.
 */

import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { SelectButton } from '@/shared/ui';
import { routeCardInHost } from '../__shared__/routeCardInHost';
import { RouteCalendarCard } from '@/features/routes/screens/DetailCalendarCard';
import { useDebugStore } from '@/features/settings/light';
import { initialiseI18n } from '@/i18n';

const RouteDetailScreen = routeCardInHost();
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    ...require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ),
    FfiCorrelation_Tags: {
      TooFew: 'TooFew',
      Undefined: 'Undefined',
      Inconclusive: 'Inconclusive',
      Mover: 'Mover',
    },
  })
);
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
  Stack: Object.assign(() => null, { Screen: () => null }),
  useLocalSearchParams: () => mockParams,
  router: { back: jest.fn(), push: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 90 }));
jest.mock('@/shared/debug/renderTimer', () => ({
  logScreenRender: () => () => {},
  recordAppMetric: () => {},
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (component: unknown) => component,
}));
jest.mock('@/features/settings', () => ({
  useDebugStore: (select: (state: { enabled: boolean }) => unknown) => select({ enabled: false }),
  useGpxExport: () => ({ exportGpx: jest.fn(), exporting: false }),
  InfoButton: () => null,
}));
jest.mock('@/features/routes/components/RouteDetailMap', () => ({ RouteDetailMap: () => null }));
jest.mock('@/features/routes/components/section/PerformanceChartPanel', () => ({
  PerformanceChartPanel: ({
    chartData,
    excludedCount,
    onToggleShowExcluded,
    onExcludeActivity,
    sportMenu,
    rangeMenu,
  }: {
    sportMenu?: unknown;
    rangeMenu?: unknown;
    chartData: { activityId: string }[];
    excludedCount?: number;
    onToggleShowExcluded?: () => void;
    onExcludeActivity?: (activityId: string) => void;
  }) => {
    const { Pressable, View } = require('react-native');
    return (
      <View testID="attempt-chart" accessibilityValue={{ text: String(chartData.length) }}>
        {sportMenu as never}
        {rangeMenu as never}
        <Pressable
          testID="exclude-first-attempt"
          onPress={() => onExcludeActivity?.(chartData[0].activityId)}
        />
        {excludedCount ? (
          <Pressable testID="performance-excluded-link" onPress={onToggleShowExcluded} />
        ) : null}
      </View>
    );
  },
}));

type SportCount = { sportType: string; count: number };

type Screen = Awaited<ReturnType<typeof render>>;

const menuOf = (screen: Screen, testID: string) => {
  const menu = screen.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === testID);
  if (!menu) throw new Error(`no ${testID} menu`);
  return menu;
};

/** Chooses a range from the header's menu, as a pick from its list does. */
async function chooseRange(screen: Screen, id: string) {
  await act(async () => {
    menuOf(screen, 'section-time-range').props.onChange(id);
  });
}

/** Chooses a sport from the sport menu. */
async function chooseSport(screen: Screen, sport: string) {
  await act(async () => {
    menuOf(screen, 'section-sport').props.onChange(sport);
  });
}

const efficiencyPoint = (date: number, ratio: number) => ({
  date,
  paceSecsPerKm: 300,
  avgHr: 150,
  hrPaceRatio: ratio,
});

/** The read's trend per sport: the rides carry heart rate, the runs too few. */
const mockEfficiencyTrends: Record<string, unknown> = {
  Ride: {
    sectionId: 'grp-heath',
    sectionName: 'Heath Loop',
    sportType: 'Ride',
    points: [efficiencyPoint(1, 450), efficiencyPoint(2, 440), efficiencyPoint(3, 430)],
    trendSlope: -10,
    direction: 1,
    hrChangeBpm: -4,
    effortCount: 3,
  },
};

const point = (id: string, sport: string) => ({
  lapId: id,
  activityId: id,
  activityName: `${sport} ${id}`,
  activityDate: 1_780_000_000,
  speed: 5,
  sectionTime: 600,
  sectionDistance: 3000,
  direction: 'same',
  isBest: false,
  outsideDistanceBand: false,
  matchPercentage: 92,
});

function performanceRead(sportCounts: SportCount[], sport: string | undefined) {
  const shown = sport ?? sportCounts[0]?.sportType;
  return {
    sportType: shown,
    sportCounts,
    performances: {
      records: [],
      bestForwardIsPr: false,
      bestReverseIsPr: false,
    },
    chartData: {
      points: mockCounted
        ? [point(`${shown}-1`, shown ?? ''), point(`${shown}-2`, shown ?? '')]
        : [],
      minSpeed: 5,
      maxSpeed: 5,
      hasReverseRuns: false,
      totalActivities: 2,
    },
    excludedPoints: [point('h3', shown ?? '')],
    lapRecords: [],
    bestForwardIsRecord: false,
    bestReverseIsRecord: false,
    trendCurves: {},
    histograms: {},
    correlations: [],
    correlationFloor: 0,
    ...mockBelowChart,
    efficiencyTrend: shown ? mockEfficiencyTrends[shown] : undefined,
  };
}

let mockParams: { id: string; activityId?: string } = { id: 'grp-heath' };
let mockSportCounts: SportCount[] = [];
let mockCounted = true;
let mockBelowChart: Record<string, unknown> = {};
let mockBlocks: { id: string; shown: boolean; anchor: boolean }[] = [];

const mockEngine = {
  subscribe: () => () => {},
  getRouteDetailData: jest.fn(() => ({
    group: {
      groupId: 'grp-heath',
      representativeId: 'h1',
      activityIds: ['h1', 'h2', 'h3'],
      activityCount: 3,
      sportType: 'Ride',
      sportTypes: mockSportCounts.map((c) => c.sportType),
      customName: 'Heath Loop',
    },
    activityCount: 3,
    distanceMeters: 3000,
    elevationGainMeters: 236,
    excludedAttempts: [{ activityId: 'h3', name: 'Hill', date: 1_700_000_000, movingTime: 900 }],
    mapSignatures: [],
    missingTimeStreamIds: [],
    blocks: mockBlocks,
  })),
  getRouteDetailPerformance: jest.fn((_group: string, _days: number, sport?: string) =>
    performanceRead(mockSportCounts, sport)
  ),
  getRoutePerformances: jest.fn(),
  getWellnessSource: jest.fn(() => undefined),
  getAllMapSignatures: jest.fn(() => []),
  getAllRouteNames: jest.fn(() => ({})),
  excludeActivityFromRoute: jest.fn(),
  includeActivityInRoute: jest.fn(),
  setRouteRepresentative: jest.fn(),
  resetRouteRepresentative: jest.fn(),
};

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => true,
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'grp-heath' };
  mockCounted = true;
  mockBelowChart = {};
  mockBlocks = [];
  useDebugStore.setState({ experimentalFeatures: {} });
});

describe('route page on a route ridden and run', () => {
  beforeEach(() => {
    mockSportCounts = [
      { sportType: 'Ride', count: 2 },
      { sportType: 'Run', count: 1 },
    ];
  });

  vaultIt(
    'counts the attempts at Peek and names the sport on screen in the date line',
    async () => {
      const screen = await render(<RouteDetailScreen />);

      expect(screen.getByTestId('route-detail-stats')).toHaveTextContent('maps.activitiesCount', {
        exact: false,
      });
      expect(screen.getByTestId('route-card-date-line')).toHaveTextContent(/^activityTypes\.Ride/);

      await chooseSport(screen, 'Run');

      expect(screen.getByTestId('route-card-date-line')).toHaveTextContent(/^activityTypes\.Run/);
    }
  );

  vaultIt(
    'reads the route performance read once over every date and the default sport',
    async () => {
      await render(<RouteDetailScreen />);

      expect(mockEngine.getRouteDetailPerformance).toHaveBeenCalledTimes(1);
      expect(mockEngine.getRouteDetailPerformance).toHaveBeenCalledWith(
        'grp-heath',
        0,
        undefined,
        undefined
      );
    }
  );

  vaultIt(
    'asks the read to keep the activity the page was opened from on the scatter',
    async () => {
      mockParams = { id: 'grp-heath', activityId: 'act-moor' };
      await render(<RouteDetailScreen />);

      expect(mockEngine.getRouteDetailPerformance).toHaveBeenCalledWith(
        'grp-heath',
        0,
        undefined,
        'act-moor'
      );
    }
  );

  vaultIt(
    'offers the range menu and one sport menu listing each sport the read counts',
    async () => {
      const screen = await render(<RouteDetailScreen />);

      expect(
        menuOf(screen, 'section-time-range').props.options.map((o: { value: string }) => o.value)
      ).toEqual(['1m', '3m', '6m', '1y', 'all']);
      expect(
        menuOf(screen, 'section-sport').props.options.map((o: { label: string }) => o.label)
      ).toEqual([
        'activityTypes.Ride · maps.activitiesCount',
        'activityTypes.Run · maps.activitiesCount',
      ]);
      expect(screen.getByTestId('attempt-chart').props.accessibilityValue.text).toBe('2');
    }
  );

  it('re-reads at ninety days when three months is chosen', async () => {
    const screen = await render(<RouteDetailScreen />);

    await chooseRange(screen, '3m');

    expect(mockEngine.getRouteDetailPerformance).toHaveBeenLastCalledWith(
      'grp-heath',
      90,
      undefined,
      undefined
    );
  });

  it('re-reads for a sport when the menu picks it', async () => {
    const screen = await render(<RouteDetailScreen />);

    await chooseSport(screen, 'Run');

    expect(mockEngine.getRouteDetailPerformance).toHaveBeenLastCalledWith(
      'grp-heath',
      0,
      'Run',
      undefined
    );
  });

  vaultIt('draws the efficiency card from the read, for the sport on screen', async () => {
    // The card is experimental, drawn only with the developer switch on.
    useDebugStore.setState({
      experimentalFeatures: {
        efficiencyTrends: true,
        sectionCorrelations: true,
        garminUpdate: true,
      },
    });
    const screen = await render(<RouteCalendarCard id="grp-heath" />);

    expect(screen.getByTestId('section-efficiency-card')).toBeTruthy();
    expect(screen.getByTestId('section-efficiency-detail').props.children).toContain(
      'sections.aerobicEfficiencyDetail'
    );
    await screen.unmount();

    const runScreen = await render(<RouteCalendarCard id="grp-heath" sport="Run" />);

    expect(runScreen.queryByTestId('section-efficiency-card')).toBeNull();
  });

  vaultIt('never makes the per-sport read, showing excluded attempts included', async () => {
    const screen = await render(<RouteDetailScreen />);

    await chooseSport(screen, 'Run');
    await fireEvent.press(screen.getByTestId('performance-excluded-link'));

    expect(mockEngine.getRoutePerformances).not.toHaveBeenCalled();
  });
});

describe('route page on a route of one sport', () => {
  beforeEach(() => {
    mockSportCounts = [{ sportType: 'Ride', count: 3 }];
  });

  it('gives the bare count over every date and names the range once one is picked', async () => {
    const screen = await render(<RouteDetailScreen />);

    expect(screen.getByTestId('route-detail-stats')).toHaveTextContent(
      /^1\.9 mi·maps\.activitiesCount/
    );
    expect(String(screen.queryByTestId('route-card-date-line')?.props.children ?? '')).not.toMatch(
      /period\.long/
    );

    await chooseRange(screen, '3m');

    expect(screen.getByTestId('route-detail-stats')).toHaveTextContent(
      /^1\.9 mi·maps\.activitiesCount/
    );
    expect(screen.getByTestId('route-card-date-line')).toHaveTextContent(/^period\.long\.3m/);
  });

  vaultIt('names the one sport as text with no menu', async () => {
    const screen = await render(<RouteDetailScreen />);

    expect(screen.getByTestId('section-sport')).toHaveTextContent('activityTypes.Ride');
    expect(screen.UNSAFE_getAllByType(SelectButton).map((b) => b.props.testID)).toEqual([
      'section-time-range',
    ]);
  });
});

describe('route page after an exclusion', () => {
  beforeEach(() => {
    mockSportCounts = [{ sportType: 'Ride', count: 3 }];
  });

  it('re-reads the attempts once the exclusion is written', async () => {
    const screen = await render(<RouteDetailScreen />);
    const before = mockEngine.getRouteDetailPerformance.mock.calls.length;

    await fireEvent.press(screen.getByTestId('exclude-first-attempt'));

    expect(mockEngine.excludeActivityFromRoute).toHaveBeenCalledWith('grp-heath', 'Ride-1');
    expect(mockEngine.getRouteDetailPerformance.mock.calls.length).toBe(before + 1);
  });

  it('keeps the excluded attempts link when every attempt is excluded and draws them when it is pressed', async () => {
    mockCounted = false;
    const screen = await render(<RouteDetailScreen />);

    expect(screen.getByTestId('section-performance-empty')).toBeTruthy();
    expect(screen.queryByTestId('attempt-chart')).toBeNull();

    await fireEvent.press(screen.getByTestId('performance-excluded-link'));

    expect(screen.getByTestId('attempt-chart').props.accessibilityValue.text).toBe('1');
  });
});

describe('route page when the read fails', () => {
  it('says the read failed rather than drawing a route with no attempts', async () => {
    mockSportCounts = [{ sportType: 'Ride', count: 3 }];
    mockEngine.getRouteDetailPerformance.mockImplementationOnce(() => {
      throw new Error('engine down');
    });

    const screen = await render(<RouteDetailScreen />);

    expect(screen.getByTestId('route-performance-failure')).toBeTruthy();
  });
});

const yearBest = (id: string) => ({
  count: 1,
  bestTime: 600,
  bestPace: 5,
  bestActivityId: id,
  bestActivityName: id,
});

/** 2024-01-15, older than any attempt the chart draws. */
const OLDEST_ATTEMPT = 1_705_276_800;

describe('route page below the chart', () => {
  beforeAll(async () => {
    await initialiseI18n('en-US');
  });

  beforeEach(() => {
    mockSportCounts = [{ sportType: 'Ride', count: 3 }];
    mockBelowChart = {
      chartData: {
        points: [point('h1', 'Ride'), point('h2', 'Ride')],
        minSpeed: 5,
        maxSpeed: 5,
        hasReverseRuns: false,
        firstActivityDate: OLDEST_ATTEMPT,
        lastActivityDate: 1_780_000_000,
        totalActivities: 2,
        bestTimeSecs: 1_845,
      },
      calendarSummary: {
        years: [
          {
            year: 2026,
            traversalCount: 1,
            activityCount: 1,
            forward: yearBest('h2'),
            months: [{ month: 5, traversalCount: 1, activityCount: 1, forward: yearBest('h2') }],
          },
          {
            year: 2025,
            traversalCount: 1,
            activityCount: 1,
            forward: yearBest('h1'),
            months: [{ month: 7, traversalCount: 1, activityCount: 1, forward: yearBest('h1') }],
          },
        ],
        forwardPr: yearBest('h2'),
        sectionDistance: 3000,
      },
      correlations: [
        {
          direction: 'same',
          variable: 'sleep',
          result: { tag: 'TooFew', inner: { n: 2 } },
          familySize: 0,
        },
      ],
      correlationFloor: 8,
    };
  });

  it('shows the name, a date line and two numbers at Peek, above the rest of the card', async () => {
    const screen = await render(<RouteDetailScreen />);

    const peek = within(screen.getByTestId('route-card-peek'));
    expect(peek.getByTestId('route-detail-name')).toBeTruthy();
    expect(peek.getByTestId('route-card-date-line')).toHaveTextContent(
      /^Jan 15, 2024 – May 28, 2026$/
    );
    const stats = peek.getByTestId('route-detail-stats');
    expect(stats).toHaveTextContent(/^1\.9 mi·maps\.activitiesCount$/);
    expect(peek.queryByTestId('section-calendar')).toBeNull();
  });

  vaultIt('shows the calendar with both years and the wellness card', async () => {
    // The wellness card is experimental, drawn only with the developer switch on.
    useDebugStore.setState({
      experimentalFeatures: {
        efficiencyTrends: true,
        sectionCorrelations: true,
        garminUpdate: true,
      },
    });
    const screen = await render(<RouteCalendarCard id="grp-heath" />);

    expect(screen.getByTestId('section-calendar')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'stats.year 2026' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'stats.year 2025' })).toBeTruthy();
    expect(screen.getByTestId('section-correlation-card')).toBeTruthy();
    expect(screen.getByTestId('section-correlation-collapsed-same')).toBeTruthy();
  });

  it('offers no reference button on the calendar, the selected attempt sets it', async () => {
    const screen = await render(<RouteCalendarCard id="grp-heath" />);

    await fireEvent.press(screen.getByRole('header', { name: 'stats.year 2026' }));

    expect(screen.queryAllByTestId('calendar-reference-button')).toHaveLength(0);
  });

  vaultIt('leaves out the banners a section carries', async () => {
    const screen = await render(<RouteDetailScreen />);

    expect(screen.queryByRole('button', { name: 'sections.restoreSection' })).toBeNull();
  });
});

describe('route page layout', () => {
  beforeEach(() => {
    mockSportCounts = [{ sportType: 'Ride', count: 2 }];
  });

  const layout = (...entries: [string, boolean][]) =>
    entries.map(([id, shown]) => ({ id, shown, anchor: id === 'performance' }));

  it('draws the hero parts and link rows the read returns, and none it hides', async () => {
    mockBlocks = layout(
      ['stats', false],
      ['directions', true],
      ['performance', true],
      ['calendar', true],
      ['export', false]
    );

    const screen = await render(<RouteDetailScreen />);

    expect(screen.queryByTestId('route-detail-stats')).toBeNull();
    expect(screen.getByTestId('route-open-calendar')).toBeTruthy();
    expect(screen.queryByTestId('route-open-export')).toBeNull();
  });

  it('draws every block when the read carries no layout', async () => {
    const screen = await render(<RouteDetailScreen />);

    expect(screen.getByTestId('route-detail-stats')).toBeTruthy();
    expect(screen.getByTestId('route-open-calendar')).toBeTruthy();
  });
});
