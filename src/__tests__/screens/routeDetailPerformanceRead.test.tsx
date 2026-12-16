import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { SelectButton } from '@/shared/ui';
import { routeCardInHost } from '../__shared__/routeCardInHost';
import { RouteCalendarCard } from '@/features/routes/screens/DetailCalendarCard';
import { useDebugStore } from '@/features/settings/light';
import { initialiseI18n } from '@/i18n';
import { engine as mockStreamsEngine, sync as mockStreams, FfiStartOutcome } from 'veloqrs';
import type { SectionDeltaLine } from '@/features/routes';
import { topCard, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { chooseView, viewOffered } from '../__shared__/performanceViewMenu';
import { Platform } from 'react-native';
import { sheetScrollHandsOff } from '../__shared__/sheetScrollPlacement';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useThemePreferenceStore } from '@/shared/app';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { directionPair } from '@/theme';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants('veloqrs', [
    () =>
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
      }),
    () => {
      const stub = require('../__shared__/veloqrsStub');
      return stub.withOverrides({
        ...stub.namespacesOver(() => require('@/shared/native/engine').getEngine()),
        FfiCorrelation_Tags: {
          TooFew: 'TooFew',
          Undefined: 'Undefined',
          Inconclusive: 'Inconclusive',
          Mover: 'Mover',
        },
        // The stream fetch the route page starts for attempts missing one.
        sync: {
          ...stub.sync,
          syncTimeStreams: jest.fn(() => ({ outcome: stub.FfiStartOutcome.Started })),
        },
      });
    },
    () =>
      require('../__shared__/veloqrsStub').withOverrides({
        decodeCoords: () => [
          { latitude: 46.2, longitude: 7.3 },
          { latitude: 46.3, longitude: 7.4 },
        ],
      }),
  ])
);

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: Object.assign(() => null, { Screen: () => null }),
      useLocalSearchParams: () => mockParams,
      router: { back: jest.fn(), push: jest.fn() },
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: Object.assign(() => null, { Screen: () => null }),
      useLocalSearchParams: () => ({ id: 'grp-quarry' }),
      router: { back: jest.fn(), push: jest.fn() },
    }),
    () => {
      function Stack() {
        return null;
      }
      Stack.Screen = function Screen({ options }: { options?: Record<string, unknown> }) {
        mockScreenOptions = { ...mockScreenOptions, ...options };
        return null;
      };
      return {
        ...jest.requireActual('expo-router'),
        useIsFocused: () => true,
        useLocalSearchParams: () => ({ id: 'r_9' }),
        useNavigation: () => ({ getParent: () => undefined }),
        router: { back: jest.fn() },
        Stack,
      };
    },
    () => ({
      ...jest.requireActual('expo-router'),
      useIsFocused: () => true,
      Stack: Object.assign(() => null, { Screen: () => null }),
      useLocalSearchParams: () => ({ id: 'grp-ridge' }),
      router: { back: jest.fn(), push: jest.fn() },
    }),
  ])
);

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/shared/app/useCacheDays', () => ({ useCacheDays: () => 90 }));

jest.mock('@/shared/debug/renderTimer', () =>
  require('../__shared__/moduleVariants').variants('@/shared/debug/renderTimer', [
    () => ({
      logScreenRender: () => () => {},
      recordAppMetric: () => {},
    }),
    () => ({ logScreenRender: () => () => {} }),
  ])
);

jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: (component: unknown) => component,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('@/features/settings', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings', [
    () => ({
      useDebugStore: (select: (state: { enabled: boolean }) => unknown) =>
        select({ enabled: false }),
      useGpxExport: () => ({ exportGpx: jest.fn(), exporting: false }),
    }),
    () => jest.requireActual('@/features/settings'),
  ])
);

