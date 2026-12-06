/**
 * Scenario: the Route tab for an activity whose route best is 125.6 s, with five
 * activities in the group and four timed comparable attempts in its direction.
 *
 * Expected behaviour: the chart points are the engine's route chart as read
 * (unrounded time), the header and standing line count the same attempts, the
 * best reads as one figure, and the trophy follows the engine's record flag.
 */

import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { render } from '@testing-library/react-native';

import { RoutePerformanceSection } from '@/features/routes/components/performance/RoutePerformanceSection';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key}|${JSON.stringify(vars)}` : key,
  }),
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/NetworkContext', () => ({ useIsOnline: () => true }));
jest.mock('@/features/settings', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'dark',
  }),
}));
jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'dark',
  }),
}));

let mockPanelProps: { chartData: { sectionTime: number; isBest: boolean }[] } | null = null;
jest.mock('@/features/routes/components/section', () => ({
  PerformanceChartPanel: (props: never) => {
    mockPanelProps = props;
    return null;
  },
}));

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
jest.mock('@/features/routes/hooks/useSectionDetailData', () => ({
  useRouteDetailPerformance: () => ({ data: mockPerformance, error: undefined }),
}));
jest.mock('@/features/routes/hooks/useRoutePerformances', () => ({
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
}));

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
