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

import { hostFocusSeq, hostSelection } from '@/shared/app/mapSelection';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { router } from 'expo-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EfficiencyDirection, FfiOffScale } from 'veloqrs';
import type { FfiCalendarSummary, FfiSectionChartPoint, FfiSectionPerformanceData } from 'veloqrs';
import { sectionCardInHost } from '../__shared__/sectionCardInHost';
import { routeCardInHost } from '../__shared__/routeCardInHost';
import { countRenderedText } from '../__shared__/renderedText';
import { t as translate } from 'i18next';
import { initialiseI18n } from '@/i18n';
import { formatDuration } from '@/shared/format/format';
import {
  RouteCalendarCard,
  SectionCalendarCard,
} from '@/features/routes/screens/DetailCalendarCard';

import { fixtures } from '@/data/demo/fixtures';
import { getRouteCoordinates } from '@/shared/demo/routes/routes';
import { useMapSheetStops } from '@/shared/app/mapSheetStop';
import { mapSheetHostKey, useMapSheetHosts } from '@/shared/app/mapSheetHost';
import { useDebugStore } from '@/features/settings/light';

const DEMO_ROUTE = 'route-valais-ride-2';

const RouteDetailScreen = routeCardInHost(undefined, { opensCards: true });
const SectionDetailScreen = sectionCardInHost(undefined, { opensCards: true });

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
    // The section's polyline and the route's representative are the same line.
    decodeCoords: () =>
      mockLineless
        ? []
        : (
            jest
              .requireActual('@/shared/demo/routes/routes')
              .getRouteCoordinates('route-valais-ride-2') as [number, number][]
          ).map(([latitude, longitude]) => ({ latitude, longitude })),
  })
);
let mockLineless = false;
jest.mock('@/features/wellness/hooks/useHasWellnessSource', () => ({
  useHasWellnessSource: () => true,
  hasWellnessSourceNow: () => true,
  useWellnessSource: () => undefined,
  wellnessSourceNow: () => undefined,
}));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
// Keys by default; the suite that counts stated numbers turns on the real English text.
let mockRealText = false;
jest.mock('react-i18next', () => {
  const actual = jest.requireActual('react-i18next');
  const keys = { t: (key: string) => key };
  return {
    ...actual,
    useTranslation: (...args: unknown[]) => (mockRealText ? actual.useTranslation(...args) : keys),
  };
});

let mockPageId = '';
jest.mock('expo-router', () => ({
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
// The section map waits for the navigation transition; it is not under test.
jest.mock('@/shared/async/useAfterNavigationTransition', () => ({
  useAfterNavigationTransition: () => {},
}));
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (component: unknown) => component,
}));
jest.mock('@/features/settings', () => ({
  useDebugStore: (select: (state: { enabled: boolean }) => unknown) => select({ enabled: false }),
  useGpxExport: () => ({
    exportGpx: jest.fn(),
    exportRouteGpx: jest.fn(),
    exportSectionGpx: jest.fn(),
    exporting: false,
  }),
  InfoButton: () => null,
}));
jest.mock('@/features/routes/components/RouteDetailMap', () => ({ RouteDetailMap: () => null }));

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

/** The engine's forward average over every traversal, which the direction averages line draws. */
const forwardStats = {
  avgTime: attempts.reduce((sum, a) => sum + a.time, 0) / attempts.length,
  avgSpeed: attempts.reduce((sum, a) => sum + a.distance / a.time, 0) / attempts.length,
  lastActivity: attempts[attempts.length - 1].date,
  count: attempts.length,
  outsideBandCount: 0,
};

/** The one read both pages draw, over the demo route's rides. */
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
        hrPaceRatio: (a.avgHr ?? 0) / paceSecsPerKm,
      };
    }),
    trendSlope: -1,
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
    },
  },
  recordProgression: { forward: [], reverse: [] },
  preview: {},
  forwardLine: {
    bestTimeSecs: best.time,
    bestEstimated: false,
    bestIsRecord: true,
    avgTimeSecs: forwardStats.avgTime,
  },
};

/** One ride crossed the section twice, which only a section can hold. */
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
  { id: 'calendar', shown: true, anchor: false },
  { id: 'laps', shown: true, anchor: false },
  { id: 'history', shown: true, anchor: false },
  { id: 'export', shown: true, anchor: false },
];

const mockEngine = {
  subscribe: () => () => {},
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

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => true,
}));

interface SharedElement {
  element: string;
  section: string;
  route: string;
}

/** Every element the route page carries over from the section page. */
const SHARED: SharedElement[] = [
  { element: 'hero stats row', section: 'section-detail-stats', route: 'route-detail-stats' },
  {
    element: 'performance controls',
    section: 'performance-controls',
    route: 'performance-controls',
  },
  { element: 'sport menu', section: 'section-sport', route: 'section-sport' },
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
  { element: 'calendar link', section: 'section-open-calendar', route: 'route-open-calendar' },
  { element: 'export link', section: 'section-open-export', route: 'route-open-export' },
];

interface SectionOnlyElement {
  element: string;
  section: string;
}

