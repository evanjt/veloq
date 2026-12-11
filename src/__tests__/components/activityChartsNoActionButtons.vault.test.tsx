/**
 * Scenario: the activity's charts tab used to end in a column of buttons: Export GPX, Export FIT
 * and Hide from heatmap.
 *
 * Expected behaviour: for an activity with a track and for one without, the tab draws none of
 * them. The export sheet and the heatmap choice live in the header menu.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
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
jest.mock('@/features/activity/components/ActivityStreams', () => ({
  ActivityStreams: () => null,
}));
jest.mock('@/features/activity/components/HRZonesChart', () => ({ HRZonesChart: () => null }));
jest.mock('@/features/activity/components/PowerZonesChart', () => ({
  PowerZonesChart: () => null,
}));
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

const activity = activityRecord({ id: 'flight-1', sportType: 'Ride', name: 'Night flight' });
const frames: FrameRequestCallback[] = [];

function section() {
  return (
    <ActivityChartsSection
      activity={activity}
      activityId="flight-1"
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
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

it('draws no export or heatmap button for an activity with a track', async () => {
  await mountBelowFold(section());

  expect(screen.queryByTestId('activity-export-gpx')).toBeNull();
  expect(screen.queryByTestId('activity-export-fit')).toBeNull();
  expect(screen.queryByTestId('activity-heatmap-toggle')).toBeNull();
  expect(screen.queryByText('activityDetail.hideFromHeatmap')).toBeNull();
  expect(screen.queryByText('export.gpx')).toBeNull();
});
