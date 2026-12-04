/**
 * Scenario: the heart rate stat card and the zones chart on one activity each
 * divided by a max HR, and the card once used a literal 200 while the chart
 * resolved its own. The detail screen read resolves it now.
 *
 * Expected behaviour: the stat card on the charts tab and the zones card each hand the one value
 * the detail read gave them to their chart, so the two cannot read different divisors.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import { ActivityZonesContent } from '@/features/activity/components/ActivityZonesCard';
import type { ActivityStreams } from '@/types';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () => {
  const { View, Text } = require('react-native');
  return {
    Card: jest.requireActual('@/shared/ui/Card').Card,
    Button: ({ label }: { label: string }) => <Text>{label}</Text>,
    IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    pressable: (style: unknown) => style,
    ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    DeviceAttribution: () => null,
    ScreenSafeAreaView: View,
  };
});

jest.mock('@/features/activity/components/ChartTypeSelector', () => ({
  ChartTypeSelector: () => null,
}));
jest.mock('@/features/activity/components/ActivityStreams', () => {
  const { View } = require('react-native');
  return { ActivityStreams: () => <View testID="activity-streams" /> };
});
const mockHRZonesChart = jest.fn((_props: { maxHR?: number; movingTime: number }) => null);
jest.mock('@/features/activity/components/HRZonesChart', () => ({
  HRZonesChart: (props: { maxHR?: number; movingTime: number }) => mockHRZonesChart(props),
}));
jest.mock('@/features/activity/components/PowerZonesChart', () => {
  const { View } = require('react-native');
  return { PowerZonesChart: () => <View testID="power-zones-chart" /> };
});
jest.mock('@/features/activity/components/IntervalsTable', () => {
  const { View } = require('react-native');
  return { IntervalsTable: () => <View testID="intervals-table" /> };
});
const mockInsightfulStats = jest.fn((_props: { maxHR?: number }) => null);
jest.mock('@/features/activity/components/stats', () => ({
  InsightfulStats: (props: { maxHR?: number }) => mockInsightfulStats(props),
}));
jest.mock('@/features/routes', () => ({
  DebugInfoPanel: () => null,
  DebugWarningBanner: () => null,
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

const activity = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Morning ride',
  startDateLocal: '2026-09-12T07:00:00',
  avgHr: 150,
  movingTime: 4090,
});

const streams = { time: [0, 1, 2], heartrate: [140, 150, 160] } as unknown as ActivityStreams;
const hrZones = [{ zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 }];

afterEach(() => jest.restoreAllMocks());

it('gives the stat card the max HR the screen read resolved', async () => {
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 1;
  });
  await render(
    <ActivityChartsSection
      activity={activity}
      activityId="act-1"
      streams={streams}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={hrZones}
      maxHR={185}
      transitionSettled
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );

  expect(mockInsightfulStats).toHaveBeenCalled();
  expect(mockInsightfulStats.mock.calls.every(([props]) => props.maxHR === 185)).toBe(true);
});

it('gives the zones chart the max HR the screen read resolved', async () => {
  await render(
    <ActivityZonesContent activity={activity} activityId="act-1" hrZones={hrZones} maxHR={185} />
  );

  expect(mockHRZonesChart).toHaveBeenCalled();
  expect(mockHRZonesChart.mock.calls.every(([props]) => props.maxHR === 185)).toBe(true);
});
