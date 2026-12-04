/**
 * Scenario: an activity holds heart rate zones and power zones. The charts tab drew a card for
 * each, then the device line, provenance and the Garmin swap under the stats.
 *
 * Expected behaviour: the tab draws one Zones row that opens the zones card, and no zone chart.
 * An activity with no zones draws no row and keeps the device line where it was. The zones card
 * holds both charts and ends in the device line.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import { ActivityZonesContent } from '@/features/activity/components/ActivityZonesCard';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

const mockNavigateTo = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (...args: unknown[]) => mockNavigateTo(...args),
}));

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
jest.mock('@/features/activity/components/ActivityStreams', () => ({
  ActivityStreams: () => null,
}));
jest.mock('@/features/activity/components/HRZonesChart', () => {
  const { View } = require('react-native');
  return { HRZonesChart: () => <View testID="hr-zones-chart" /> };
});
jest.mock('@/features/activity/components/PowerZonesChart', () => {
  const { View } = require('react-native');
  return { PowerZonesChart: () => <View testID="power-zones-chart" /> };
});
jest.mock('@/features/activity/components/IntervalsTable', () => ({
  IntervalsTable: () => null,
}));
jest.mock('@/features/activity/components/stats', () => ({ InsightfulStats: () => null }));
jest.mock('@/features/routes', () => ({
  DebugInfoPanel: () => null,
  DebugWarningBanner: () => null,
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

const activity = activityRecord({
  id: 'ride-1',
  sportType: 'Ride',
  name: 'Hill reps',
  deviceName: 'Head unit',
});
const hrZones = [{ zone: 1, minBpm: 0, maxBpm: 140, seconds: 60, percent: 100, share: 100 }];
const powerZones = [{ zone: 1, minWatts: 0, maxWatts: 150, seconds: 60, percent: 100, share: 100 }];
const frames: FrameRequestCallback[] = [];

function section(zones: { hr?: typeof hrZones; power?: typeof powerZones }) {
  return (
    <ActivityChartsSection
      activity={activity}
      activityId="ride-1"
      streams={undefined}
      streamsDownloaded
      intervalsData={undefined}
      activityWellness={null}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      hrZones={zones.hr}
      powerZones={zones.power}
      transitionSettled
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

async function mountBelowFold(element: React.ReactElement) {
  await render(element);
  const pending = frames.splice(0);
  await act(() => pending.forEach((callback) => callback(0)));
}

beforeEach(() => {
  frames.length = 0;
  mockNavigateTo.mockClear();
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('the Zones row on the charts tab', () => {
  it('replaces both zone cards with one row that opens the zones card', async () => {
    await mountBelowFold(section({ hr: hrZones, power: powerZones }));

    expect(screen.queryByTestId('hr-zones-chart')).toBeNull();
    expect(screen.queryByTestId('power-zones-chart')).toBeNull();
    expect(screen.getAllByTestId('activity-zones-row')).toHaveLength(1);

    await fireEvent.press(screen.getByTestId('activity-zones-row'));
    expect(mockNavigateTo).toHaveBeenCalledWith('/activity/zones/ride-1');
  });

  it('draws a row for heart rate zones alone', async () => {
    await mountBelowFold(section({ hr: hrZones }));
    expect(screen.getByTestId('activity-zones-row')).toBeTruthy();
  });

  it('draws no row for an activity with no zones, and keeps its device line', async () => {
    await mountBelowFold(section({}));

    expect(screen.queryByTestId('activity-zones-row')).toBeNull();
    expect(screen.getByTestId('device-attribution')).toBeTruthy();
  });

  it('moves the device line into the zones card when there is a row', async () => {
    await mountBelowFold(section({ hr: hrZones }));
    expect(screen.queryByTestId('device-attribution')).toBeNull();
  });
});

describe('the zones card', () => {
  it('holds both charts and ends in the device line', async () => {
    await render(
      <ActivityZonesContent
        activity={activity}
        activityId="ride-1"
        hrZones={hrZones}
        powerZones={powerZones}
        maxHR={190}
        provenance={undefined}
      />
    );

    expect(screen.getByTestId('hr-zones-chart')).toBeTruthy();
    expect(screen.getByTestId('power-zones-chart')).toBeTruthy();
    expect(screen.getByTestId('device-attribution')).toBeTruthy();
  });

  it('leaves out the chart an activity has no zones for', async () => {
    await render(
      <ActivityZonesContent
        activity={activity}
        activityId="ride-1"
        hrZones={hrZones}
        powerZones={undefined}
        provenance={undefined}
      />
    );

    expect(screen.getByTestId('hr-zones-chart')).toBeTruthy();
    expect(screen.queryByTestId('power-zones-chart')).toBeNull();
  });
});
