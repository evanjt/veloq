import { nextMapSelection, withoutKind } from '@/features/maps/lib/mapSelection';
import type { ActivityBoundsItem } from '@/features/activity/types';
import { act, renderHook, fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  closeHost,
  openHost,
  patchHostCard,
  topCard,
  useMapSheetHosts,
  mapSheetHostKey,
} from '@/shared/app/mapSheetHost';
import {
  clearMapSelection,
  focusOnMap,
  hostFocusSeq,
  hostSelection,
  useHostFocusSeq,
  useHostSelection,
  selectOnMap,
  type MapSelection,
} from '@/shared/app/mapSelection';
import {
  MAP_SHEET_FULL_STOP,
  MAP_SHEET_HALF_STOP,
  MAP_SHEET_PEEK_STOP,
  useMapSheetStop,
  useMapSheetStops,
} from '@/shared/app/mapSheetStop';
import React from 'react';
import { PaperProvider } from 'react-native-paper';
import { router } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  EfficiencyDirection,
  FfiOffScale,
  type FfiCalendarSummary,
  type FfiSectionChartPoint,
  type FfiSectionPerformanceData,
  FfiSourceKind,
  FfiSourceState,
} from 'veloqrs';
import { sectionCardInHost } from '@/__tests__/__shared__/sectionCardInHost';
import { routeCardInHost } from '@/__tests__/__shared__/routeCardInHost';
import { countRenderedText } from '@/__tests__/__shared__/renderedText';
import { t as translate } from 'i18next';
import { initialiseI18n } from '@/i18n';
import { formatDuration } from '@/shared/format/format';
import {
  RouteCalendarCard,
  SectionCalendarCard,
} from '@/features/routes/screens/DetailCalendarCard';
import { fixtures } from '@/shared/demo/activity';
import { getRouteCoordinates } from '@/shared/demo/routes/routes';
import { useDebugStore } from '@/features/settings/light';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          ),
          FfiCorrelation_Tags: {
            TooFew: 'TooFew',
            Undefined: 'Undefined',
            Inconclusive: 'Inconclusive',
            Mover: 'Mover',
          },
          // The section's polyline and the route's representative are the same line.
          decodeCoords: () =>
            mockLineless
              ? []
              : (
                  jest
                    .requireActual('@/shared/demo/routes/routes')
                    .getRouteCoordinates('route-valais-ride-2') as [number, number][]
                ).map(([latitude, longitude]) => ({ latitude, longitude })),
        }),
    ],
    1
  )
);

jest.mock('@/features/wellness/hooks/useHasWellnessSource', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/wellness/hooks/useHasWellnessSource',
    [
      () => jest.requireActual('@/features/wellness/hooks/useHasWellnessSource'),
      () => ({
        useHasWellnessSource: () => true,
        hasWellnessSourceNow: () => true,
        useWellnessSource: () => undefined,
        wellnessSourceNow: () => undefined,
      }),
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => {
        const actual = jest.requireActual('react-i18next');
        const keys = { t: (key: string) => key };
        return {
          ...actual,
          useTranslation: (...args: unknown[]) =>
            mockRealText ? actual.useTranslation(...args) : keys,
        };
      },
    ],
    1
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        useIsFocused: () => true,
        Stack: Object.assign(() => null, { Screen: () => null }),
        useLocalSearchParams: () => ({ id: mockPageId }),
        useFocusEffect: () => {},
        router: {
          back: jest.fn(),
          push: jest.fn(),
          replace: jest.fn(),
          navigate: jest.fn(),
          dismissTo: jest.fn(),
        },
      }),
    ],
    1
  )
);

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-safe-area-context',
    [
      () => jest.requireActual('react-native-safe-area-context'),
      () => ({
        ...jest.requireActual('react-native-safe-area-context'),
        useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/useCacheDays', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useCacheDays',
    [() => jest.requireActual('@/shared/app/useCacheDays'), () => ({ useCacheDays: () => 90 })],
    1
  )
);

jest.mock('@/shared/debug/renderTimer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/renderTimer',
    [
      () => jest.requireActual('@/shared/debug/renderTimer'),
      () => ({
        logScreenRender: () => () => {},
        recordAppMetric: () => {},
      }),
    ],
    1
  )
);

