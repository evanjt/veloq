/**
 * Scenario: a Ride route run both ways, so the chart offers a Forward and a
 * Reverse chip and the Summary marks each best with its direction's arrow.
 *
 * Expected behaviour: Forward is one colour across the page, the direction
 * pair's forward for the scheme on screen, never the sport's colour.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { act, render, within } from '@testing-library/react-native';
import { routeCardInHost } from '../__shared__/routeCardInHost';

import { useThemePreferenceStore } from '@/shared/app';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { directionPair } from '@/theme';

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
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
  Stack: Object.assign(() => null, { Screen: () => null }),
  useLocalSearchParams: () => ({ id: 'grp-ridge' }),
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
jest.mock('@/features/routes/components/RouteDetailMap', () => ({
  RouteDetailMap: () => null,
}));

const DAY = 86_400;
const FIRST = 1_780_000_000;
const LENGTH_M = 3_000;

const point = (id: string, day: number, time: number, direction: 'same' | 'reverse') => ({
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

const mockEngine = {
  subscribe: () => () => {},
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
    excludedActivityIds: [],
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
        point('r1', 0, 600, 'same'),
        point('r2', 1, 620, 'same'),
        point('r3', 2, 640, 'reverse'),
        point('r4', 3, 660, 'reverse'),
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

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => true,
}));

type Screen = Awaited<ReturnType<typeof render>>;

function chipMark(screen: Screen): unknown {
  return StyleSheet.flatten(screen.getByTestId('section-chart-direction-forward-mark').props.style)
    .backgroundColor;
}

function directionLineArrowColour(screen: Screen): unknown {
  const [arrow] = within(
    screen.getByTestId('section-direction-line-forward-cue')
  ).UNSAFE_getAllByType(MaterialCommunityIcons);
  return arrow.props.color;
}

afterEach(() => {
  act(() => useThemePreferenceStore.setState({ preference: 'system' }));
});

describe('route page forward colour', () => {
  it.each([
    ['light', directionPair.light.forward],
    ['dark', directionPair.dark.forward],
  ] as const)(
    'paints Forward in the %s direction colour on the chart and the hero averages',
    async (scheme, forward) => {
      act(() => useThemePreferenceStore.setState({ preference: scheme }));
      const screen = await render(<RouteDetailScreen />);

      expect(chipMark(screen)).toBe(forward);
      expect(directionLineArrowColour(screen)).toBe(forward);
      expect(forward).not.toBe(sportMarkColour('Ride', scheme === 'dark'));
    }
  );
});
