import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import SensorSettingsScreen from '@/app/sensor-settings';
import { useSensorStore } from '@/features/sensors/store';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import type { DiscoveredSensor, KnownSensor } from '@/features/sensors/types';
import { StyleSheet } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { colors, darkColors, spacing } from '@/theme';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: string | Record<string, unknown>) =>
          typeof options === 'object' ? `${key} ${Object.values(options).join(' ')}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }),
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: false }),
    }),
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
      useMetricSystem: () => true,
    }),
  ])
);

jest.mock('@/shared/ui', () =>
  require('../__shared__/moduleVariants').variants('@/shared/ui', [
    () => ({
      Card: jest.requireActual('@/shared/ui/Card').Card,
      ScreenSafeAreaView: require('react-native').View,
      ScreenScrollView: require('react-native').ScrollView,
      EmptyState: () => null,
      useTabBarClearance: () => 0,
      signalColor: () => 'green',
    }),
    () => ({
      Card: jest.requireActual('@/shared/ui/Card').Card,
      ScreenSafeAreaView: require('react-native').View,
      ScreenScrollView: require('react-native').ScrollView,
      EmptyState: () => null,
      useBottomClearance: () => 0,
      useScrollEndInset: () => 0,
    }),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (c: unknown) => c,
}));

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => undefined),
      removeSetting: jest.fn(async () => undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/features/recording', () =>
  require('../__shared__/moduleVariants').variants('@/features/recording', [
    () => require('../__shared__/recordingBarrelStub').withRecordingOverrides(),
    () => jest.requireActual('@/features/recording'),
  ])
);

jest.mock('@/features/sensors', () =>
  require('../__shared__/moduleVariants').variants('@/features/sensors', [
    () => ({
      ...jest.requireActual('@/features/sensors/lib/sensorRows'),
      useSensorStore: require('@/features/sensors/store').useSensorStore,
      startScan: jest.fn(),
      stopScan: jest.fn(),
      connectPairedSensor: jest.fn(),
      releasePairingConnections: jest.fn(),
      disconnectSensor: jest.fn(),
      isBleAvailable: () => true,
      refreshBleAccess: jest.fn(),
      turnOnBluetooth: jest.fn(),
      displayedSensorSource: require('@/features/sensors/lib/sensorSource').displayedSensorSource,
      metricsSuppliedBy: require('@/features/sensors/lib/sensorSource').metricsSuppliedBy,
      liveSamplesFor: require('@/features/sensors/lib/sensorSource').liveSamplesFor,
      SensorRow: require('@/features/sensors/components/SensorRow').SensorRow,
      FORMAT_SAMPLE: require('@/features/sensors/lib/sensorDisplay').FORMAT_SAMPLE,
    }),
    () => {
      const { create } = require('zustand');
      const store = create(() => ({
        scanning: true,
        discovered: [{ id: 'strap-1', name: 'Chest strap', kinds: ['heartRate'], rssi: -60 }],
        knownSensors: [],
        connections: {},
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
        SensorRow: jest.requireActual('@/features/sensors/components/SensorRow').SensorRow,
        FORMAT_SAMPLE: jest.requireActual('@/features/sensors/lib/sensorDisplay').FORMAT_SAMPLE,
      };
    },
  ])
);

const FAR: DiscoveredSensor = {
  id: 'AA:BB:CC:DD:12:34',
  name: 'Trail Strap',
  kinds: ['heartRate'],
  rssi: -80,
};

const NEAR: DiscoveredSensor = {
  id: 'AA:BB:CC:DD:56:78',
  name: 'Trail Strap',
  kinds: ['heartRate'],
  rssi: -50,
};

const UNNAMED: DiscoveredSensor = {
  id: 'AA:BB:CC:DD:9A:BC',
  name: 'AA:BB:CC:DD:9A:BC',
  kinds: ['power'],
  rssi: null,
};

const discoveredOrder = () =>
  screen.getAllByTestId(/^sensor-discovered-(?!.*-body$)/).map((row) => row.props.testID);

const rowText = (testID: string) =>
  within(screen.getByTestId(testID))
    .queryAllByText(/./)
    .map((node) => [node.props.children].flat().join(''))
    .join(' | ');

let mockIsDark = false;

const AA_TEXT = 4.5;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const s = parseInt(hex.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const flat = (style: unknown) =>
  (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;

afterAll(settleVariants);

describe('sensorSettingsRows', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/sensors', 0);
  });

  /**
   * Scenario: a scan finds sensors at different distances, some of one model and
   * some with no advertised name, and a paired sensor is sending.
   *
   * Expected behaviour: the nearest sensor is the top row with its signal
   * strength readable, rows sharing a name carry a short device id, an unnamed
   * sensor reads by what it measures, and a connected sensor shows the value it
   * is sending and how old that value is.
   */

  beforeEach(() => {
    jest.useRealTimers();
    useSensorStore.setState({
      availability: 'ready',
      scanning: true,
      scanFinished: false,
      discovered: [],
      knownSensors: [],
      connections: {},
      activeSources: {},
      suppliedKinds: {},
      isLoaded: true,
    });
    useRecordingStore.setState({
      latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    });
  });

  vaultIt('lists the nearest sensor first and tells two of one model apart', () => {
    useSensorStore.setState({ discovered: [FAR, NEAR] });
    render(<SensorSettingsScreen />);

    expect(discoveredOrder()).toEqual([
      `sensor-discovered-${NEAR.id}`,
      `sensor-discovered-${FAR.id}`,
    ]);
    const near = rowText(`sensor-discovered-${NEAR.id}`);
    const far = rowText(`sensor-discovered-${FAR.id}`);
    expect(near).toContain('Trail Strap · 5678');
    expect(far).toContain('Trail Strap · 1234');
    expect(near).not.toEqual(far);
  });

  vaultIt('reads the signal strength in dBm and places a sensor with none last', () => {
    useSensorStore.setState({ discovered: [UNNAMED, FAR, NEAR] });
    render(<SensorSettingsScreen />);

    expect(discoveredOrder()[2]).toBe(`sensor-discovered-${UNNAMED.id}`);
    expect(screen.getByTestId(`sensor-signal-${NEAR.id}`).props.accessibilityLabel).toBe(
      'sensors.signal -50'
    );
    expect(screen.queryByTestId(`sensor-signal-${UNNAMED.id}`)).toBeNull();
    expect(screen.getByTestId(`sensor-discovered-${NEAR.id}`).props.accessibilityLabel).toContain(
      'sensors.signal -50'
    );
  });

  vaultIt('names an unnamed sensor by what it measures, never by its device id', () => {
    useSensorStore.setState({ discovered: [UNNAMED] });
    render(<SensorSettingsScreen />);

    const text = rowText(`sensor-discovered-${UNNAMED.id}`);
    expect(text).toContain('sensors.unnamed sensors.kinds.power');
    expect(text).not.toContain(UNNAMED.id);
  });

  it('shows the value a connected source is sending and its age', () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const strap: KnownSensor = { id: 'strap', name: 'Trail Strap', kinds: ['heartRate'] };
    const meter: KnownSensor = { id: 'meter', name: 'Crank meter', kinds: ['power'] };
    useSensorStore.setState({
      knownSensors: [strap, meter],
      connections: {
        strap: { status: 'connected', name: strap.name, kinds: strap.kinds },
        meter: { status: 'connecting', name: meter.name, kinds: meter.kinds },
      },
      activeSources: { heartRate: 'strap' },
    });
    useRecordingStore.setState({
      latestSensor: {
        heartrate: { value: 142.4, at: now - 3000 },
        power: { value: 250, at: now },
        cadence: null,
        speed: null,
      },
    });
    render(<SensorSettingsScreen />);

    expect(screen.getByTestId('sensor-live-strap-heartRate')).toHaveTextContent(
      'sensors.lastSample 142 bpm 3'
    );
    expect(screen.queryByTestId('sensor-live-meter-power')).toBeNull();
    clock.mockRestore();
  });

  it('shows no value for a connected sensor that is not the source of its metric', () => {
    const first: KnownSensor = { id: 'first', name: 'Chest strap', kinds: ['heartRate'] };
    const second: KnownSensor = { id: 'second', name: 'Arm band', kinds: ['heartRate'] };
    useSensorStore.setState({
      knownSensors: [first, second],
      connections: {
        first: { status: 'connected', name: first.name, kinds: first.kinds },
        second: { status: 'connected', name: second.name, kinds: second.kinds },
      },
      activeSources: { heartRate: 'second' },
    });
    useRecordingStore.setState({
      latestSensor: {
        heartrate: { value: 120, at: Date.now() },
        power: null,
        cadence: null,
        speed: null,
      },
    });
    render(<SensorSettingsScreen />);

    expect(screen.queryByTestId('sensor-live-first-heartRate')).toBeNull();
    expect(screen.getByTestId('sensor-live-second-heartRate')).toBeTruthy();
  });

  vaultIt('tells two paired sensors of one model apart', () => {
    useSensorStore.setState({
      knownSensors: [
        { id: 'AA:BB:CC:DD:12:34', name: 'Trail Strap', kinds: ['heartRate'] },
        { id: 'AA:BB:CC:DD:56:78', name: 'Trail Strap', kinds: ['heartRate'] },
      ],
    });
    render(<SensorSettingsScreen />);

    expect(rowText('sensor-paired-AA:BB:CC:DD:12:34')).toContain('Trail Strap · 1234');
    expect(rowText('sensor-paired-AA:BB:CC:DD:56:78')).toContain('Trail Strap · 5678');
  });

  vaultIt('shows one empty block above Scan and no paired heading when none is paired', () => {
    render(<SensorSettingsScreen />);

    expect(screen.queryByTestId('sensors-paired-section')).toBeNull();
    expect(
      screen.getAllByTestId(/^(sensors-empty|sensor-scan-button)$/).map((node) => node.props.testID)
    ).toEqual(['sensors-empty', 'sensor-scan-button']);
  });

  it('sets Scan 4 dp further below the empty block, so its caption sits 16 dp above it', () => {
    render(<SensorSettingsScreen />);

    const style = StyleSheet.flatten(screen.getByTestId('sensor-scan-button').props.style);
    expect(style.marginTop).toBe(spacing.xs);
  });

  vaultIt('keeps Forget out of the row until its overflow menu opens', async () => {
    useSensorStore.setState({
      knownSensors: [{ id: 'strap-1', name: 'Chest strap', kinds: ['heartRate'] }],
    });
    render(
      <PaperProvider>
        <SensorSettingsScreen />
      </PaperProvider>
    );

    expect(screen.queryByTestId('sensor-forget-strap-1')).toBeNull();
    fireEvent.press(screen.getByTestId('sensor-more-strap-1'));
    fireEvent.press(await screen.findByTestId('sensor-forget-strap-1'));
    expect(useSensorStore.getState().knownSensors).toEqual([]);
  });
});

vaultDescribe('sensorPairLabelContrast', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/recording', 1);
    useVariant('@/features/sensors', 1);
  });

  /**
   * Scenario: a sensor found by a scan is offered as a card whose only action
   * word is "Pair", drawn in the brand teal at 2.49:1 on the white card and in
   * the same teal on the dark card. It is small bold text, under the large-text
   * line, so it owes 4.5:1.
   *
   * Expected behaviour: the Pair label clears 4.5:1 on the card in both themes.
   */

  it.each([
    ['light', false],
    ['dark', true],
  ])('draws the Pair label at 4.5:1 on the %s card', async (_theme, isDark) => {
    mockIsDark = isDark;
    await render(<SensorSettingsScreen />);
    const card = flat(screen.getByTestId('card-sensor-discovered-strap-1').props.style);
    expect(card.backgroundColor).toBe(isDark ? darkColors.surfaceRaised : colors.surface);
    const label = flat(screen.getByText('Pair').props.style);
    expect(contrast(label.color as string, card.backgroundColor as string)).toBeGreaterThanOrEqual(
      AA_TEXT
    );
  });
});
