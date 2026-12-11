/**
 * Scenario: the athlete starts a Weight Training recording with no experimental feature
 * switched on.
 *
 * Expected behaviour: the strength recorder opens, not the manual duration form. Every other
 * manual sport, such as Yoga, still opens the manual entry form.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import RecordingScreen from '@/app/recording/[type]';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('@tanstack/react-query', () => {
  const actual = jest.requireActual('@tanstack/react-query');
  const queryClient = new actual.QueryClient();
  return { ...actual, useQueryClient: () => queryClient };
});
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: null }) }));
let mockSport = 'WeightTraining';
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ type: mockSport }),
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
  getEngine: () => ({ getPlannedEvents: () => [], subscribe: () => () => {} }),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: <P extends object>(Screen: React.ComponentType<P>) => Screen,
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
    StrengthRecorder: () => {
      const { View } = require('react-native');
      return <View testID="strength-recorder" />;
    },
    ManualEntry: () => {
      const { View } = require('react-native');
      return <View testID="manual-entry" />;
    },
  })
);

beforeEach(() => {
  mockSport = 'WeightTraining';
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
  useDebugStore.setState({ experimentalFeatures: {} });
});

afterEach(() => useRecordingStore.getState().reset());

it('opens the strength recorder for Weight Training with every experimental switch off', async () => {
  await render(<RecordingScreen />);

  expect(screen.getByTestId('strength-recorder')).toBeTruthy();
  expect(screen.queryByTestId('manual-entry')).toBeNull();
});

it('opens the manual entry form for Yoga, the sport the entry flows use', async () => {
  mockSport = 'Yoga';
  await render(<RecordingScreen />);

  expect(screen.getByTestId('manual-entry')).toBeTruthy();
  expect(screen.queryByTestId('strength-recorder')).toBeNull();
});
