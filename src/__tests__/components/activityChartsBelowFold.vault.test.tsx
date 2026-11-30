/**
 * Scenario: an activity opens on the Charts tab. Its first commit once carried
 * the whole tab, the stat cards and the device line far below the fold
 * included, into the frame of the opening tap.
 *
 * Expected behaviour: the chart at the top mounts with the screen. What sits
 * below it waits for the opening transition to settle, and then for a frame
 * after the tab's own first commit, so the two never share a frame.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import { Button } from '@/shared/ui';
import { paint } from '@/shared/ui/Button';
import { ChromeIcon } from '@/shared/ui/ChromeIcon';
import type { ActivityStreams } from '@/types';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () => {
  const { View } = require('react-native');
  return {
    Card: jest.requireActual('@/shared/ui/Card').Card,
    Button: jest.requireActual('@/shared/ui/Button').Button,
    IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    pressable: (style: unknown) => style,
    ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    DeviceAttribution: () => <View testID="device-attribution" />,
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
jest.mock('@/features/activity/components/HRZonesChart', () => {
  const { View } = require('react-native');
  return { HRZonesChart: () => <View testID="hr-zones-chart" /> };
});
jest.mock('@/features/activity/components/PowerZonesChart', () => ({
  PowerZonesChart: () => null,
}));
jest.mock('@/features/activity/components/IntervalsTable', () => ({
  IntervalsTable: () => null,
}));
jest.mock('@/features/activity/components/stats', () => {
  const { View } = require('react-native');
  return { InsightfulStats: () => <View testID="insightful-stats" /> };
});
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
  movingTime: 3600,
  deviceName: 'Head unit',
});

const streams = { time: [0, 1, 2], heartrate: [140, 150, 160] } as unknown as ActivityStreams;
const hrZones = [{ zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 }];

const frames: FrameRequestCallback[] = [];

async function flushFrame() {
  const pending = frames.splice(0);
  await act(() => pending.forEach((callback) => callback(0)));
}

function section(transitionSettled: boolean) {
  return (
    <ActivityChartsSection
      activity={activity}
      activityId="act-1"
      streams={streams}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      coordinates={[{ latitude: 1, longitude: 2 }]}
      isDark={false}
      isMetric
      debugEnabled={false}
      gpxExporting={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={hrZones}
      transitionSettled={transitionSettled}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
      onExportGpx={() => {}}
      onExportFit={() => {}}
      heatmapHidden={false}
      onToggleHeatmapHidden={() => {}}
    />
  );
}

function expectBelowFold(present: boolean) {
  for (const id of ['insightful-stats', 'activity-export-gpx', 'device-attribution']) {
    if (present) expect(screen.getByTestId(id)).toBeTruthy();
    else expect(screen.queryByTestId(id)).toBeNull();
  }
}

beforeEach(() => {
  frames.length = 0;
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

it('mounts the top chart with the screen and holds the rest while the transition runs', async () => {
  await render(section(false));

  expect(screen.getByTestId('activity-streams')).toBeTruthy();
  expect(screen.getByTestId('hr-zones-chart')).toBeTruthy();
  expectBelowFold(false);

  await flushFrame();
  await flushFrame();
  expectBelowFold(false);
});

it('mounts the rest a frame after the transition settles', async () => {
  const view = await render(section(false));

  await view.rerender(section(true));
  expectBelowFold(false);

  await flushFrame();
  expectBelowFold(true);
  expect(screen.getByTestId('activity-streams')).toBeTruthy();
});

it('keeps the rest out of the first commit when the transition settled before the tab mounted', async () => {
  await render(section(true));

  expect(screen.getByTestId('activity-streams')).toBeTruthy();
  expectBelowFold(false);

  await flushFrame();
  expectBelowFold(true);
});

it('keeps the rest mounted once shown', async () => {
  const view = await render(section(true));
  await flushFrame();

  await view.rerender(section(false));
  expectBelowFold(true);
});

it('draws the GPX export as a share, since it opens the share sheet', async () => {
  await render(section(true));
  await flushFrame();

  const glyphs = screen
    .getByTestId('activity-export-gpx')
    .findAll((n) => n.type === ChromeIcon)
    .map((n) => n.props.name);
  expect(glyphs).toEqual(['share']);
});

it('draws the GPX export as a secondary action with no shadow, under the one primary on the screen', async () => {
  await render(section(true));
  await flushFrame();

  const exportButton = screen
    .UNSAFE_getAllByType(Button)
    .find((n) => n.props.testID === 'activity-export-gpx')!;
  expect(exportButton.props.variant).toBe('secondary');
  const flat = StyleSheet.flatten(exportButton.props.style) ?? {};
  expect(flat).not.toHaveProperty('elevation');
  expect(flat).not.toHaveProperty('shadowOpacity');
  const icon = screen.getByTestId('activity-export-gpx').findByType(ChromeIcon);
  expect(icon.props.color).toBe(paint('secondary', false).color);
});
