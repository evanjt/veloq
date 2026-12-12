import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, fireEvent } from '@testing-library/react-native';
import RecordingDetailScreen from '@/app/recordings/[id]';
import SensorSettingsScreen from '@/app/sensor-settings';
import { getVisibleRecording } from '@/features/recording/lib/storage/recordingLibrary';
import { useSensorStore } from '@/features/sensors';
import { colors } from '@/theme';
import { useVisibleRecording } from '@/features/recording/hooks/useRecordingLibrary';
import type { RecordingLibraryEntry } from '@/types';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }),
    }),
    () => require('../__shared__/i18nMock').fallbackOrKey(),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      useLocalSearchParams: () => ({ id: 'r1' }),
      router: { back: jest.fn() },
      Stack: { Screen: () => null },
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      Stack: { Screen: () => null },
      useLocalSearchParams: () => ({ id: 'rec-hill' }),
      router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
      useMetricSystem: () => true,
    }),
    () => ({
      useTheme: () => ({ isDark: false, colors: require('@/theme').colors }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui', [
    () => ({
      Card: jest.requireActual('@/shared/ui/Card').Card,
      StatTile: jest.requireActual('@/shared/ui/StatTile').StatTile,
      ScreenSafeAreaView: require('react-native').View,
      ScreenScrollView: require('react-native').ScrollView,
      EmptyState: () => null,
      ErrorState: () => null,
      useBottomClearance: () => 0,
      useScrollEndInset: () => 0,
      useHeroMapHeight: () => 300,
    }),
    () => ({
      Card: jest.requireActual('@/shared/ui/Card').Card,
      PressTarget: jest.requireActual('@/shared/ui/PressTarget').PressTarget,
      StatTile: jest.requireActual('@/shared/ui/StatTile').StatTile,
      ScreenSafeAreaView: require('react-native').View,
      useHeroMapHeight: () => 300,
      useScrollEndInset: () => 0,
      EmptyState: () => null,
      ErrorState: () => null,
    }),
  ])
);

jest.mock('@/shared/native/useEngineReady', () =>
  require('../__shared__/moduleVariants').variants('@/shared/native/useEngineReady', [
    () => ({
      useEngineReady: () => true,
      useEngineOpening: () => false,
    }),
    () => jest.requireActual('@/shared/native/useEngineReady'),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => ({
      withScreenBoundary: (c: unknown) => c,
    }),
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
  ])
);

jest.mock('@/features/recording/components/RecordingMap', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording/components/RecordingMap', [
    () => ({ RecordingMap: () => null }),
    () => ({
      RecordingMap: (props: Record<string, unknown>) => {
        mockMapProps(props);
        return null;
      },
    }),
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/recordingBarrelStub').withRecordingOverrides()
);

jest.mock('@/features/recording/lib/storage/recordingLibrary', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingLibrary',
    [
      () => ({
        getVisibleRecording: jest.fn(),
        recordingFitExists: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingLibrary'),
    ]
  )
);

jest.mock('@/features/recording/hooks/useRecordingLibrary', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/useRecordingLibrary',
    [
      () => ({
        ...jest.requireActual('@/features/recording/hooks/useRecordingLibrary'),
        useRecordingLibrary: () => ({ uploadNow: jest.fn(), remove: jest.fn(), uploadingId: null }),
      }),
      () => ({
        ...jest.requireActual('@/features/recording/hooks/useRecordingLibrary'),
        useRecordingLibrary: () => ({
          uploadNow: jest.fn(),
          remove: jest.fn(),
          uploadingId: null,
        }),
        useVisibleRecording: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/sensors', () =>
  require('../__shared__/moduleVariants').variants('@/features/sensors', [
    () => {
      const { create } = require('zustand');
      const store = create(() => ({
        scanning: false,
        discovered: [],
        knownSensors: [],
        connections: {},
        activeSources: {},
        suppliedKinds: {},
        isLoaded: true,
        initialize: jest.fn(),
      }));
      return {
        ...jest.requireActual('@/features/sensors/lib/sensorRows'),
        useSensorStore: store,
        startScan: jest.fn(),
        stopScan: jest.fn(),
        connectPairedSensor: jest.fn(),
        releasePairingConnections: jest.fn(),
        disconnectSensor: jest.fn(),
        requestBlePermissions: jest.fn(),
        isBleAvailable: () => true,
        displayedSensorSource: jest.fn(),
        metricsSuppliedBy: jest.fn(() => []),
      };
    },
    () => jest.requireActual('@/features/sensors'),
  ])
);

jest.mock('@/features/maps', () =>
  require('../__shared__/moduleVariants').variants('@/features/maps', [
    () => jest.requireActual('@/features/maps'),
    () => {
      const { Pressable } = require('react-native');
      function MapControlButton({ children, ...props }: Record<string, unknown>) {
        return <Pressable {...props}>{children as React.ReactNode}</Pressable>;
      }
      MapControlButton.Glyph = function Glyph() {
        return null;
      };
      return { MapControlButton };
    },
  ])
);

const flat = (style: unknown) =>
  (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

const mockMapProps = jest.fn();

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

afterAll(settleVariants);

describe('filledTealActionLabels', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
    useVariant('@/features/recording/components/RecordingMap', 0);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 0);
    useVariant('@/features/recording/hooks/useRecordingLibrary', 0);
    useVariant('@/features/sensors', 0);
    useVariant('@/features/maps', 0);
  });

  /**
   * Scenario: the recording "Upload now" button and the sensor scan button fill
   * with `colors.primary`, where white measures 3.74:1.
   *
   * Expected behaviour: the label, icon and spinner on those fills carry
   * `colors.textOnPrimary`, which clears 4.5:1 on the same fill.
   */

  it('draws the Upload now label, icon and ink on the teal fill', async () => {
    (getVisibleRecording as jest.Mock).mockResolvedValue({
      id: 'r1',
      kind: 'fit',
      fitPath: '/recordings/r1.fit',
      name: 'Morning ride',
      activityType: 'Ride',
      startTime: 0,
      createdAt: 0,
      durationSeconds: 60,
      distanceMeters: 100,
      uploadStatus: 'pending',
      retryCount: 0,
    });
    await render(<RecordingDetailScreen />);
    const button = await screen.findByTestId('recording-upload-button');
    expect(flat(button.props.style).backgroundColor).toBe(colors.actionPrimary);
    expect(flat(screen.getByText('Upload now').props.style).color).toBe(colors.textOnFill);
  });

  it.each([false, true])(
    'draws the scan label on the teal fill (scanning %s)',
    async (scanning) => {
      useSensorStore.setState({ scanning } as never);
      await render(<SensorSettingsScreen />);
      const button = screen.getByTestId('sensor-scan-button');
      expect(flat(button.props.style).backgroundColor).toBe(colors.actionPrimary);
      const label = screen.getByText(scanning ? 'Stop scanning' : 'Scan for sensors');
      expect(flat(label.props.style).color).toBe(colors.textOnFill);
    }
  );
});

describe('recordingDetailFullMap', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/native/useEngineReady', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
    useVariant('@/features/recording/components/RecordingMap', 1);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 1);
    useVariant('@/features/recording/hooks/useRecordingLibrary', 1);
    useVariant('@/features/sensors', 1);
    useVariant('@/features/maps', 1);
  });

  /**
   * Scenario: a saved ride's map is a non-interactive preview inside the scroll view.
   *
   * Expected behaviour: pressing the preview opens a full-screen map of the same track, fitted to its
   * bounds and free to pan and zoom, and closing it returns to the page.
   */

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
});
