/**
 * Scenario: an activity opened offline whose streams were never fetched. Its
 * intervals and both zone cards' bands are in SQLite and none needs a stream,
 * but they sat inside a block gated on `availableCharts.length > 0`, and the
 * HR card was gated on the heart rate stream.
 *
 * Expected behaviour: each block is gated on the data it actually reads, so a
 * streamless activity still shows its interval table and both zone cards.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import type { ActivityInterval, ActivityStreams } from '@/types';
import { FfiIntervalKind, type ActivityRecord, type HrZoneBand, type PowerZoneBand } from 'veloqrs';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () => {
  const { View, Pressable, Text } = require('react-native');
  return {
    Card: jest.requireActual('@/shared/ui/Card').Card,
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <Pressable onPress={onPress}>
        <Text>{label}</Text>
      </Pressable>
    ),
    BodyNotDownloaded: jest.requireActual('@/shared/ui/BodyNotDownloaded').BodyNotDownloaded,
    CardHeader: jest.requireActual('@/shared/ui/CardHeader').CardHeader,
    IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    PressTarget: require('react-native').Pressable,
    ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    DeviceAttribution: () => null,
    DisclosureChevron: () => null,
    RowDivider: () => <View testID="row-divider" />,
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
jest.mock('@/features/activity/components/PowerZonesChart', () => {
  const { View } = require('react-native');
  return { PowerZonesChart: () => <View testID="power-zones-chart" /> };
});
jest.mock('@/features/activity/components/IntervalsTable', () => {
  const { View } = require('react-native');
  return { IntervalsTable: () => <View testID="intervals-table" /> };
});
jest.mock('@/features/activity/components/stats', () => ({
  InsightfulStats: () => null,
}));
jest.mock('@/features/routes', () => ({
  DebugInfoPanel: () => null,
  DebugWarningBanner: () => null,
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

const intervals: ActivityInterval[] = [
  {
    id: 1,
    kind: FfiIntervalKind.Work,
    zone: 3,
    movingTime: 300,
    startTime: 0,
    endTime: 300,
    startIndex: 0,
    endIndex: 100,
  },
];

function activityWith(extra: Partial<ActivityRecord> = {}): ActivityRecord {
  return activityRecord({
    id: 'act-1',
    sportType: 'Ride',
    name: 'Morning ride',
    startDateLocal: '2026-09-12T07:00:00',
    ...extra,
  });
}

const powerZones: PowerZoneBand[] = [
  { zone: 1, minWatts: 0, maxWatts: 85, seconds: 10, percent: 1 / 3, share: 33 },
  { zone: 2, minWatts: 85, seconds: 20, percent: 2 / 3, share: 67 },
];

const hrZones: HrZoneBand[] = [
  { zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 2 / 3, share: 67 },
  { zone: 2, minBpm: 140, maxBpm: 160, seconds: 30, percent: 1 / 3, share: 33 },
];

function renderSection(props: {
  streams?: ActivityStreams | undefined;
  streamsDownloaded?: boolean | undefined;
  streamsStatus?: 'waiting' | 'timedOut' | undefined;
  onRetryStreams?: (() => void) | undefined;
  activity?: ActivityRecord | undefined;
  intervalsData?: ActivityInterval[] | undefined;
  hrZones?: HrZoneBand[] | undefined;
  powerZones?: PowerZoneBand[] | undefined;
}) {
  return render(
    <ActivityChartsSection
      activity={props.activity ?? activityWith()}
      activityId="act-1"
      streams={props.streams}
      streamsDownloaded={props.streamsDownloaded}
      streamsStatus={props.streamsStatus}
      onRetryStreams={props.onRetryStreams}
      intervalsData={props.intervalsData}
      activityWellness={null}
      coordinates={[]}
      isDark={false}
      isMetric
      debugEnabled={false}
      gpxExporting={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={props.hrZones}
      powerZones={props.powerZones}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
      onExportGpx={() => {}}
      onExportFit={() => {}}
      heatmapHidden={false}
      onToggleHeatmapHidden={() => {}}
    />
  );
}

it('shows the interval table for an activity with no streams', async () => {
  const { getByTestId, queryByTestId } = await renderSection({
    streams: undefined,
    intervalsData: intervals,
  });

  expect(getByTestId('activity-interval-table')).toBeTruthy();
  expect(queryByTestId('activity-streams')).toBeNull();
});

it('shows the power zone chart for an activity with no streams', async () => {
  const { getByTestId } = await renderSection({ streams: undefined, powerZones });

  expect(getByTestId('power-zones-chart')).toBeTruthy();
});

it('shows the HR zone card for an activity whose bands came from its body, with no streams', async () => {
  const { getByTestId } = await renderSection({ streams: undefined, hrZones });

  expect(getByTestId('activity-zone-chart')).toBeTruthy();
  expect(getByTestId('hr-zones-chart')).toBeTruthy();
});

it('hides the HR zone card when the engine has no bands, though a heart rate stream is there', async () => {
  const { queryByTestId, getByTestId } = await renderSection({
    streams: { heartrate: [120, 130], time: [0, 1] } as unknown as ActivityStreams,
    hrZones: [],
  });

  expect(getByTestId('activity-streams')).toBeTruthy();
  expect(queryByTestId('activity-zone-chart')).toBeNull();
});

it('shows neither when the activity carries neither', async () => {
  const { queryByTestId } = await renderSection({ streams: undefined });

  expect(queryByTestId('activity-interval-table')).toBeNull();
  expect(queryByTestId('power-zones-chart')).toBeNull();
  expect(queryByTestId('activity-zone-chart')).toBeNull();
});

vaultIt('still shows the chart and the HR zones when the streams are there', async () => {
  const { getByTestId } = await renderSection({
    streams: {
      heartrate: [120, 130],
      time: [0, 1],
    } as unknown as ActivityStreams,
    intervalsData: intervals,
    hrZones,
    powerZones,
  });

  expect(getByTestId('activity-streams')).toBeTruthy();
  expect(getByTestId('hr-zones-chart')).toBeTruthy();
  expect(getByTestId('activity-interval-table')).toBeTruthy();
  expect(getByTestId('power-zones-chart')).toBeTruthy();
});

it('keeps independent sections while a stream download waits and offers retry after its deadline', async () => {
  const retry = jest.fn();
  const view = await renderSection({
    streamsDownloaded: false,
    streamsStatus: 'timedOut',
    onRetryStreams: retry,
    intervalsData: intervals,
    powerZones,
  });
  expect(view.getByTestId('streams-not-downloaded')).toBeTruthy();
  expect(view.getByTestId('activity-interval-table')).toBeTruthy();
  expect(view.getByTestId('power-zones-chart')).toBeTruthy();
  await fireEvent.press(view.getByText('common.retry'));
  expect(retry).toHaveBeenCalledTimes(1);
});

vaultIt('does not offer retry while streams are still downloading', async () => {
  const view = await renderSection({
    streamsDownloaded: false,
    streamsStatus: 'waiting',
  });
  expect(view.getByTestId('streams-not-downloaded')).toBeTruthy();
  expect(view.queryByText('common.retry')).toBeNull();
});
