/**
 * Scenario: every heart rate, power and cadence notification wrote the sample
 * twice, once into the sensors store's own map, which nothing on screen reads
 * and which carried a second stale window, and once into the recording store,
 * which every tile and the recorder read.
 *
 * Expected behaviour: the recording store holds the one live sample, and a
 * notification from the sensor already supplying its metric wakes nothing
 * subscribed to the sensors store.
 */

import { useSensorStore } from '@/features/sensors/store';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { connectKnownSensors, disconnectAllSensors } from '@/features/sensors/lib/sensorManager';
jest.mock('react-native-ble-plx', () => ({
  ...jest.requireActual('react-native-ble-plx'),
  BleManager: jest.fn(() => ({
    connectToDevice: mockConnectToDevice,
    cancelDeviceConnection: mockCancelDeviceConnection,
    onDeviceDisconnected: mockOnDeviceDisconnected,
    onStateChange: jest.fn(() => ({ remove: jest.fn() })),
    startDeviceScan: jest.fn(),
    stopDeviceScan: jest.fn(),
  })),
}));

const STRAP = 'strap-1';

beforeEach(() => {
  useSensorStore.getState().dropSources(STRAP);
  useRecordingStore.setState({
    latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
  });
});

it('lands each kind in the recording store under its stream name', () => {
  const { setLatest } = useSensorStore.getState();
  setLatest('heartRate', 152, STRAP);
  setLatest('power', 240, STRAP);
  setLatest('cadence', 88, STRAP);

  const { latestSensor } = useRecordingStore.getState();
  expect(latestSensor.heartrate?.value).toBe(152);
  expect(latestSensor.power?.value).toBe(240);
  expect(latestSensor.cadence?.value).toBe(88);
});

vaultIt('does not notify the sensors store on a notification from the sitting source', () => {
  useSensorStore.getState().setLatest('heartRate', 151, STRAP);
  const listener = jest.fn();
  const unsubscribe = useSensorStore.subscribe(listener);
  try {
    useSensorStore.getState().setLatest('heartRate', 152, STRAP);
    useSensorStore.getState().setLatest('heartRate', 153, STRAP);
  } finally {
    unsubscribe();
  }
  expect(listener).not.toHaveBeenCalled();
});

const mockCancelDeviceConnection = jest.fn(async () => undefined);

const mockConnectToDevice = jest.fn();

const mockOnDeviceDisconnected = jest.fn((_id: string, _cb: () => void) => ({ remove: jest.fn() }));

/** The monitor callback the manager registered, so a test can deliver to it. */
let deliver: ((error: unknown, characteristic: unknown) => void) | null = null;

const mockDevice = {
  discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
  monitorCharacteristicForService: jest.fn(
    (_service: string, _characteristic: string, cb: (e: unknown, c: unknown) => void) => {
      deliver = cb;
      return { remove: jest.fn() };
    }
  ),
  readCharacteristicForService: jest.fn(async () => ({ value: null })),
};

/** A 72 bpm measurement: flags byte 0, then the 8-bit rate. */
const HEART_RATE_72 = { value: Buffer.from([0x00, 72]).toString('base64') };

/** Connected means a sample has landed, so every case has to deliver one. */
function sendHeartRate(): void {
  deliver?.(null, HEART_RATE_72);
}

describe('sensorConnectRace', () => {
  // Scenario: a ride ends while a sensor connect is still in flight. The connect
  // awaits `connectToDevice` and then service discovery, and only registers
  // itself afterwards, so the teardown finds nothing to disconnect.
  //
  // Expected behaviour: the landing connect sees that it was superseded, drops
  // the device it opened, and registers nothing. Otherwise the sensor stays
  // connected after the ride and the next ride's `connectKnownSensors` returns
  // early against the stale entry.

  require('react-native').NativeModules.BlePlx = {};

  const SENSOR = { id: 'hr-1', name: 'Chest strap', kinds: ['heartRate'] as const };

  async function settle(): Promise<void> {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }

  describe('a sensor disconnected while its connect is in flight', () => {
    beforeEach(async () => {
      // The manager holds its connections in module state, so each case starts
      // from nothing connected rather than from the last one's leftovers.
      await disconnectAllSensors();
      jest.clearAllMocks();
      deliver = null;
      useSensorStore.setState({
        knownSensors: [{ ...SENSOR, kinds: ['heartRate'] }],
        connections: {},
      });
    });

    // The manager runs a no-data watchdog per live connection, so a case that
    // leaves one connected leaves an interval behind.
    afterEach(async () => {
      await disconnectAllSensors();
    });

    it('drops the device the landing connect opened', async () => {
      const held: { land?: () => void } = {};
      mockConnectToDevice.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            held.land = () => resolve(mockDevice);
          })
      );

      void connectKnownSensors();
      await settle();
      await disconnectAllSensors();
      held.land?.();
      await settle();

      expect(mockCancelDeviceConnection).toHaveBeenCalledWith(SENSOR.id);
      expect(useSensorStore.getState().connections[SENSOR.id]).toBeUndefined();
    });

    it('lets the next ride connect the same sensor again', async () => {
      const held: { land?: () => void } = {};
      mockConnectToDevice.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            held.land = () => resolve(mockDevice);
          })
      );

      void connectKnownSensors();
      await settle();
      await disconnectAllSensors();
      held.land?.();
      await settle();

      mockConnectToDevice.mockClear();
      mockConnectToDevice.mockResolvedValue(mockDevice);
      await connectKnownSensors();
      await settle();

      // The device is reached again, rather than the ride reusing the entry a
      // superseded connect left behind, which reads as connected and is not.
      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      sendHeartRate();
      expect(useSensorStore.getState().connections[SENSOR.id]?.status).toBe('connected');
    });

    it('connects normally when nothing interrupts it', async () => {
      mockConnectToDevice.mockResolvedValue(mockDevice);

      await connectKnownSensors();
      await settle();

      sendHeartRate();
      expect(useSensorStore.getState().connections[SENSOR.id]?.status).toBe('connected');
    });
  });

  describe('a sensor that drops while its subscription is being set up', () => {
    beforeEach(async () => {
      await disconnectAllSensors();
      jest.clearAllMocks();
      deliver = null;
      useSensorStore.setState({
        knownSensors: [{ ...SENSOR, kinds: ['heartRate'] }],
        connections: {},
      });
    });

    afterEach(async () => {
      await disconnectAllSensors();
    });

    it('keeps the reconnect the drop started', async () => {
      const heldBattery: { release?: () => void } = {};
      const heldReconnect: { land?: () => void } = {};
      mockConnectToDevice.mockResolvedValueOnce(mockDevice).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            heldReconnect.land = () => resolve(mockDevice);
          })
      );
      mockDevice.readCharacteristicForService.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            heldBattery.release = () => resolve({ value: null });
          })
      );

      void connectKnownSensors();
      await settle();
      // The strap drops while the battery read, the last step of subscribing, is pending.
      mockOnDeviceDisconnected.mock.calls[0][1]();
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);

      mockCancelDeviceConnection.mockClear();
      heldBattery.release?.();
      await settle();

      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
      expect(useSensorStore.getState().connections[SENSOR.id]).toBeDefined();

      heldReconnect.land?.();
      await settle();
      sendHeartRate();
      expect(useSensorStore.getState().connections[SENSOR.id]?.status).toBe('connected');
    });
  });
});
