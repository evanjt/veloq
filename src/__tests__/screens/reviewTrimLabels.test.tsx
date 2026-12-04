/**
 * Scenario: a stopped 100 point ride, one second a point, paused from 30 s to 50 s, opens on review.
 *
 * Expected behaviour: each trim label reads the moving seconds at its own handle, so moving the start
 * handle to the middle reads 0:30 - 1:19 whatever the trimmed summary's duration is.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ReviewScreen from '@/app/recording/review';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  Stack: { Screen: () => null },
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), replaceTo: jest.fn() }));
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides({
    useUploadPermissionStore: (selector: (state: object) => unknown) =>
      selector({ recordingWithoutScope: false, continueWithoutScope: jest.fn() }),
  })
);
jest.mock('@/features/recording/components/RecordingMap', () => ({ RecordingMap: () => null }));
jest.mock('@/features/recording/hooks/useReviewSave', () => ({
  useReviewSave: () => ({
    isUploading: false,
    isProcessing: false,
    leaving: false,
    saveError: null,
    handleSave: jest.fn(),
    handleDiscard: jest.fn(),
    clearSaveError: jest.fn(),
  }),
}));

const POINTS = 100;

function stopPausedRide() {
  const store = useRecordingStore.getState();
  store.startRecording('Ride', 'gps');
  const start = useRecordingStore.getState().startTime!;
  for (let i = 0; i < POINTS; i++) {
    useRecordingStore.getState().addGpsPoint({
      latitude: 46.5 + i * 0.00005,
      longitude: 6.6,
      altitude: 400,
      accuracy: 5,
      speed: 5,
      heading: 0,
      timestamp: start + i * 1000,
    });
  }
  useRecordingStore.getState().stopRecording();
  useRecordingStore.setState((s) => ({
    athleteId: 'i1',
    stopTime: start + (POINTS - 1) * 1000,
    pausedDuration: 20_000,
    pauseIntervals: [{ start: 30, end: 50 }],
    streams: { ...s.streams, time: Array.from({ length: POINTS }, (_, i) => i) },
  }));
}

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true, athleteId: 'i1' });
  useRecordingStore.getState().reset();
});

afterEach(() => {
  useRecordingStore.getState().reset();
});

async function renderRide() {
  stopPausedRide();
  await render(<ReviewScreen />);
  await act(() => {
    screen.getByTestId('review-trim-track').props.onLayout({
      nativeEvent: { layout: { width: 300 } },
    });
  });
}

// Each step moves the start bound by one share of the recording, here one point.
function stepStartHandle(steps: number) {
  for (let i = 0; i < steps; i++) {
    fireEvent(screen.getByTestId('review-trim-start-handle'), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
  }
}

describe('review trim labels', () => {
  it('read moving seconds at each handle while the start handle moves', async () => {
    await renderRide();
    const range = () => screen.getByTestId('review-trim-range').props.children.join('');
    expect(range()).toBe('0:00 - 1:19');

    stepStartHandle(50);
    expect(range()).toBe('0:30 - 1:19');
  });

  vaultIt(
    'drops the trimmed-off caption, since the stats card shows the trimmed totals',
    async () => {
      await renderRide();
      stepStartHandle(50);
      expect(screen.queryByText('recording.trimmedOff')).toBeNull();
    }
  );
});
