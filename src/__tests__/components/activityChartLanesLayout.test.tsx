/**
 * Scenario: the athlete picks chart lanes on an activity and opens another or the same one later.
 * The lanes lived in component state and went back to the sport default on every visit.
 *
 * Expected behaviour: the chart draws the lanes the engine's layout holds, a toggle stores the
 * lane choice in that layout beside the cards' own flags, and a hidden card is named in a footer.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import type { ActivityStreams } from '@/types';
import type { FfiLayoutBlock } from 'veloqrs';
import { settings } from 'veloqrs';
import { activityRecord } from '../__shared__/activityRecord';

jest.mock('react-native-gesture-handler', () => ({
  ...jest.requireActual('react-native-gesture-handler'),
  GestureHandlerRootView: require('react-native').View,
}));

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/app/layoutSheet', () => ({ openLayoutSheet: jest.fn() }));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui', () => {
  const { View, Text, Pressable } = require('react-native');
  return {
    Card: jest.requireActual('@/shared/ui/Card').Card,
    Button: ({
      label,
      testID,
      onPress,
    }: {
      label: string;
      testID?: string;
      onPress?: () => void;
    }) => (
      <Text testID={testID} onPress={onPress}>
        {label}
      </Text>
    ),
    IconButton: ({
      children,
      onPress,
      accessibilityLabel,
    }: {
      children: React.ReactNode;
      onPress: () => void;
      accessibilityLabel: string;
    }) => (
      <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel}>
        {children}
      </Pressable>
    ),
    pressable: (style: unknown) => style,
    pressRipple: undefined,
    ComponentErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    DeviceAttribution: () => <View />,
  };
});

jest.mock('@/features/activity/components/ChartTypeSelector', () => {
  const { Pressable } = require('react-native');
  return {
    ChartTypeSelector: ({ onToggle }: { onToggle: (id: string) => void }) => (
      <>
        {['power', 'heartrate', 'cadence'].map((id) => (
          <Pressable key={id} testID={`toggle-${id}`} onPress={() => onToggle(id)} />
        ))}
      </>
    ),
  };
});
jest.mock('@/features/activity/components/ActivityStreams', () => {
  const { View } = require('react-native');
  return {
    ActivityStreams: ({ selectedCharts }: { selectedCharts: string[] }) => (
      <View testID="activity-streams" accessibilityHint={selectedCharts.join(',')} />
    ),
  };
});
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

const activity = activityRecord({
  id: 'act-1',
  sportType: 'Ride',
  name: 'Harbour loop',
  startDateLocal: '2026-09-12T07:00:00',
  movingTime: 3600,
});

const streams = {
  time: [0, 1, 2],
  distance: [0, 8, 16],
  watts: [200, 210, 220],
  heartrate: [140, 150, 160],
  cadence: [80, 85, 90],
} as unknown as ActivityStreams;

const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({ id, shown, anchor });
const LAYOUT = [
  block('chart', true, true),
  block('zones'),
  block('stats', false),
  block('lane_power', false),
  block('lane_heartrate', false),
  block('lane_cadence', false),
];

function section(blocks: readonly FfiLayoutBlock[], settled = false) {
  return (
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
      transitionSettled={settled}
      blocks={blocks}
      onPointSelect={() => {}}
      onInteractionChange={() => {}}
    />
  );
}

const lanes = () => screen.getByTestId('activity-streams').props.accessibilityHint;

describe('activity chart lanes in the layout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('draws the lanes the layout holds, in its order', () => {
    render(
      section([
        block('chart', true, true),
        block('lane_cadence', true),
        block('lane_power', false),
        block('lane_heartrate', true),
      ])
    );

    expect(lanes()).toBe('cadence,heartrate');
  });

  it('draws the sport default lane when the layout holds none', () => {
    render(section(LAYOUT));

    expect(lanes()).toBe('power');
  });

  it('stores a toggled lane in the layout and draws it again after a remount', () => {
    const first = render(section(LAYOUT));

    fireEvent.press(screen.getByTestId('toggle-cadence'));

    expect(lanes()).toBe('power,cadence');
    const [name, stored] = (settings.setScreenLayout as jest.Mock).mock.calls[0];
    expect(name).toBe('activity');
    const shown = (id: string) => stored.find((c: { id: string }) => c.id === id).shown;
    expect(shown('lane_cadence')).toBe(true);
    expect(shown('lane_power')).toBe(true);
    expect(shown('lane_heartrate')).toBe(false);
    expect(shown('zones')).toBe(true);
    expect(shown('stats')).toBe(false);

    first.unmount();
    render(section(stored.map((c: { id: string; shown: boolean }) => block(c.id, c.shown))));
    expect(lanes()).toBe('power,cadence');
  });

  it('keeps the last lane drawn and stores nothing for the refused toggle', () => {
    render(section([block('chart', true, true), block('lane_heartrate', true)]));

    fireEvent.press(screen.getByTestId('toggle-heartrate'));

    expect(lanes()).toBe('heartrate');
    expect(settings.setScreenLayout).not.toHaveBeenCalled();
  });

  it('keeps the lane on screen when the engine refuses the layout', () => {
    (settings.setScreenLayout as jest.Mock).mockImplementationOnce(() => {
      throw new Error('refused');
    });
    render(section(LAYOUT));

    fireEvent.press(screen.getByTestId('toggle-cadence'));

    expect(lanes()).toBe('power,cadence');
  });

  it('names the hidden cards in a footer that opens the editor', async () => {
    const { openLayoutSheet } = require('@/shared/app/layoutSheet');
    openLayoutSheet.mockResolvedValue(false);
    render(section(LAYOUT, true));

    await act(async () => {
      fireEvent.press(await screen.findByTestId('activity-layout-hidden'));
    });

    expect(openLayoutSheet).toHaveBeenCalledWith(
      expect.objectContaining({ screen: 'activity', blocks: LAYOUT })
    );
  });
});
