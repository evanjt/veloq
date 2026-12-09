/**
 * Scenario: a saved ride's map is a non-interactive preview inside the scroll view.
 *
 * Expected behaviour: pressing the preview opens a full-screen map of the same track, fitted to its
 * bounds and free to pan and zoom, and closing it returns to the page.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import RecordingDetailScreen from '@/app/recordings/[id]';
import { useVisibleRecording } from '@/features/recording/hooks/useRecordingLibrary';
import type { RecordingLibraryEntry } from '@/types';

const mockMapProps = jest.fn();

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ id: 'rec-hill' }),
  router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
  useMetricSystem: () => true,
}));
jest.mock('@/shared/ui', () => ({
  Card: jest.requireActual('@/shared/ui/Card').Card,
  PressTarget: jest.requireActual('@/shared/ui/PressTarget').PressTarget,
  StatTile: jest.requireActual('@/shared/ui/StatTile').StatTile,
  ScreenSafeAreaView: require('react-native').View,
  useHeroMapHeight: () => 300,
  useScrollEndInset: () => 0,
  EmptyState: () => null,
  ErrorState: () => null,
}));
jest.mock('@/features/maps', () => {
  const { Pressable } = require('react-native');
  function MapControlButton({ children, ...props }: Record<string, unknown>) {
    return <Pressable {...props}>{children as React.ReactNode}</Pressable>;
  }
  MapControlButton.Glyph = function Glyph() {
    return null;
  };
  return { MapControlButton };
});
jest.mock('@/features/recording/components/RecordingMap', () => ({
  RecordingMap: (props: Record<string, unknown>) => {
    mockMapProps(props);
    return null;
  },
}));
jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides()
);
jest.mock('@/features/recording/hooks/useRecordingLibrary', () => ({
  ...jest.requireActual('@/features/recording/hooks/useRecordingLibrary'),
  useRecordingLibrary: () => ({
    uploadNow: jest.fn(),
    remove: jest.fn(),
    uploadingId: null,
  }),
  useVisibleRecording: jest.fn(),
}));

const ENTRY: RecordingLibraryEntry = {
  id: 'rec-hill',
  kind: 'fit',
  fitPath: '/recordings/rec-hill.fit',
  name: 'Hill loop',
  activityType: 'Ride',
  startTime: 0,
  createdAt: 0,
  durationSeconds: 1800,
  distanceMeters: 12_000,
  uploadStatus: 'uploaded',
  retryCount: 0,
};

const TRACK: [number, number][] = [
  [46.5, 6.6],
  [46.51, 6.62],
  [46.52, 6.63],
];

function visible(coordinates: [number, number][]) {
  (useVisibleRecording as jest.Mock).mockReturnValue({
    entry: ENTRY,
    coordinates,
    fitAvailable: false,
    setFitAvailable: jest.fn(),
    isLoading: false,
    error: null,
    reload: jest.fn(),
  });
}

beforeEach(() => {
  mockMapProps.mockClear();
});

vaultDescribe('a saved ride on the detail screen', () => {
  it('opens the full map of the same track, fitted to its bounds, when the preview is pressed', () => {
    visible(TRACK);
    render(<RecordingDetailScreen />);
    expect(screen.queryByTestId('recording-full-map')).toBeNull();

    fireEvent.press(screen.getByTestId('recording-map-preview'));

    expect(screen.getByTestId('recording-full-map')).toBeTruthy();
    const props = mockMapProps.mock.calls.at(-1)?.[0];
    expect(props).toEqual(expect.objectContaining({ coordinates: TRACK, fitBounds: true }));
    expect(props.interactive).not.toBe(false);
  });

  it('closes the full map and keeps the preview', () => {
    visible(TRACK);
    render(<RecordingDetailScreen />);
    fireEvent.press(screen.getByTestId('recording-map-preview'));

    fireEvent.press(screen.getByTestId('recording-full-map-close'));

    expect(screen.queryByTestId('recording-full-map')).toBeNull();
    expect(screen.getByTestId('recording-map-preview')).toBeTruthy();
  });

  it('draws no map to open when the ride has fewer than two points', () => {
    visible([[46.5, 6.6]]);
    render(<RecordingDetailScreen />);

    expect(screen.queryByTestId('recording-map-preview')).toBeNull();
  });
});