jest.mock('@/features/routes/components/RouteDetailMap', () =>
  require('../__shared__/moduleVariants').variants('@/features/routes/components/RouteDetailMap', [
    () => ({ RouteDetailMap: () => null }),
    () => jest.requireActual('@/features/routes/components/RouteDetailMap'),
    () => ({
      RouteDetailMap: () => null,
    }),
  ])
);

jest.mock('@/features/routes/components/section/PerformanceChartPanel', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/components/section/PerformanceChartPanel',
    [
      () => ({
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
      }),
      () => jest.requireActual('@/features/routes/components/section/PerformanceChartPanel'),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => mockEngine,
      isEngineReady: () => true,
    }),
    () => ({
      getEngine: () => mockEngineRouteDetailDeltaPlot,
      isEngineReady: () => true,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ setRouteName: jest.fn() }),
    }),
    () => ({
      getEngine: () => mockEngineRouteDetailForwardColour,
      isEngineReady: () => true,
    }),
  ])
);

jest.mock('react-native-iap', () =>
  require('../__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        useTheme: () => ({ isDark: false }),
        useMetricSystem: () => true,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/settings/stores/DebugStore',
    [
      () => jest.requireActual('@/features/settings/stores/DebugStore'),
      () => ({
        useDebugStore: (
          select: (s: { enabled: boolean; experimentalFeatures: object }) => unknown
        ) => select({ enabled: false, experimentalFeatures: {} }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/exportSheet', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/exportSheet',
    [
      () => jest.requireActual('@/shared/app/exportSheet'),
      () => ({
        openExportSheet: (input: unknown) => mockOpenExportSheet(input),
      }),
    ],
    1
  )
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/ui',
    [
      () => jest.requireActual('@/shared/ui'),
      () => {
        const hero = jest.requireActual('@/shared/ui/DetailHero');
        return {
          Button: jest.requireActual('@/shared/ui/Button').Button,
          InfoButton: () => null,
          HeroNameRow: hero.HeroNameRow,
          HeroStatsRow: () => null,
          ScreenErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
          useHeroMapHeight: () => 300,
          useBottomClearance: () => 0,
          useScrollEndInset: () => 0,
        };
      },
    ],
    1
  )
);

jest.mock('@/features/routes/components', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/components',
    [
      () => jest.requireActual('@/features/routes/components'),
      () => ({
        DataRangeFooter: () => null,
        DetailFallback: () => null,
        RouteDetailMap: () => null,
        RouteDetailDebugPanel: () => null,
        routeDetailScreenStyles: {},
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useRouteDetailData', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useRouteDetailData',
    [
      () => jest.requireActual('@/features/routes/hooks/useRouteDetailData'),
      () => ({
        useRouteDetailData: () => ({
          status: { kind: 'ok' },
          data: {
            group: {
              groupId: 'r_9',
              representativeId: 'a1',
              activityIds: ['a1', 'a2'],
              activityCount: 2,
              sportType: '',
              sportTypes: ['Ride'],
              customName: 'Strecke 4',
            },
            activityCount: 2,
            encodedRepresentative: new ArrayBuffer(8),
            excludedAttempts: [],
            mapSignatures: [],
            missingTimeStreamIds: [],
          },
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/components/section/SectionPerformanceSection', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/components/section/SectionPerformanceSection',
    [
      () => jest.requireActual('@/features/routes/components/section/SectionPerformanceSection'),
      () => ({
        ...jest.requireActual('@/features/routes/components/section/SectionPerformanceSection'),
        SectionPerformanceSection: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useSectionDetailData', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionDetailData',
    [
      () => jest.requireActual('@/features/routes/hooks/useSectionDetailData'),
      () => ({
        useRouteDetailPerformance: () => ({
          data: {
            sportType: 'Ride',
            sportCounts: [{ sportType: 'Ride', count: 2 }],
            performances: { records: [], bestForwardIsPr: false, bestReverseIsPr: false },
            chartData: { points: [], minSpeed: 0, maxSpeed: 0, hasReverseRuns: false },
            excludedPoints: [],
            lapRecords: [],
            bestForwardIsRecord: false,
            bestReverseIsRecord: false,
            trendCurves: {},
            histograms: {},
            correlations: [],
            correlationFloor: 0,
          },
          error: undefined,
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/hooks',
    [
      () => jest.requireActual('@/features/routes/hooks'),
      () => ({
        ...jest.requireActual('@/features/routes/hooks/useRouteRenaming'),
        ...jest.requireActual('@/features/routes/hooks/useSectionChartData'),
        ...jest.requireActual('@/features/routes/hooks/useSectionChartDataEnriched'),
        useRouteMapSignatures: () => ({}),
        useSectionTimeStreamSync: () => ({
          ready: true,
          isFetching: false,
          error: null,
          refetch: jest.fn(),
        }),
        useRouteReference: () => ({
          effectiveRepresentativeId: 'a1',
          handleSetAsReference: jest.fn(),
        }),
        useExcludedActivities: () => ({
          showExcluded: false,
          handleExcludeActivity: jest.fn(),
          handleIncludeActivity: jest.fn(),
          handleToggleShowExcluded: jest.fn(),
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/lib/renameSheet', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/routes/lib/renameSheet',
    [
      () => jest.requireActual('@/features/routes/lib/renameSheet'),
      () => ({
        openRenameSheet: (...args: unknown[]) => mockOpenRenameSheet(...args),
      }),
    ],
    1
  )
);

const RouteDetailScreen = routeCardInHost();

type SportCount = { sportType: string; count: number };

type Screen = Awaited<ReturnType<typeof render>>;

const menuOf = (screen: Screen, testID: string) => {
  const menu = screen.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === testID);
  if (!menu) throw new Error(`no ${testID} menu`);
  return menu;
};

async function chooseRange(screen: Screen, id: string) {
  await act(async () => {
    menuOf(screen, 'section-time-range').props.onChange(id);
  });
}

async function chooseSport(screen: Screen, sport: string) {
  await act(async () => {
    menuOf(screen, 'section-sport').props.onChange(sport);
  });
}

const efficiencyPoint = (date: number, ratio: number) => ({
  date,
  paceSecsPerKm: 300,
  avgHr: 150,
  hrAtReferencePace: ratio,
});

const mockEfficiencyTrends: Record<string, unknown> = {
  Ride: {
    sectionId: 'grp-heath',
    sectionName: 'Heath Loop',
    sportType: 'Ride',
    points: [efficiencyPoint(1, 450), efficiencyPoint(2, 440), efficiencyPoint(3, 430)],
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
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
      totalActivities: 3,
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
  getLibrarySources: () => [],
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

const yearBest = (id: string) => ({
  count: 1,
  bestTime: 600,
  bestPace: 5,
  bestActivityId: id,
  bestActivityName: id,
});

const OLDEST_ATTEMPT = 1_705_276_800;

const DAY = 86_400;

const FIRST = 1_780_000_000;

const ROUTE_LENGTH_M = 2_400;

const pointRouteDetailDeltaPlot = (id: string, day: number, time: number) => ({
  lapId: id,
  activityId: id,
  activityName: `Ride ${id}`,
  activityDate: FIRST + day * DAY,
  speed: ROUTE_LENGTH_M / time,
  sectionTime: time,
  sectionDistance: ROUTE_LENGTH_M,
  direction: 'same',
  isBest: id === 'q1',
  outsideDistanceBand: false,
  matchPercentage: 96,
});

const REFERENCE_SPLIT_SECS = 50;

const lapDelta = (id: string, day: number, splits: number[]) => ({
  activityId: id,
  startIndex: 0,
  activityDate: FIRST + day * DAY,
  deltaSecs: Float32Array.from([
    0,
    ...splits.map((_, i) => splits.slice(0, i + 1).reduce((a, b) => a + b, 0)),
  ]),
  splitDeltaSecs: Float32Array.from(splits),
  splitSecs: Float32Array.from(splits, (behind) => REFERENCE_SPLIT_SECS + behind),
  endDeltaSecs: splits.reduce((a, b) => a + b, 0),
});

const TYPICAL_SPLITS = [1, -0.5, 2];

const CURVES = {
  gridStepM: 10,
  splitStepM: 100,
  sectionLengthM: ROUTE_LENGTH_M,
  forward: {
    referenceActivityId: 'q1',
    referenceSource: 0,
    laps: [lapDelta('q1', 0, [0, 0, 0]), lapDelta('q2', 1, [2, -1, 4])],
    missing: [],
    peakDeltaSecs: 5,
    splitSummary: {
      medianSecs: Float32Array.from(TYPICAL_SPLITS),
      lowerQuartileSecs: Float32Array.from([NaN, NaN, NaN]),
      upperQuartileSecs: Float32Array.from([NaN, NaN, NaN]),
      laps: [5, 5, 5],
    },
  },
};

let mockCurves: typeof CURVES | undefined;

let mockCurvesPending = false;

let mockMissingStreams: string[] = [];

function mockPerformanceRead(curves: typeof CURVES | undefined, curvesPending: boolean) {
  return {
    sportType: 'Ride',
    sportCounts: [{ sportType: 'Ride', count: 2 }],
    performances: { records: [], bestForwardIsPr: false, bestReverseIsPr: false },
    chartData: {
      points: [
        pointRouteDetailDeltaPlot('q1', 0, 480),
        pointRouteDetailDeltaPlot('q2', 1, 485),
        pointRouteDetailDeltaPlot('q3', 2, 490),
      ],
      minSpeed: 4.9,
      maxSpeed: 5,
      hasReverseRuns: false,
      totalActivities: 3,
    },
    excludedPoints: [],
    lapRecords: [],
    bestForwardIsRecord: false,
    bestReverseIsRecord: false,
    trendCurves: {},
    histograms: {},
    correlations: [],
    correlationFloor: 0,
    curves,
    curvesPending,
  };
}

const mockEngineRouteDetailDeltaPlot = {
  subscribe: () => () => {},
  getLibrarySources: () => [],
  getRouteDetailData: jest.fn(() => ({
    group: {
      groupId: 'grp-quarry',
      representativeId: 'q1',
      activityIds: ['q1', 'q2'],
      activityCount: 2,
      sportType: 'Ride',
      sportTypes: ['Ride'],
      customName: 'Quarry Lane',
    },
    activityCount: 2,
    excludedAttempts: [],
    mapSignatures: [],
    missingTimeStreamIds: mockMissingStreams,
  })),
  getRouteDetailPerformance: jest.fn(() => mockPerformanceRead(mockCurves, mockCurvesPending)),
  loadRouteDetailPerformance: jest.fn(async () => mockPerformanceRead(CURVES, false)),
  excludeActivityFromRoute: jest.fn(),
  includeActivityInRoute: jest.fn(),
  setRouteRepresentative: jest.fn(),
  resetRouteRepresentative: jest.fn(),
};

const lastMapDeltaLine = () =>
  topCard(useMapSheetHosts.getState().hosts, 'route:grp-quarry')?.state.deltaLine as
    SectionDeltaLine | null | undefined;

let mockScreenOptions: Record<string, unknown> = {};

const mockOpenExportSheet = jest.fn();

const mockOpenRenameSheet = jest.fn();

const RouteDetailScreenRouteDetailUnnamed = routeCardInHost((options) => {
  mockScreenOptions = { ...mockScreenOptions, ...options };
});

const LENGTH_M = 3_000;

const pointRouteDetailForwardColour = (
  id: string,
  day: number,
  time: number,
  direction: 'same' | 'reverse'
) => ({
  lapId: id,
  activityId: id,
  activityName: `Ride ${id}`,
  activityDate: FIRST + day * DAY,
  speed: LENGTH_M / time,
  sectionTime: time,
  sectionDistance: LENGTH_M,
  direction,
  isBest: false,
  outsideDistanceBand: false,
  matchPercentage: 95,
});

const record = (id: string, day: number, time: number, direction: 'same' | 'reverse') => ({
  activityId: id,
  activityName: `Ride ${id}`,
  activityDate: FIRST + day * DAY,
  laps: [],
  lapCount: 1,
  bestTime: time,
  bestPace: LENGTH_M / time,
  avgTime: time,
  avgPace: LENGTH_M / time,
  direction,
  sectionDistance: LENGTH_M,
});

const stats = (time: number) => ({
  avgTime: time,
  avgSpeed: LENGTH_M / time,
  lastActivity: FIRST,
  count: 2,
});

const mockEngineRouteDetailForwardColour = {
  subscribe: () => () => {},
  getLibrarySources: () => [],
  getRouteDetailData: jest.fn(() => ({
    group: {
      groupId: 'grp-ridge',
      representativeId: 'r1',
      activityIds: ['r1', 'r2', 'r3', 'r4'],
      activityCount: 4,
      sportType: 'Ride',
      sportTypes: ['Ride'],
      customName: 'Ridge Loop',
    },
    activityCount: 4,
    excludedAttempts: [],
    mapSignatures: [],
    missingTimeStreamIds: [],
  })),
  getRouteDetailPerformance: jest.fn(() => ({
    sportType: 'Ride',
    sportCounts: [{ sportType: 'Ride', count: 4 }],
    performances: {
      records: [],
      bestForwardRecord: record('r1', 0, 600, 'same'),
      bestReverseRecord: record('r3', 2, 640, 'reverse'),
      bestForwardIsPr: false,
      bestReverseIsPr: false,
      forwardStats: stats(610),
      reverseStats: stats(650),
    },
    chartData: {
      points: [
        pointRouteDetailForwardColour('r1', 0, 600, 'same'),
        pointRouteDetailForwardColour('r2', 1, 620, 'same'),
        pointRouteDetailForwardColour('r3', 2, 640, 'reverse'),
        pointRouteDetailForwardColour('r4', 3, 660, 'reverse'),
      ],
      minSpeed: LENGTH_M / 660,
      maxSpeed: LENGTH_M / 600,
      hasReverseRuns: true,
      totalActivities: 4,
      firstActivityDate: FIRST,
      lastActivityDate: FIRST + 3 * DAY,
    },
    excludedPoints: [],
    lapRecords: [],
    bestForwardIsRecord: false,
    bestReverseIsRecord: false,
    trendCurves: {},
    histograms: {},
    correlations: [],
    correlationFloor: 0,
    curvesPending: false,
    forwardLine: { bestTimeSecs: 600, bestEstimated: false, bestIsRecord: true, avgTimeSecs: 610 },
    reverseLine: { bestTimeSecs: 640, bestEstimated: false, bestIsRecord: true, avgTimeSecs: 650 },
  })),
  loadRouteDetailPerformance: jest.fn(),
  excludeActivityFromRoute: jest.fn(),
  includeActivityInRoute: jest.fn(),
  setRouteRepresentative: jest.fn(),
  resetRouteRepresentative: jest.fn(),
};

function directionLineArrowColour(screen: Screen): unknown {
  const [arrow] = within(
    screen.getByTestId('section-direction-line-forward-cue')
  ).UNSAFE_getAllByType(MaterialCommunityIcons);
  return arrow.props.color;
}

afterAll(settleVariants);

describe('routeDetailPerformanceRead', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/routes/components/RouteDetailMap', 0);
    useVariant('@/features/routes/components/section/PerformanceChartPanel', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/shared/app/exportSheet', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/routes/components', 0);
    useVariant('@/features/routes/hooks/useRouteDetailData', 0);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks', 0);
    useVariant('@/features/routes/lib/renameSheet', 0);
  });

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

  /** Chooses a range from the header's menu, as a pick from its list does. */

  /** Chooses a sport from the sport menu. */

  /** The read's trend per sport: the rides carry heart rate, the runs too few. */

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
        expect(screen.getByTestId('route-card-date-line')).toHaveTextContent(
          /^activityTypes\.Ride/
        );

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
      useDebugStore.setState({
        experimentalFeatures: {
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
      expect(
        String(screen.queryByTestId('route-card-date-line')?.props.children ?? '')
      ).not.toMatch(/period\.long/);

      await chooseRange(screen, '3m');

      expect(screen.getByTestId('route-detail-stats')).toHaveTextContent(
        /^1\.9 mi·maps\.activitiesCount/
      );
      expect(screen.getByTestId('route-card-date-line')).toHaveTextContent(/^period\.long\.3m/);
    });

    vaultIt('leaves the sport slot empty for a route of one sport', async () => {
      const screen = await render(<RouteDetailScreen />);

      expect(screen.queryByTestId('section-sport')).toBeNull();
      expect(screen.UNSAFE_getAllByType(SelectButton).map((b) => b.props.testID)).toContain(
        'section-time-range'
      );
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

  /** 2024-01-15, older than any attempt the chart draws. */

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
          totalActivities: 3,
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
            strength: 'none',
            largestN: 0,
            reading: 'none',
            demoted: false,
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
});

describe('routeDetailDeltaPlot', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/routes/components/RouteDetailMap', 1);
    useVariant('@/features/routes/components/section/PerformanceChartPanel', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/shared/app/exportSheet', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/routes/components', 0);
    useVariant('@/features/routes/hooks/useRouteDetailData', 0);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks', 0);
    useVariant('@/features/routes/lib/renameSheet', 0);
  });

  /**
   * Scenario: the route performance read carries delta curves for the route's
   * attempts, measured along its representative line.
   *
   * Expected behaviour: the route chart offers the delta plot, and choosing it
   * with no attempt chosen hands the route map the typical attempt's splits to
   * colour the line by, through the card's state in the host's entry, then takes
   * them back when another plot is chosen. A read with no curves
   * offers no delta plot and colours nothing. A read that leaves its curves
   * owed is loaded again off the JS thread, once the attempts missing a time
   * stream have fetched it, and the loaded curves are offered.
   */

  /** The reference's time over each split, so the map's percentages are twice the seconds. */

  /** The typical attempt per split, as the engine reports it once enough laps exist. */

  /** The line the map would colour, as the card left it in the host's entry. */

  beforeEach(() => {
    jest.clearAllMocks();
    mockCurves = CURVES;
    mockCurvesPending = false;
    mockMissingStreams = [];
  });

  describe('route page delta plot', () => {
    it('offers the delta plot and colours the route line by the typical attempt', async () => {
      const screen = await render(<RouteDetailScreen />);

      expect(lastMapDeltaLine()).toBeFalsy();
      await chooseView(screen, 'delta');

      expect(screen.getByTestId('section-delta-summary-chart')).toBeTruthy();
      expect(lastMapDeltaLine()).toEqual({
        percents: Float32Array.from(TYPICAL_SPLITS, (behind) => behind * 2),
        splitStepM: 100,
        sectionLengthM: ROUTE_LENGTH_M,
        direction: 'forward',
      });
    });

    vaultIt('takes the colouring back when the scatter is chosen again', async () => {
      const screen = await render(<RouteDetailScreen />);

      await chooseView(screen, 'delta');
      await chooseView(screen, 'scatter');

      expect(lastMapDeltaLine()).toBeNull();
    });

    it('offers no delta plot when the read carries no curves', async () => {
      mockCurves = undefined;
      const screen = await render(<RouteDetailScreen />);

      expect(viewOffered(screen, 'delta')).toBe(false);
      expect(lastMapDeltaLine()).toBeFalsy();
    });
  });

  describe('route page curves owed', () => {
    beforeEach(() => {
      mockCurves = undefined;
      mockCurvesPending = true;
    });

    it('reads once and loads the curves when no attempt is missing its stream', async () => {
      const screen = await render(<RouteDetailScreen />);
      expect(viewOffered(screen, 'delta')).toBe(false);

      await act(async () => {});

      expect(mockStreams.syncTimeStreams).not.toHaveBeenCalled();
      expect(mockEngineRouteDetailDeltaPlot.getRouteDetailPerformance).toHaveBeenCalledTimes(1);
      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).toHaveBeenCalledTimes(1);
      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).toHaveBeenCalledWith(
        'grp-quarry',
        0,
        undefined,
        undefined
      );
      await chooseView(screen, 'delta');
      expect(lastMapDeltaLine()?.percents).toEqual(
        Float32Array.from(TYPICAL_SPLITS, (behind) => behind * 2)
      );
    });

    it('fetches the missing streams and loads the curves only once they land', async () => {
      mockMissingStreams = ['q2'];
      let announce: ((payload: unknown) => void) | undefined;
      jest.mocked(mockStreamsEngine.subscribe).mockImplementation(((
        channel: string,
        listener: (payload: unknown) => void
      ) => {
        if (channel === 'timeStreamsStored') announce = listener;
        return () => {};
      }) as never);
      const screen = await render(<RouteDetailScreen />);

      expect(mockStreams.syncTimeStreams).toHaveBeenCalledWith(['q2']);
      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).not.toHaveBeenCalled();

      await act(async () => {
        announce?.({ activityIds: ['q2'] });
      });

      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).toHaveBeenCalledTimes(1);
      expect(viewOffered(screen, 'delta')).toBe(true);
    });

    it('loads no curves when the wait ends with a stream still missing', async () => {
      mockMissingStreams = ['q2'];
      jest
        .mocked(mockStreams.syncTimeStreams)
        .mockReturnValueOnce({ outcome: FfiStartOutcome.Held });
      const screen = await render(<RouteDetailScreen />);

      await act(async () => {});

      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).not.toHaveBeenCalled();
      expect(viewOffered(screen, 'delta')).toBe(false);
      expect(screen.getByTestId('performance-chart-panel')).toBeTruthy();
    });

    it('keeps every figure the read drew when the load fails', async () => {
      mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance.mockRejectedValueOnce(
        new Error('engine down')
      );
      const screen = await render(<RouteDetailScreen />);

      await act(async () => {});

      expect(viewOffered(screen, 'delta')).toBe(false);
      expect(screen.queryByTestId('route-performance-failure')).toBeNull();
      expect(screen.getByTestId('performance-chart-panel')).toBeTruthy();
    });

    vaultIt('loads nothing when the read holds its curves', async () => {
      mockCurves = CURVES;
      mockCurvesPending = false;
      await render(<RouteDetailScreen />);

      await act(async () => {});

      expect(mockEngineRouteDetailDeltaPlot.loadRouteDetailPerformance).not.toHaveBeenCalled();
    });
  });
});

vaultDescribe('routeDetailUnnamed', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('expo-router', 2);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/features/routes/components/RouteDetailMap', 1);
    useVariant('@/features/routes/components/section/PerformanceChartPanel', 1);
    useVariant('@/shared/native/engine', 2);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/shared/app/exportSheet', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/features/routes/components', 1);
    useVariant('@/features/routes/hooks/useRouteDetailData', 1);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 1);
    useVariant('@/features/routes/hooks/useSectionDetailData', 1);
    useVariant('@/features/routes/hooks', 1);
    useVariant('@/features/routes/lib/renameSheet', 1);
  });

  /**
   * Scenario: the route detail screen opens on a route the athlete never named,
   * which the engine hands over under its number in the current language.
   *
   * Expected behaviour: the hero name, the navigation title, the rename sheet and
   * the GPX export all read that label, and the group id appears nowhere.
   */

  // The options each `Stack.Screen` the screen renders hands its navigation item, merged in order.

  beforeEach(() => {
    jest.useFakeTimers();
    mockOpenExportSheet.mockClear();
    mockScreenOptions = {};
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('titles the header with the numbered label, not the group id', async () => {
    const screen = await render(<RouteDetailScreenRouteDetailUnnamed />);

    expect(screen.getByTestId('route-detail-name').props.children).toBe('Strecke 4');
    expect(screen.queryByText('r_9')).toBeNull();
  });

  it('titles the navigation item with the numbered label and marks the hero name a heading', async () => {
    const screen = await render(<RouteDetailScreenRouteDetailUnnamed />);

    expect(mockScreenOptions.title).toBe('Strecke 4');
    expect(screen.getByRole('header', { name: 'Strecke 4' })).toBeTruthy();
  });

  it('opens the rename sheet on the numbered label', async () => {
    const screen = await render(<RouteDetailScreenRouteDetailUnnamed />);

    await fireEvent.press(screen.getByTestId('route-rename-button'));

    expect(mockOpenRenameSheet).toHaveBeenCalledWith(
      expect.objectContaining({ initial: 'Strecke 4', save: expect.any(Function) })
    );
  });

  it('opens the export sheet for the route by its id, so the engine names the file', async () => {
    const screen = await render(<RouteDetailScreenRouteDetailUnnamed />);

    await fireEvent.press(screen.getByTestId('route-open-export'));

    expect(mockOpenExportSheet).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'route', id: 'r_9', sport: 'Ride' })
    );
  });

  it('hands a drag in its sheet on Android to the card, before the sheet takes it', async () => {
    const realOS = Platform.OS;
    Platform.OS = 'android';
    try {
      const RouteSheet = routeCardInHost(undefined, { inSheet: true });
      const screen = await render(<RouteSheet />);
      const tree = screen.toJSON();
      expect(Array.isArray(tree) ? null : tree?.props.testID).toBe('map-sheet');
      expect(sheetScrollHandsOff(tree)).toBe(true);
    } finally {
      Platform.OS = realOS;
    }
  });
});

vaultDescribe('routeDetailForwardColour', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('expo-router', 3);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/routes/components/RouteDetailMap', 2);
    useVariant('@/features/routes/components/section/PerformanceChartPanel', 1);
    useVariant('@/shared/native/engine', 3);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/shared/app/exportSheet', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/features/routes/components', 0);
    useVariant('@/features/routes/hooks/useRouteDetailData', 0);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 0);
    useVariant('@/features/routes/hooks/useSectionDetailData', 0);
    useVariant('@/features/routes/hooks', 0);
    useVariant('@/features/routes/lib/renameSheet', 0);
  });

  /**
   * Scenario: a Ride route run both ways, so the chart offers a Forward and a
   * Reverse chip and the Summary marks each best with its direction's arrow.
   *
   * Expected behaviour: Forward is one colour across the page, the direction
   * pair's forward for the scheme on screen, never the sport's colour.
   */

  afterEach(() => {
    act(() => useThemePreferenceStore.setState({ preference: 'system' }));
  });

  describe('route page forward colour', () => {
    it.each([
      ['light', directionPair.light.forward],
      ['dark', directionPair.dark.forward],
    ] as const)(
      'paints Forward in the %s direction colour on the hero averages',
      async (scheme, forward) => {
        act(() => useThemePreferenceStore.setState({ preference: scheme }));
        const screen = await render(<RouteDetailScreen />);

        expect(directionLineArrowColour(screen)).toBe(forward);
        expect(forward).not.toBe(sportMarkColour('Ride', scheme === 'dark'));
      }
    );
  });
});