/** Elements that describe a section and not a whole route. */
const SECTION_ONLY: SectionOnlyElement[] = [
  { element: 'accept', section: 'section-accept-button' },
  { element: 'lift badge', section: 'section-lift-state' },
  { element: 'disabled banner', section: 'section-disabled-banner' },
  { element: 'merge banner', section: 'section-merge-banner' },
  { element: 'laps link', section: 'section-open-laps' },
  { element: 'history link', section: 'section-open-history' },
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

describe('the section page and the route page over one demo route', () => {
  // The efficiency and wellness cards are experimental, drawn only with the developer switch on.
  beforeEach(() =>
    useDebugStore.setState({
      experimentalFeatures: {
        efficiencyTrends: true,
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
    async (_page, id, Card) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const view = await render(
        <QueryClientProvider client={client}>
          <Card id={id} />
        </QueryClientProvider>
      );
      await act(async () => {});

      for (const testID of [
        'section-calendar',
        'section-efficiency-card',
        'section-correlation-card',
        'data-range-footer',
      ]) {
        expect(view.getByTestId(testID)).toBeTruthy();
      }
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

  vaultIt.each(['section', 'route'] as const)(
    'lists the links under the chart in one group on the %s page',
    async (page) => {
      const view = await openPage(page);
      const labels = ['calendar', ...(page === 'section' ? ['laps', 'history'] : []), 'export'].map(
        (name) => `${page}-open-${name}`
      );
      labels.forEach((id) => expect(view.getByTestId(id)).toBeTruthy());
      expect(view.getAllByTestId('row-divider')).toHaveLength(labels.length - 1);
    }
  );

  vaultIt.each([
    ['section', 'calendar', 'section-calendar'],
    ['section', 'laps', 'section-laps'],
    ['section', 'history', 'section-history'],
    ['route', 'calendar', 'route-calendar'],
  ] as const)("pushes a card from the %s page's %s link", async (page, name, kind) => {
    const view = await openPage(page);

    await fireEvent.press(view.getByTestId(`${page}-open-${name}`));

    const pushed = Object.values(useMapSheetHosts.getState().hosts).flatMap((host) =>
      host.cards.slice(1)
    );
    expect(pushed.map((card) => card.kind)).toEqual([kind]);
    if (name !== 'history') {
      expect(pushed[0]?.params).toMatchObject({
        range: expect.any(String),
        sport: expect.any(String),
      });
    }
  });

  vaultIt.each(['section', 'route'] as const)(
    "opens the export sheet from the %s page's export link",
    async (page) => {
      const view = await openPage(page);

      await fireEvent.press(view.getByTestId(`${page}-open-export`));

      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({ pathname: 'sheets/export' })
      );
    }
  );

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
    expect(countRenderedText(tree, translate(countKey, { count: attempts.length }), skip)).toBe(1);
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

let headerOptions: { headerRight?: () => React.ReactElement | null } = {};
const SectionWithHeader = sectionCardInHost((next) => {
  headerOptions = next;
});

/** The section's card, then its header's overflow menu, drawn as the host draws it. */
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

/** Opens the menu, letting its popup lay itself out first, as a running app does. */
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
      .getAllByTestId(/^(performance-controls|section-open-[a-z]+)$/)
      .map((node) => String(node.props.testID).replace('section-open-', ''));

  const read = mockEngine.getSectionDetailData.getMockImplementation()!;
  afterEach(() => mockEngine.getSectionDetailData.mockImplementation(read));

  function readBlocks(blocks: typeof DEFAULT_BLOCKS) {
    mockEngine.getSectionDetailData.mockImplementation(() => ({ ...read(), blocks }));
  }

  it('draws the rows after the chart in the layout order the read returns', async () => {
    readBlocks(DEFAULT_BLOCKS);
    await openPage('section');

    expect(drawn()).toEqual(['performance-controls', 'calendar', 'laps', 'history', 'export']);
  });

  it('draws a row ranked before the chart above it, and none the layout hides', async () => {
    readBlocks([
      { id: 'history', shown: true, anchor: false },
      { id: 'performance', shown: true, anchor: true },
      { id: 'export', shown: false, anchor: false },
      { id: 'calendar', shown: true, anchor: false },
      { id: 'laps', shown: true, anchor: false },
    ]);
    await openPage('section');

    expect(drawn()).toEqual(['history', 'performance-controls', 'calendar', 'laps']);
  });

  it('names the hidden blocks under the rows and opens the editor from there', async () => {
    readBlocks([...DEFAULT_BLOCKS.slice(0, 4), { id: 'export', shown: false, anchor: false }]);
    await openPage('section');

    expect(screen.getByTestId('section-layout-hidden')).toBeTruthy();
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
      const page = await openPage('section');
      const controls = page.getByTestId('performance-controls');

      expect(within(controls).queryByTestId('section-sport')).not.toBeNull();
      expect(within(controls).queryByTestId('section-time-range')).not.toBeNull();
      expect(within(controls).queryByTestId('chart-view')).not.toBeNull();
      expect(page.queryByText('sections.performanceOverTime')).toBeNull();
    }
  );

  vaultIt("draws the direction's figures under the plot", async () => {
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

describe("a route sheet's rows above the chart", () => {
  vaultIt('puts the sport, view and range menus in one row above the chart', async () => {
    const page = await openPage('route');
    const controls = page.getByTestId('performance-controls');

    expect(within(controls).queryByTestId('section-sport')).not.toBeNull();
    expect(within(controls).queryByTestId('section-time-range')).not.toBeNull();
  });
});
