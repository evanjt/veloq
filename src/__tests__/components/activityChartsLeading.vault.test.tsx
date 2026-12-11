/**
 * Scenario: the activity's description is handed to the charts page as its leading block. Pinned
 * above the tabs, an expanded description took the sheet's height, so the charts and the description's
 * own Show less sat off the sheet with nothing to scroll.
 *
 * Expected behaviour: the leading block is the first thing in the charts page's scroll body, so it
 * scrolls with the charts and the page's own content follows it.
 */

import React from 'react';
import { render, within } from '@testing-library/react-native';
import { Text } from 'react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () => {
  const { View, Pressable, Text: NativeText } = require('react-native');
  return {
    Card: jest.requireActual('@/shared/ui/Card').Card,
    Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
      <Pressable onPress={onPress}>
        <NativeText>{label}</NativeText>
      </Pressable>
    ),
    BodyNotDownloaded: jest.requireActual('@/shared/ui/BodyNotDownloaded').BodyNotDownloaded,
    CardHeader: jest.requireActual('@/shared/ui/CardHeader').CardHeader,
    IconButton: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    PressTarget: Pressable,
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
jest.mock('@/features/activity/components/HRZonesChart', () => ({ HRZonesChart: () => null }));
jest.mock('@/features/activity/components/PowerZonesChart', () => ({
  PowerZonesChart: () => null,
}));
jest.mock('@/features/activity/components/IntervalsTable', () => ({ IntervalsTable: () => null }));
jest.mock('@/features/activity/components/stats', () => ({ InsightfulStats: () => null }));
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
});

function renderSection(leading: React.ReactNode) {
  return render(
    <ActivityChartsSection
      activity={activity}
      activityId="act-1"
      streams={undefined}
      activityWellness={null}
      intervalsData={undefined}
      isDark={false}
      isMetric
      debugEnabled={false}
      chartInteracting={false}
      engineSectionCount={0}
      customSectionCount={0}
      transitionSettled={false}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
      leading={leading}
    />
  );
}

it('draws the leading block inside the charts scroll body, so it scrolls with the charts', async () => {
  const { getByTestId } = await renderSection(<Text testID="leading-block">Harbour loop</Text>);

  expect(
    within(getByTestId('activity-charts-scrollview')).getByTestId('leading-block')
  ).toBeTruthy();
});