jest.mock('@/shared/debug/useFFITimer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/debug/useFFITimer',
    [
      () => jest.requireActual('@/shared/debug/useFFITimer'),
      () => ({
        useFFITimer: () => ({ getPageMetrics: () => [] }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/async/useAfterNavigationTransition', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/async/useAfterNavigationTransition',
    [
      () => jest.requireActual('@/shared/async/useAfterNavigationTransition'),
      () => ({
        useAfterNavigationTransition: () => {},
      }),
    ],
    1
  )
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/withScreenBoundary',
    [
      () => jest.requireActual('@/shared/ui/withScreenBoundary'),
      () => ({
        withScreenBoundary: (component: unknown) => component,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings',
    [
      () => jest.requireActual('@/features/settings'),
      () => ({
        useDebugStore: (select: (state: { enabled: boolean }) => unknown) =>
          select({ enabled: false }),
        useGpxExport: () => ({
          exportGpx: jest.fn(),
          exportRouteGpx: jest.fn(),
          exportSectionGpx: jest.fn(),
          exporting: false,
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/components/RouteDetailMap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/RouteDetailMap',
    [
      () => jest.requireActual('@/features/routes/components/RouteDetailMap'),
      () => ({ RouteDetailMap: () => null }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        getEngine: () => mockEngineHandle ?? mockEngine,
        isEngineReady: () => true,
      }),
    ],
    1
  )
);

const activity = (id: string) =>
  ({
    id,
    name: id,
    bounds: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
  }) as unknown as ActivityBoundsItem;

const activityTap = (id: string) => ({ kind: 'activity' as const, activity: activity(id) });

const sectionTap = (sectionId: string) => ({ kind: 'section' as const, sectionId });

const routeTap = (routeId: string) => ({ kind: 'route' as const, routeId });

const harbour: MapSelection = { kind: 'section', id: 'g_harbour', range: { start: 3, end: 9 } };

const ridge: MapSelection = { kind: 'effort', id: 'g_ridge' };

let key: string;

const DEMO_ROUTE = 'route-valais-ride-2';

const RouteDetailScreen = routeCardInHost(undefined, { opensCards: true });

const SectionDetailScreen = sectionCardInHost(undefined, { opensCards: true });

let mockLineless = false;

let mockRealText = false;

let mockPageId = '';

type DemoAttempt = (typeof fixtures.activities)[number] & { _routeId: string | null };

const attempts = (fixtures.activities as DemoAttempt[])
  .filter((activity) => activity._routeId === DEMO_ROUTE)
  .map((activity) => ({
    id: activity.id,
    name: activity.name,
    date: Date.parse(`${activity.start_date_local}Z`) / 1000,
    time: activity.moving_time,
    distance: activity.distance,
    avgHr: activity.average_heartrate,
  }))
  .sort((a, b) => a.date - b.date);

const best = attempts.reduce((a, b) => (b.time < a.time ? b : a));

const routeLengthM = Math.round(attempts.reduce((sum, a) => sum + a.distance, 0) / attempts.length);

const routeLine = getRouteCoordinates(DEMO_ROUTE);

const chartPoints: FfiSectionChartPoint[] = attempts.map((a) => ({
  lapId: a.id,
  activityId: a.id,
  activityName: a.name,
  activityDate: a.date,
  speed: a.distance / a.time,
  sectionTime: a.time,
  sectionDistance: a.distance,
  direction: 'same',
  isBest: a.id === best.id,
  outsideDistanceBand: false,
  offScale: FfiOffScale.None,
  estimated: false,
}));

function calendarOf(): FfiCalendarSummary {
  const bestOf = (group: typeof attempts) => {
    const fastest = group.reduce((a, b) => (b.time < a.time ? b : a));
    return {
      count: group.length,
      bestTime: fastest.time,
      bestPace: fastest.distance / fastest.time,
      bestActivityId: fastest.id,
      bestActivityName: fastest.name,
    };
  };
  const years = new Map<number, typeof attempts>();
  for (const a of attempts) {
    const year = new Date(a.date * 1000).getUTCFullYear();
    years.set(year, [...(years.get(year) ?? []), a]);
  }
  return {
    years: [...years].map(([year, inYear]) => {
      const months = new Map<number, typeof attempts>();
      for (const a of inYear) {
        const month = new Date(a.date * 1000).getUTCMonth() + 1;
        months.set(month, [...(months.get(month) ?? []), a]);
      }
      return {
        year,
        traversalCount: inYear.length,
        activityCount: inYear.length,
        forward: bestOf(inYear),
        months: [...months].map(([month, inMonth]) => ({
          month,
          traversalCount: inMonth.length,
          activityCount: inMonth.length,
          forward: bestOf(inMonth),
        })),
      };
    }),
    forwardPr: bestOf(attempts),
    sectionDistance: routeLengthM,
  };
}

const BIN_SECS = 300;

const binStart = Math.floor(Math.min(...attempts.map((a) => a.time)) / BIN_SECS) * BIN_SECS;

const binCounts = attempts.reduce<number[]>((counts, a) => {
  const bin = Math.floor((a.time - binStart) / BIN_SECS);
  counts[bin] = (counts[bin] ?? 0) + 1;
  return counts;
}, []);

const withHr = attempts.filter((a) => a.avgHr != null);

const forwardStats = {
  avgTime: attempts.reduce((sum, a) => sum + a.time, 0) / attempts.length,
  avgSpeed: attempts.reduce((sum, a) => sum + a.distance / a.time, 0) / attempts.length,
  lastActivity: attempts[attempts.length - 1].date,
  count: attempts.length,
  outsideBandCount: 0,
};

const demoRead: FfiSectionPerformanceData = {
  sportType: 'Ride',
  sportCounts: [{ sportType: 'Ride', count: attempts.length }],
  calendarSummary: calendarOf(),
  performances: {
    records: [],
    bestForwardIsPr: false,
    bestReverseIsPr: false,
    forwardStats,
    bestForwardRecord: {
      activityId: best.id,
      activityName: best.name,
      activityDate: best.date,
      laps: [],
      lapCount: 1,
      bestTime: best.time,
      bestPace: best.distance / best.time,
      bestEstimated: false,
      avgTime: best.time,
      avgPace: best.distance / best.time,
      direction: 'same',
      sectionDistance: best.distance,
    },
  },
  chartData: {
    points: chartPoints,
    minSpeed: Math.min(...chartPoints.map((p) => p.speed)),
    maxSpeed: Math.max(...chartPoints.map((p) => p.speed)),
    hasReverseRuns: false,
    bestTimeEstimated: false,
    bestTimeIsRecord: false,
    bestTimeSecs: best.time,
    firstActivityDate: attempts[0].date,
    lastActivityDate: attempts[attempts.length - 1].date,
    totalActivities: attempts.length,
  },
  excludedPoints: [],
  lapRecords: [],
  bestForwardIsRecord: true,
  bestReverseIsRecord: false,
  trendCurves: {},
  histograms: {
    forward: {
      startSecs: binStart,
      binWidthSecs: BIN_SECS,
      counts: Array.from(binCounts, (count) => count ?? 0),
      binned: attempts.length,
      unbinnedOutsideBand: 0,
    },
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
    } as unknown as FfiSectionPerformanceData['correlations'][number],
  ],
  correlationFloor: 8,
  curves: {
    gridStepM: 10,
    splitStepM: 100,
    sectionLengthM: routeLengthM,
    forward: {
      referenceActivityId: best.id,
      referenceSource: 0 as never,
      defaultReference: 0 as never,
      laps: attempts.slice(-2).map((a) => ({
        activityId: a.id,
        startIndex: 0,
        activityDate: a.date,
        deltaSecs: Float32Array.from([0, a.time - best.time]),
        splitDeltaSecs: Float32Array.from([a.time - best.time]),
        splitSecs: Float32Array.from([a.time]),
        endDeltaSecs: a.time - best.time,
      })),
      missing: [],
      peakDeltaSecs: Math.max(...attempts.slice(-2).map((a) => Math.abs(a.time - best.time))),
      // With no attempt chosen the delta plot is the typical attempt's, so it is offered only
      // where the engine gives one.
      splitSummary: {
        medianSecs: Float32Array.from([attempts[attempts.length - 1]!.time - best.time]),
        lowerQuartileSecs: Float32Array.from([NaN]),
        upperQuartileSecs: Float32Array.from([NaN]),
        laps: [5],
      },
    },
  },
  curvesPending: false,
  efficiencyTrend: {
    sectionId: 'demo',
    sectionName: 'Valais',
    sportType: 'Ride',
    points: withHr.map((a) => {
      const paceSecsPerKm = a.time / (a.distance / 1000);
      return {
        date: a.date,
        paceSecsPerKm,
        avgHr: a.avgHr ?? 0,
        hrAtReferencePace: (a.avgHr ?? 0) / paceSecsPerKm,
      };
    }),
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
    direction: EfficiencyDirection.Improving,
    hrChangeBpm: -2,
    effortCount: withHr.length,
  },
  scatterFocus: {
    forward: {
      low: Math.min(...chartPoints.map((p) => p.speed)),
      high: Math.max(...chartPoints.map((p) => p.speed)),
      slowCount: 0,
      fastCount: 0,
      paceTicksMetric: [],
      paceTicksImperial: [],
    },
  },
  recordProgression: { forward: [], reverse: [] },
  preview: {},
  bestEfforts: { forward: [], reverse: [] },
  progress: {},
  forwardLine: {
    bestTimeSecs: best.time,
    bestEstimated: false,
    bestIsRecord: true,
    avgTimeSecs: forwardStats.avgTime,
  },
};

const twice = attempts[attempts.length - 1];

const lap = (n: number) => ({
  id: `${twice.id}-lap-${n}`,
  activityId: twice.id,
  time: twice.time,
  pace: twice.distance / twice.time,
  distance: twice.distance,
  direction: 'same',
  startIndex: 0,
  endIndex: 1,
  excluded: false,
  outsideDistanceBand: false,
  isRecord: false,
  estimated: false,
});

const sectionRead: FfiSectionPerformanceData = {
  ...demoRead,
  lapRecords: [
    {
      activityId: twice.id,
      activityName: twice.name,
      activityDate: twice.date,
      laps: [lap(1), lap(2)],
      lapCount: 2,
      bestTime: twice.time,
      bestPace: twice.distance / twice.time,
      bestEstimated: false,
      avgTime: twice.time,
      avgPace: twice.distance / twice.time,
      direction: 'same',
      sectionDistance: twice.distance,
    },
  ],
};

const SECTION_ID = 'sec-valais';

const GROUP_ID = 'grp-valais';

const activityIds = attempts.map((a) => a.id);

const DEFAULT_BLOCKS = [
  { id: 'performance', shown: true, anchor: true },
  { id: 'efforts', shown: true, anchor: false },
];

const ONE_BEST_EFFORT = {
  rank: 1,
  activityId: 'act-best',
  lapId: 'lap-best',
  activityName: 'Hill',
  activityDate: 1_700_000_000,
  timeSecs: 95,
  speed: 10,
  isRecord: true,
  estimated: false,
};

/**
 * A handle standing in for the engine, so a read the card shares under the engine that answered
 * it is not carried into a case that changes what the engine answers.
 */
let mockEngineHandle: object | null = null;

const mockEngine = {
  subscribe: () => () => {},
  getLibrarySources: () => [{ kind: FfiSourceKind.Intervals, state: FfiSourceState.Connected }],
  getSectionDetailData: jest.fn(() => ({
    activityCount: attempts.length,
    section: {
      id: SECTION_ID,
      sectionType: 'auto',
      name: 'Valais climb',
      sportTypes: ['Ride'],
      encodedPolyline: new ArrayBuffer(0),
      distanceMeters: routeLengthM,
      activityIds,
      activityPortions: attempts.map((a) => ({
        activityId: a.id,
        startIndex: 0,
        endIndex: routeLine.length - 1,
        distanceMeters: a.distance,
        direction: 'same',
      })),
      visitCount: attempts.length,
      isUserDefined: false,
      createdAt: '2026-01-01T00:00:00Z',
      // A climb, so its grades are drawn in the summary.
      klass: 'climb',
      elevationGainM: 640,
      elevationLossM: 20,
      avgGradePercent: 5.2,
      maxGradePercent: 9.8,
      // Flagged and removed, so the section-only banners and badge are drawn.
      disabled: true,
      isLift: true,
    },
    mergeCandidates: [
      {
        sectionId: 'sec-valais-twin',
        sportTypes: ['Ride'],
        distanceMeters: routeLengthM,
        visitCount: 3,
        overlapPct: 90,
        centerDistanceMeters: 20,
      },
    ],
    excludedActivityIds: [],
    hasOriginalBounds: false,
    activityRows: [],
    mapSignatures: [],
    missingTimeStreamIds: [],
    history: [{ id: 1, at: '2026-01-01T00:00:00Z', kind: 'created' }],
    geometryVersions: [],
    blocks: DEFAULT_BLOCKS,
  })),
  getSectionDetailPerformance: jest.fn(() => sectionRead),
  getExcludedActivityIds: jest.fn(() => []),
  getRouteDetailData: jest.fn(() => ({
    activityCount: attempts.length,
    group: {
      groupId: GROUP_ID,
      representativeId: best.id,
      activityIds,
      customName: 'Valais ride',
    },
    distanceMeters: routeLengthM,
    elevationGainMeters: 640,
    encodedRepresentative: new ArrayBuffer(0),
    excludedAttempts: [],
    mapSignatures: [],
    missingTimeStreamIds: [],
  })),
  getRouteDetailPerformance: jest.fn(() => demoRead),
  excludeActivityFromRoute: jest.fn(),
  includeActivityInRoute: jest.fn(),
  setRouteRepresentative: jest.fn(),
  resetRouteRepresentative: jest.fn(),
};

interface SharedElement {
  element: string;
  section: string;
  route: string;
}

const SHARED: SharedElement[] = [
  { element: 'hero stats row', section: 'section-detail-stats', route: 'route-detail-stats' },
  {
    element: 'performance controls',
    section: 'performance-controls',
    route: 'performance-controls',
  },
  { element: 'range menu', section: 'section-time-range', route: 'section-time-range' },
  { element: 'view menu', section: 'chart-view', route: 'chart-view' },
  {
    element: 'direction lines',
    section: 'section-direction-lines',
    route: 'section-direction-lines',
  },
  {
    element: 'date line',
    section: 'section-card-date-line',
    route: 'route-card-date-line',
  },
];

/** The read with some of its rides logged as a second sport, so each page offers a sport menu. */
const withSecondSport = (read: FfiSectionPerformanceData): FfiSectionPerformanceData => ({
  ...read,
  sportCounts: [...read.sportCounts, { sportType: 'VirtualRide', count: 2 }],
});

/** The read with its latest ride also taken the other way, so both directions hold attempts. */
const withReverseAttempt = (read: FfiSectionPerformanceData): FfiSectionPerformanceData => {
  const latest = read.chartData.points[read.chartData.points.length - 1]!;
  return {
    ...read,
    performances: {
      ...read.performances!,
      reverseStats: {
        avgTime: latest.sectionTime,
        avgSpeed: latest.speed,
        lastActivity: latest.activityDate,
        count: 1,
        outsideBandCount: 0,
      },
    },
    chartData: {
      ...read.chartData,
      points: [
        ...read.chartData.points,
        { ...latest, lapId: `${latest.lapId}-back`, direction: 'reverse', isBest: false },
      ],
      hasReverseRuns: true,
    },
  };
};

/** Opens a page over the reads `transform` gives, then puts the plain reads back. */
async function withReads<T>(
  transform: (read: FfiSectionPerformanceData) => FfiSectionPerformanceData,
  body: () => Promise<T>
): Promise<T> {
  mockEngine.getSectionDetailPerformance.mockImplementation(() => transform(sectionRead));
  mockEngine.getRouteDetailPerformance.mockImplementation(() => transform(demoRead));
  try {
    return await body();
  } finally {
    mockEngine.getSectionDetailPerformance.mockImplementation(() => sectionRead);
    mockEngine.getRouteDetailPerformance.mockImplementation(() => demoRead);
  }
}

interface SectionOnlyElement {
  element: string;
  section: string;
}

const SECTION_ONLY: SectionOnlyElement[] = [
  { element: 'accept', section: 'section-accept-button' },
  { element: 'lift badge', section: 'section-lift-state' },
  { element: 'disabled banner', section: 'section-disabled-banner' },
  { element: 'merge banner', section: 'section-merge-banner' },
];

async function openPage(page: 'section' | 'route') {
  mockPageId = page === 'section' ? SECTION_ID : GROUP_ID;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const screen = await render(
    <QueryClientProvider client={client}>
      {page === 'section' ? <SectionDetailScreen /> : <RouteDetailScreen />}
    </QueryClientProvider>
  );
  // The section page reads its lap times once the stream check settles.
  await act(async () => {});
  return screen;
}

let headerOptions: { headerRight?: () => React.ReactElement | null } = {};

const SectionWithHeader = sectionCardInHost((next) => {
  headerOptions = next;
});

async function openSectionWithHeader() {
  mockPageId = SECTION_ID;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <SectionWithHeader />
    </QueryClientProvider>
  );
  await act(async () => {});
  await render(<PaperProvider>{headerOptions.headerRight?.()}</PaperProvider>);
}

async function menuRows() {
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  await fireEvent.press(screen.getByTestId('section-overflow-menu'));
  await act(async () => {
    jest.advanceTimersByTime(400);
  });
  return screen.getAllByRole('menuitem').map((row) => row.props.accessibilityLabel as string);
}

afterAll(settleVariants);

describe('mapSelection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/features/wellness/hooks/useHasWellnessSource', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-i18next', 0);
    useVariant('expo-router', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/useCacheDays', 0);
    useVariant('@/shared/debug/renderTimer', 0);
    useVariant('@/shared/debug/useFFITimer', 0);
    useVariant('@/shared/async/useAfterNavigationTransition', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/features/routes/components/RouteDetailMap', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: the athlete taps one thing on the regional map, then another.
   *
   * Expected behaviour: the map holds one selection. A tap on a new activity, section
   * or route replaces the current one, and a tap on bare ground clears it, so two
   * popups never stack and one back press closes the one on screen.
   */

  describe('nextMapSelection', () => {
    it('a section tap after an activity leaves only the section', () => {
      const after = nextMapSelection(
        nextMapSelection(null, activityTap('a1')),
        sectionTap('ridge')
      );

      expect(after).toEqual({ kind: 'section', sectionId: 'ridge' });
    });

    it('an activity tap after a section, a marker or a spider point, leaves only the activity', () => {
      const after = nextMapSelection(
        nextMapSelection(null, sectionTap('ridge')),
        activityTap('a1')
      );

      expect(after?.kind).toBe('activity');
      expect(after?.kind === 'activity' && after.selected.activity.id).toBe('a1');
    });

    it('a route tap replaces an activity or a section, and a tap on either replaces a route', () => {
      const onRoute = nextMapSelection(null, routeTap('r1'));

      expect(nextMapSelection(onRoute, activityTap('a1'))?.kind).toBe('activity');
      expect(nextMapSelection(onRoute, sectionTap('ridge'))).toEqual({
        kind: 'section',
        sectionId: 'ridge',
      });
      expect(nextMapSelection(onRoute, routeTap('r2'))).toEqual({ kind: 'route', routeId: 'r2' });
      expect(nextMapSelection(nextMapSelection(null, activityTap('a1')), routeTap('r1'))).toEqual({
        kind: 'route',
        routeId: 'r1',
      });
    });

    vaultIt('an empty tap clears whichever selection was held', () => {
      expect(nextMapSelection(null, { kind: 'empty' })).toBeNull();
      expect(
        nextMapSelection(nextMapSelection(null, activityTap('a1')), { kind: 'empty' })
      ).toBeNull();
      expect(
        nextMapSelection(nextMapSelection(null, sectionTap('ridge')), { kind: 'empty' })
      ).toBeNull();
      expect(
        nextMapSelection(nextMapSelection(null, routeTap('r1')), { kind: 'empty' })
      ).toBeNull();
    });

    it('an activity selection opens holding the tapped activity', () => {
      const after = nextMapSelection(null, activityTap('a1'));

      expect(after).toEqual({
        kind: 'activity',
        selected: {
          activity: activity('a1'),
        },
      });
    });
  });

  describe('withoutKind', () => {
    it('hiding sections clears a section and keeps an activity', () => {
      const activityHeld = nextMapSelection(null, activityTap('a1'));

      expect(withoutKind(nextMapSelection(null, sectionTap('ridge')), 'section')).toBeNull();
      expect(withoutKind(activityHeld, 'section')).toBe(activityHeld);
    });

    it('hiding activities clears an activity and keeps a route', () => {
      const routeHeld = nextMapSelection(null, routeTap('r1'));

      expect(withoutKind(nextMapSelection(null, activityTap('a1')), 'activity')).toBeNull();
      expect(withoutKind(routeHeld, 'activity')).toBe(routeHeld);
    });
  });

  /**
   * Scenario: a row on a detail card asks the map to show its subject. The host holds that
   * selection until another is chosen or it is cleared, and moves the sheet down to Peek so the
   * subject is on the map.
   */

  beforeEach(() => {
    useMapSheetHosts.setState({ hosts: {} });
    useMapSheetStops.setState({ sheets: {}, presenters: {} });
    key = openHost('route', 'g_orchard');
  });

  describe('focusOnMap', () => {
    it('holds the selection on the card and nothing else of its state', () => {
      patchHostCard(key, 0, { sport: 'Ride' });

      focusOnMap(key, 0, harbour);

      expect(hostSelection(key, 0)).toEqual(harbour);
      expect(topCard(useMapSheetHosts.getState().hosts, key)?.state.sport).toBe('Ride');
    });

    it('keeps the selection while the card writes other fields', () => {
      focusOnMap(key, 0, harbour);

      patchHostCard(key, 0, { sport: 'Run' });
      patchHostCard(key, 0, { sport: 'Ride' });

      expect(hostSelection(key, 0)).toEqual(harbour);
    });

    it('replaces the selection when another is chosen', () => {
      focusOnMap(key, 0, harbour);
      focusOnMap(key, 0, ridge);

      expect(hostSelection(key, 0)).toEqual(ridge);
    });

    it('bumps the focus sequence on every call, so the same pick fits the camera again', () => {
      expect(hostFocusSeq(key, 0)).toBe(0);
      focusOnMap(key, 0, harbour);
      expect(hostFocusSeq(key, 0)).toBe(1);
      focusOnMap(key, 0, { ...harbour });
      expect(hostFocusSeq(key, 0)).toBe(2);
    });

    it('keeps one card apart from another in the same host', () => {
      focusOnMap(key, 0, harbour);

      expect(hostSelection(key, 1)).toBeNull();
      expect(hostFocusSeq(key, 1)).toBe(0);
    });

    it('does nothing for a host that is not open', () => {
      focusOnMap('route:g_gone', 0, harbour);

      expect(hostSelection('route:g_gone', 0)).toBeNull();
      expect(useMapSheetHosts.getState().hosts['route:g_gone']).toBeUndefined();
    });

    it.each([
      ['Half', MAP_SHEET_HALF_STOP],
      ['Full', MAP_SHEET_FULL_STOP],
    ])('lowers the sheet to Peek from %s', (_name, from) => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(key, present));
      act(() => result.current.request(from));
      present.mockClear();

      act(() => focusOnMap(key, 0, harbour));

      expect(present).toHaveBeenCalledTimes(1);
      expect(present).toHaveBeenCalledWith(MAP_SHEET_PEEK_STOP);
      expect(result.current.stop).toBe(MAP_SHEET_PEEK_STOP);
    });

    it('asks the sheet for nothing when it already rests at Peek', () => {
      const present = jest.fn();
      const { result } = renderHook(() => useMapSheetStop(key, present));
      act(() => result.current.request(MAP_SHEET_PEEK_STOP));
      present.mockClear();

      act(() => focusOnMap(key, 0, harbour));

      expect(present).not.toHaveBeenCalled();
      expect(hostFocusSeq(key, 0)).toBe(1);
    });
  });

  describe('selectOnMap', () => {
    it('holds the selection and leaves the sheet and the focus sequence alone', () => {
      const present = jest.fn();
      renderHook(() => useMapSheetStop(key, present));

      selectOnMap(key, 0, ridge);

      expect(hostSelection(key, 0)).toEqual(ridge);
      expect(hostFocusSeq(key, 0)).toBe(0);
      expect(present).not.toHaveBeenCalled();
    });

    it('writes the same hosts back for a selection already held', () => {
      selectOnMap(key, 0, harbour);
      const before = useMapSheetHosts.getState().hosts;

      selectOnMap(key, 0, { ...harbour, range: { ...harbour.range! } });

      expect(useMapSheetHosts.getState().hosts).toBe(before);
    });
  });

  describe('clearMapSelection', () => {
    it('drops the selection and leaves the sheet where it is', () => {
      const present = jest.fn();
      renderHook(() => useMapSheetStop(key, present));
      focusOnMap(key, 0, harbour);
      present.mockClear();

      clearMapSelection(key, 0);

      expect(hostSelection(key, 0)).toBeNull();
      expect(present).not.toHaveBeenCalled();
    });

    it('is gone with the host', () => {
      focusOnMap(key, 0, harbour);
      closeHost(key);

      expect(hostSelection(key, 0)).toBeNull();
    });
  });

  describe('the readers a map holds', () => {
    it('follow the selection and the focus sequence of one card', () => {
      const selection = renderHook(() => useHostSelection(key, 0));
      const seq = renderHook(() => useHostFocusSeq(key, 0));
      expect(selection.result.current).toBeNull();
      expect(seq.result.current).toBe(0);

      act(() => focusOnMap(key, 0, harbour));
      expect(selection.result.current).toEqual(harbour);
      expect(seq.result.current).toBe(1);

      act(() => selectOnMap(key, 0, ridge));
      expect(selection.result.current).toEqual(ridge);
      expect(seq.result.current).toBe(1);
    });
  });
});

describe('sectionAndRoutePagesShareElements', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/features/wellness/hooks/useHasWellnessSource', 1);
    useVariant('react-native-iap', 0);
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/app/useCacheDays', 1);
    useVariant('@/shared/debug/renderTimer', 1);
    useVariant('@/shared/debug/useFFITimer', 1);
    useVariant('@/shared/async/useAfterNavigationTransition', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/features/routes/components/RouteDetailMap', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: one demo route ridden many times, and a section drawn along it
   * whose traversals are the route's attempts, so the section page and the
   * route page describe the same efforts from one performance read.
   *
   * Expected behaviour: every element the two pages share is on both, found by
   * its testID, and every element the section page keeps to itself is on the
   * section page and not on the route page. The table below is the record of
   * which is which.
   */

  // Keys by default; the suite that counts stated numbers turns on the real English text.

  // The section map waits for the navigation transition; it is not under test.

  /** The engine's forward average over every traversal, which the direction averages line draws. */

  /** The one read both pages draw, over the demo route's rides. */

  /** One ride crossed the section twice, which only a section can hold. */

  /** Every element the route page carries over from the section page. */

  /** Elements that describe a section and not a whole route. */

  describe('the section page and the route page over one demo route', () => {
    // The wellness card is experimental, drawn only with the developer switch on.
    beforeEach(() =>
      useDebugStore.setState({
        experimentalFeatures: {
          sectionCorrelations: true,
          garminUpdate: true,
        },
      })
    );
    afterEach(() => useDebugStore.setState({ experimentalFeatures: {} }));

    it('dates the first and last attempt the same on both pages', async () => {
      expect(attempts.length).toBeGreaterThan(2);
      // The section page's line leads with the range it is narrowed to; the span closes both.
      const span = (line: unknown) => String(line).split(' · ').at(-1);

      const sectionPage = await openPage('section');
      const sectionSpan = span(sectionPage.getByTestId('section-card-date-line').props.children);
      await sectionPage.unmount();
      const routePage = await openPage('route');
      const routeSpan = span(routePage.getByTestId('route-card-date-line').props.children);

      expect(routeSpan).toEqual(sectionSpan);
      expect(sectionSpan).toMatch(/–/);
    });

    it.each([
      ['section', SECTION_ID, SectionCalendarCard],
      ['route', GROUP_ID, RouteCalendarCard],
    ] as const)(
      'carries the calendar, the experimental cards and the data range on the %s calendar card',
      async (page, id, Card) => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const view = await render(
          <QueryClientProvider client={client}>
            <Card id={id} />
          </QueryClientProvider>
        );
        await act(async () => {});

        for (const testID of [
          'section-calendar',
          'section-correlation-card',
          'data-range-footer',
        ]) {
          expect(view.getByTestId(testID)).toBeTruthy();
        }
        // The efficiency card sits on a section's card under its best efforts, and on a route's calendar.
        expect(view.queryByTestId('section-efficiency-card') !== null).toBe(page === 'route');
      }
    );

    it('draws no Summary card on either page', async () => {
      const sectionPage = await openPage('section');
      expect(sectionPage.queryByTestId('section-summary')).toBeNull();
      await sectionPage.unmount();
      const routePage = await openPage('route');
      expect(routePage.queryByTestId('section-summary')).toBeNull();
    });

    vaultIt.each(SHARED)('finds the $element on both pages', async ({ section, route }) => {
      const sectionPage = await openPage('section');
      expect(sectionPage.queryByTestId(section)).not.toBeNull();
      await sectionPage.unmount();

      const routePage = await openPage('route');
      expect(routePage.queryByTestId(route)).not.toBeNull();
    });

    // One sport leaves nothing to choose and the Peek states it, so the menu is drawn only
    // where the rides span more than one sport.
    vaultIt('finds the sport menu on both pages once the rides span two sports', async () => {
      await withReads(withSecondSport, async () => {
        const sectionPage = await openPage('section');
        expect(sectionPage.queryByTestId('section-sport')).not.toBeNull();
        await sectionPage.unmount();

        const routePage = await openPage('route');
        expect(routePage.queryByTestId('section-sport')).not.toBeNull();
      });
    });

    vaultIt.each(['section', 'route'] as const)(
      'moves the calendar, the experimental cards, the data range and both exports off the %s page',
      async (page) => {
        const view = await openPage(page);
        for (const id of [
          'section-calendar',
          'section-calendar-header',
          'section-efficiency-card',
          'section-correlation-card',
          'data-range-footer',
          `${page}-export-gpx`,
          `${page}-export-fit`,
        ]) {
          expect(view.queryByTestId(id)).toBeNull();
        }
      }
    );

    vaultIt('lists the route links under the chart in one group', async () => {
      const view = await openPage('route');
      const labels = ['route-open-calendar', 'route-open-export'];
      labels.forEach((id) => expect(view.getByTestId(id)).toBeTruthy());
      expect(view.getAllByTestId('row-divider')).toHaveLength(labels.length - 1);
    });

    vaultIt("pushes the route's calendar card from its link", async () => {
      const view = await openPage('route');

      await fireEvent.press(view.getByTestId('route-open-calendar'));

      const pushed = Object.values(useMapSheetHosts.getState().hosts).flatMap((host) =>
        host.cards.slice(1)
      );
      expect(pushed.map((card) => card.kind)).toEqual(['route-calendar']);
      expect(pushed[0]?.params).toMatchObject({
        range: expect.any(String),
        sport: expect.any(String),
      });
    });

    vaultIt("opens the export sheet from the route's export link", async () => {
      const view = await openPage('route');

      await fireEvent.press(view.getByTestId('route-open-export'));

      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({ pathname: 'sheets/export' })
      );
    });

    vaultIt('opens the export sheet from the section overflow menu', async () => {
      jest.useFakeTimers();
      await openSectionWithHeader();

      expect(await menuRows()).toContain('export.title');
      await fireEvent.press(screen.getByRole('menuitem', { name: 'export.title' }));

      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({ pathname: 'sheets/export' })
      );
    });

    vaultIt('pushes the section history card from the overflow menu', async () => {
      jest.useFakeTimers();
      await openSectionWithHeader();
      jest.mocked(router.push).mockClear();

      expect((await menuRows()).some((row) => row.startsWith('sectionHistory.title'))).toBe(true);
      await fireEvent.press(screen.getByRole('menuitem', { name: /^sectionHistory\.title/ }));

      const pushed = Object.values(useMapSheetHosts.getState().hosts).flatMap((host) =>
        host.cards.slice(1)
      );
      expect(pushed.map((card) => card.kind)).toEqual(['section-history']);
    });

    vaultIt.each(SECTION_ONLY)(
      'finds the $element on the section page alone',
      async ({ section }) => {
        const sectionPage = await openPage('section');
        expect(sectionPage.queryByTestId(section)).not.toBeNull();
        await sectionPage.unmount();

        const routePage = await openPage('route');
        expect(routePage.queryByTestId(section)).toBeNull();
      }
    );
  });

  /**
   * Scenario: a card over the demo route, its best and its count known.
   *
   * Expected behaviour: the Peek states the count and the best once, and nothing else on the card
   * says either again: not the stats row under the chart, the direction switch or the sport menu.
   * The selected attempt is one attempt's own figure, not the range's, so it is not counted.
   */

  describe('a card states each number once', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
      mockRealText = true;
    });
    afterAll(() => {
      mockRealText = false;
    });

    it.each([
      ['section', 'sections.traversalsCount'],
      ['route', 'maps.activitiesCount'],
    ] as const)('on the %s page', async (page, countKey) => {
      const view = await openPage(page);
      const tree = view.toJSON();
      // The attempt on show states its own time, which may be the best's.
      const skip = ['selected-attempt-card'];

      expect(countRenderedText(tree, formatDuration(best.time), skip)).toBe(1);
      expect(countRenderedText(tree, translate(countKey, { count: attempts.length }), skip)).toBe(
        1
      );
    });

    /**
     * Scenario: the direction's best was projected to a gate rather than timed on the ground.
     *
     * Expected behaviour: the direction line under the stats marks that best estimated, and the
     * row under the chart does not say it again.
     */
    it.each(['section', 'route'] as const)(
      'marks an estimated best once on the %s page',
      async (page) => {
        const estimatedRead = (read: FfiSectionPerformanceData): FfiSectionPerformanceData => ({
          ...read,
          performances: {
            ...read.performances!,
            bestForwardRecord: { ...read.performances!.bestForwardRecord!, bestEstimated: true },
          },
          chartData: {
            ...read.chartData,
            bestTimeEstimated: true,
            points: read.chartData.points.map((p) => (p.isBest ? { ...p, estimated: true } : p)),
          },
          forwardLine: { ...read.forwardLine!, bestEstimated: true },
        });
        mockEngine.getSectionDetailPerformance.mockImplementation(() => estimatedRead(sectionRead));
        mockEngine.getRouteDetailPerformance.mockImplementation(() => estimatedRead(demoRead));
        try {
          const view = await openPage(page);
          const tree = view.toJSON();
          // The legend names what an estimated mark on the plot means, not which best is estimated.
          const skip = ['selected-attempt-card', 'scatter-legend'];
          const marks =
            countRenderedText(tree, 'estimated', skip) + countRenderedText(tree, 'Estimated', skip);

          expect(view.getByTestId('section-direction-line-forward').props.children).toContain(
            'estimated'
          );
          expect(marks).toBe(1);
        } finally {
          mockEngine.getSectionDetailPerformance.mockImplementation(() => sectionRead);
          mockEngine.getRouteDetailPerformance.mockImplementation(() => demoRead);
        }
      }
    );
  });

  /** The section's card, then its header's overflow menu, drawn as the host draws it. */

  /** Opens the menu, letting its popup lay itself out first, as a running app does. */

  /**
   * Scenario: at Half the sheet's header rows, a row holding one button, the sport chips and a
   * heading pushed the performance plot below the sheet's edge.
   *
   * Expected behaviour: the climbing joins the stats line, Edit bounds is in the overflow menu,
   * Accept sits in the Peek, the sport chips and the range share one row above the chart with no
   * heading, and the direction's figures sit under the plot.
   */

  describe("a section card's blocks", () => {
    const drawn = () =>
      screen
        .queryAllByTestId(/^(performance-controls|section-best-efforts)$/)
        .map((node) => String(node.props.testID));

    const read = mockEngine.getSectionDetailData.getMockImplementation()!;
    beforeEach(() => {
      mockEngineHandle = Object.create(mockEngine);
    });
    const readPerformance = mockEngine.getSectionDetailPerformance.getMockImplementation()!;
    afterEach(() => {
      mockEngineHandle = null;
      mockEngine.getSectionDetailData.mockImplementation(read);
      mockEngine.getSectionDetailPerformance.mockImplementation(readPerformance);
    });

    function readBlocks(blocks: typeof DEFAULT_BLOCKS) {
      mockEngine.getSectionDetailData.mockImplementation(() => ({ ...read(), blocks }));
    }

    function withOneBestEffort() {
      mockEngine.getSectionDetailPerformance.mockImplementation(() => ({
        ...readPerformance(),
        bestEfforts: { forward: [ONE_BEST_EFFORT], reverse: [] },
      }));
    }

    it('draws the best efforts below the chart in the default layout', async () => {
      withOneBestEffort();
      readBlocks(DEFAULT_BLOCKS);
      await openPage('section');

      expect(drawn()).toEqual(['performance-controls', 'section-best-efforts']);
    });

    it('draws the best efforts above the chart when the layout ranks them first', async () => {
      withOneBestEffort();
      readBlocks([
        { id: 'efforts', shown: true, anchor: false },
        { id: 'performance', shown: true, anchor: true },
      ]);
      await openPage('section');

      expect(drawn()).toEqual(['section-best-efforts', 'performance-controls']);
    });

    it('draws no best efforts the layout hides, and names the hidden block under the chart', async () => {
      withOneBestEffort();
      readBlocks([DEFAULT_BLOCKS[0], { id: 'efforts', shown: false, anchor: false }]);
      await openPage('section');

      expect(drawn()).toEqual(['performance-controls']);
      expect(screen.getByTestId('section-layout-hidden')).toBeTruthy();
    });

    it('draws no link row under the chart, since the rows live in the menu and the selected effort', async () => {
      readBlocks(DEFAULT_BLOCKS);
      await openPage('section');

      expect(screen.queryAllByTestId(/^section-open-/)).toEqual([]);
    });
  });

  describe("a section sheet's rows above the chart", () => {
    beforeEach(() => {
      mockLineless = false;
      useMapSheetStops.setState({ sheets: {}, presenters: {} });
    });
    afterEach(() => jest.useRealTimers());

    vaultIt('draws no action row and no separate climbing row', async () => {
      const page = await openPage('section');

      expect(page.queryByTestId('section-action-row')).toBeNull();
      expect(page.queryByTestId('section-detail-climb')).toBeNull();
    });

    vaultIt(
      'lists Edit bounds after Open in map in the overflow menu, and choosing it enters the tool',
      async () => {
        jest.useFakeTimers();
        await openSectionWithHeader();

        const rows = await menuRows();
        expect(rows.slice(0, 3)).toEqual([
          'sections.showOnMap',
          'sections.openInMap',
          'sections.editBounds',
        ]);

        await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.editBounds' }));
        const sheets = Object.values(useMapSheetStops.getState().sheets);
        expect(sheets.some((sheet) => sheet.toolReturn !== null)).toBe(true);
      }
    );

    it('shows the section on the map behind the page from Show on map, first in the menu', async () => {
      jest.useFakeTimers();
      await openSectionWithHeader();
      jest.mocked(router.dismissTo).mockClear();

      const rows = await menuRows();
      expect(rows[0]).toBe('sections.showOnMap');

      await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.showOnMap' }));
      expect(router.dismissTo).not.toHaveBeenCalled();
      const key = mapSheetHostKey('section', SECTION_ID);
      expect(hostSelection(key, 0)).toEqual({ kind: 'section', id: SECTION_ID });
      expect(hostFocusSeq(key, 0)).toBe(1);
    });

    it('opens the Map tab on the section from Open in map', async () => {
      jest.useFakeTimers();
      await openSectionWithHeader();
      jest.mocked(router.dismissTo).mockClear();

      expect(await menuRows()).toContain('sections.openInMap');

      // The section page is a sheet over the map: it has to be popped, or it stays covering the popup.
      await fireEvent.press(screen.getByRole('menuitem', { name: 'sections.openInMap' }));
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      expect(router.dismissTo).toHaveBeenCalledWith({
        pathname: '/map',
        params: { section: SECTION_ID },
      });
    });

    vaultIt('lists no Edit bounds for a section with no line', async () => {
      mockLineless = true;
      jest.useFakeTimers();
      await openSectionWithHeader();

      expect(await menuRows()).not.toContain('sections.editBounds');
    });

    vaultIt('lists no Export in the overflow menu for a section with no line', async () => {
      mockLineless = true;
      jest.useFakeTimers();
      await openSectionWithHeader();

      const rows = await menuRows();
      expect(rows).not.toContain('export.title');
      expect(rows.some((row) => row.startsWith('sectionHistory.title'))).toBe(true);
    });

    vaultIt('offers Accept inside the Peek while the section is offered', async () => {
      const page = await openPage('section');

      const accept = within(page.getByTestId('section-card-peek')).getByRole('button', {
        name: 'sections.acceptSection',
      });
      expect(accept).toHaveTextContent('sections.acceptSection');
      const glyph = accept.findAll((n) => typeof n.props.name === 'string')[0]?.props.name;
      expect(glyph).not.toMatch(/^pin/);
      expect(glyph).not.toBe('check-circle');
    });

    it('states the climbing on the stats line', async () => {
      const page = await openPage('section');

      expect(page.getByTestId('section-detail-stats')).toHaveTextContent(/2,100 ft/);
    });

    vaultIt(
      'puts the sport, view and range menus in one row above the chart, with no heading',
      async () => {
        await withReads(withSecondSport, async () => {
          const page = await openPage('section');
          const controls = page.getByTestId('performance-controls');

          expect(within(controls).queryByTestId('section-sport')).not.toBeNull();
          expect(within(controls).queryByTestId('section-time-range')).not.toBeNull();
          expect(within(controls).queryByTestId('chart-view')).not.toBeNull();
          expect(page.queryByText('sections.performanceOverTime')).toBeNull();
        });
      }
    );

    // The direction row is drawn only where both directions hold attempts.
    vaultIt("draws the direction's figures under the plot", async () => {
      await withReads(withReverseAttempt, async () => {
        const page = await openPage('section');
        const order = page.UNSAFE_root.findAll(
          (node) =>
            typeof node.type === 'string' &&
            ['section-scatter-chart', 'stats-row-forward'].includes(node.props.testID)
        ).map((node) => node.props.testID as string);

        expect(order[0]).toBe('section-scatter-chart');
        expect(order).toContain('stats-row-forward');
      });
    });
  });

  describe("a route sheet's rows above the chart", () => {
    vaultIt('puts the sport, view and range menus in one row above the chart', async () => {
      await withReads(withSecondSport, async () => {
        const page = await openPage('route');
        const controls = page.getByTestId('performance-controls');

        expect(within(controls).queryByTestId('section-sport')).not.toBeNull();
        expect(within(controls).queryByTestId('section-time-range')).not.toBeNull();
      });
    });
  });
});
