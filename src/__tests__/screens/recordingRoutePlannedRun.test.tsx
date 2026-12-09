/**
 * Scenario: the athlete taps today's planned run, which opens the recording
 * route paired to it.
 *
 * Expected behaviour: the screen shows the current step and its target over
 * the ordered list, keeps the recording controls, freezes the countdown while
 * paused, keeps recording after the last step, and Stop reaches the paired
 * review. A plan with nothing to follow leaves an ordinary recording.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import RecordingScreen from '@/app/recording/[type]';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { navigateTo, replaceTo } from '@/shared/app/navigation';
import { useAuthStore } from '@/shared/app/AuthStore';
import {
  FfiAbsoluteUnits,
  FfiPlanLineKind,
  FfiTargetMetric,
  type FfiPlanLine,
  type FfiPlannedEvent,
} from 'veloqrs';
import { plannedEvent } from '../__shared__/plannedEvent';

let mockParams: Record<string, string | undefined> = {};
let mockEvents: FfiPlannedEvent[] = [];
const mockScreenColorsRender = jest.fn();

jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query');
  const queryClient = new actual.QueryClient();
  return { ...actual, useQueryClient: () => queryClient };
});
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: null }) }));
jest.mock('@/features/recording/hooks/useRecordingScreenColors', () => {
  const actual = jest.requireActual('@/features/recording/hooks/useRecordingScreenColors');
  return {
    ...actual,
    useRecordingScreenColors: () => {
      mockScreenColorsRender();
      return actual.useRecordingScreenColors();
    },
  };
});

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));
jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ getPlannedEvents: () => mockEvents, subscribe: () => () => {} }),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));
// A render error surfaces as itself rather than as the boundary's fallback.
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: <P extends object>(Screen: React.ComponentType<P>) => Screen,
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  documentDirectory: '/mock/docs/',
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  moveAsync: jest.fn(async () => undefined),
  writeAsStringAsync: jest.fn(async () => undefined),
  readAsStringAsync: jest.fn(async () => ''),
  deleteAsync: jest.fn(async () => undefined),
}));
jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides({
    useAlwaysLocationPrompt: () => undefined,
    useCanRecord: () => ({ canRecord: true, reason: 'ok' }),
    usePermissionUpgrade: () => ({
      upgradePermissions: jest.fn(),
      isUpgrading: false,
      error: null,
    }),
  })
);
jest.mock('@/features/recording/components/RecordingMap', () => ({
  RecordingMap: () => {
    const { View } = require('react-native');
    return <View testID="recording-map" />;
  },
}));
jest.mock('@/features/recording/hooks/useLocationPermission', () => ({
  useLocationPermission: () => ({ hasPermission: true, requestPermission: jest.fn() }),
}));
jest.mock('@/features/recording/components/UnlockTrack', () => ({
  UnlockTrack: ({ onUnlock }: { onUnlock: () => void }) => {
    const { Pressable } = require('react-native');
    return <Pressable testID="unlock" onPress={onUnlock} />;
  },
}));
jest.mock('@/features/recording/components/DataFieldGrid', () => ({
  DataFieldGrid: () => null,
}));

const TODAY = new Date();
const event = (lines: FfiPlanLine[]) =>
  plannedEvent({
    id: 7,
    name: 'Kilometre repeats',
    sport: 'Run',
    day: TODAY.toISOString().slice(0, 10),
    lines,
  });

const plannedRun: FfiPlanLine[] = [
  {
    kind: FfiPlanLineKind.Work,
    text: 'Warm up',
    durationSeconds: 120,
    targets: [
      {
        metric: FfiTargetMetric.HeartRate,
        low: 70,
        high: 80,
        units: '%lthr',
        absolute: { low: 119, high: 136, units: FfiAbsoluteUnits.Bpm },
      },
    ],
  },
  {
    kind: FfiPlanLineKind.Work,
    text: 'Kilometre',
    durationSeconds: 300,
    distanceMetres: 1000,
    targets: [{ metric: FfiTargetMetric.Pace, low: 95, high: 95, units: '%pace' }],
  },
];

beforeEach(() => {
  jest.useFakeTimers();
  mockScreenColorsRender.mockClear();
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
  (navigateTo as jest.Mock).mockClear();
  (replaceTo as jest.Mock).mockClear();
});

vaultIt(
  'advances the timer without rendering the recording screen on each clock tick',
  async () => {
    mockEvents = [];
    mockParams = { type: 'Ride' };
    await render(<RecordingScreen />);

    expect(useRecordingStore.getState().status).toBe('recording');
    expect(screen.getByTestId('recording-timer')).toHaveTextContent('0:00');
    // The mount's own async reads land once; the count starts after them, so
    // what it measures is the clock.
    await act(async () => {});
    const rootRenders = mockScreenColorsRender.mock.calls.length;

    await act(() => jest.advanceTimersByTime(5000));

    expect(screen.getByTestId('recording-timer')).toHaveTextContent('0:05');
    expect(mockScreenColorsRender.mock.calls.length).toBe(rootRenders);
  }
);

afterEach(() => {
  useRecordingStore.getState().reset();
  jest.useRealTimers();
});

it('follows the planned run beside the map and controls, and Stop reaches the paired review', async () => {
  mockEvents = [event(plannedRun)];
  mockParams = { type: 'Run', pairedEventId: '7' };
  await render(<RecordingScreen />);

  expect(useRecordingStore.getState().status).toBe('recording');
  expect(screen.getByTestId('workout-current-step')).toHaveTextContent('Warm up');
  expect(screen.getByTestId('workout-current-target')).toHaveTextContent(
    '70–80% LTHR (119–136 bpm)'
  );
  expect(screen.getByTestId('workout-step-list')).toHaveTextContent(/Warm up.*Kilometre/);
  expect(screen.getByTestId('recording-map')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('unlock'));
  expect(screen.getByTestId('control-stop')).toBeTruthy();

  // A calendar refresh that changes the event does not move the plan in hand.
  mockEvents = [
    event([
      { kind: FfiPlanLineKind.Work, text: 'Something else', durationSeconds: 60, targets: [] },
    ]),
  ];

  await act(() => jest.advanceTimersByTime(30_000));
  expect(screen.getByTestId('workout-countdown')).toHaveTextContent('1:30');

  await fireEvent.press(screen.getByTestId('control-pause'));
  await act(() => jest.advanceTimersByTime(60_000));
  expect(screen.getByTestId('workout-countdown')).toHaveTextContent('1:30');
  await fireEvent.press(screen.getByTestId('control-resume'));

  await fireEvent.press(screen.getByTestId('workout-next'));
  expect(screen.getByTestId('workout-current-step')).toHaveTextContent('Kilometre');
  expect(screen.getByTestId('workout-current-target')).toHaveTextContent('95% pace');

  await fireEvent.press(screen.getByTestId('workout-next'));
  expect(screen.getByTestId('workout-complete')).toBeTruthy();
  expect(useRecordingStore.getState().status).toBe('recording');

  await act(async () => {
    await fireEvent.press(screen.getByTestId('control-stop'));
  });
  expect(useRecordingStore.getState().status).toBe('stopped');
  expect(useRecordingStore.getState().pairedEventId).toBe(7);
  expect(navigateTo).toHaveBeenCalledWith('/recording/review');
});

it('records an ordinary run when the planned event has nothing to follow', async () => {
  for (const events of [[event([])], []]) {
    mockEvents = events;
    mockParams = { type: 'Run', pairedEventId: '7' };
    const view = await render(<RecordingScreen />);
    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingStore.getState().pairedEventId).toBe(7);
    expect(screen.queryByTestId('workout-guide')).toBeNull();
    await fireEvent.press(screen.getByTestId('unlock'));
    expect(screen.getByTestId('control-stop')).toBeTruthy();
    await view.unmount();
    useRecordingStore.getState().reset();
  }
});

it('sends a link naming an unknown sport to the picker and starts nothing', async () => {
  for (const type of ['Bogus', 'constructor', 'toString']) {
    mockEvents = [];
    mockParams = { type };
    const view = await render(<RecordingScreen />);
    expect(replaceTo).toHaveBeenCalledWith('/record');
    expect(useRecordingStore.getState().status).toBe('idle');
    expect(screen.queryByTestId('recording-map')).toBeNull();
    await view.unmount();
    (replaceTo as jest.Mock).mockClear();
  }
});

it('records an unpaired run when the planned event id is not a positive whole number', async () => {
  for (const pairedEventId of ['abc', '0', '-7', '7.5']) {
    mockEvents = [event(plannedRun)];
    mockParams = { type: 'Run', pairedEventId };
    const view = await render(<RecordingScreen />);
    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingStore.getState().pairedEventId).toBeNull();
    expect(screen.queryByTestId('workout-guide')).toBeNull();
    await view.unmount();
    useRecordingStore.getState().reset();
  }
});
