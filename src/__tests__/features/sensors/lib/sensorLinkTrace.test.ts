/**
 * Scenario: a strap connects, accepts its subscription and sends nothing, on a
 * release build where every sensor log line is stripped.
 *
 * Expected behaviour: each link's connect, monitor registration, monitor error,
 * first sample, silence and teardown survive in memory as one report the
 * debug screen reads, after the ride has been discarded.
 */

import { useSensorStore } from '@/features/sensors/store';
import { HEART_RATE_MEASUREMENT } from '@/features/sensors/lib/gatt';
import { SENSOR_NO_DATA_MS } from '@/features/sensors/lib/connectionHealth';
import {
  connectKnownSensors,
  disconnectAllSensors,
  reconnectSensor,
} from '@/features/sensors/lib/sensorManager';
import {
  clearSensorLinkTrace,
  readSensorLinkReport,
  sensorLinkEvents,
} from '@/features/sensors/lib/sensorLinkTrace';

const mockCancelDeviceConnection = jest.fn(async () => undefined);
const mockConnectToDevice = jest.fn();

/** The newest monitor callback the manager registered, so a test can deliver to it. */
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

jest.mock('react-native-ble-plx', () => ({
  ...jest.requireActual('react-native-ble-plx'),
  BleManager: jest.fn(() => ({
    connectToDevice: mockConnectToDevice,
    cancelDeviceConnection: mockCancelDeviceConnection,
    onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
    onStateChange: jest.fn(() => ({ remove: jest.fn() })),
    startDeviceScan: jest.fn(),
    stopDeviceScan: jest.fn(),
  })),
}));

// The manager constructs nothing unless the build carries the native module.
require('react-native').NativeModules.BlePlx = {};

const SENSOR = { id: 'kite-7', name: 'Kite tether', kinds: ['heartRate' as const] };

/** A 72 bpm measurement: flags byte 0, then the 8-bit rate. */
const HEART_RATE_72 = { value: Buffer.from([0x00, 72]).toString('base64') };

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

function kinds(): string[] {
  return sensorLinkEvents().map((event) => event.kind);
}

describe('the sensor link trace on a silent strap', () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    await disconnectAllSensors();
    jest.clearAllMocks();
    clearSensorLinkTrace();
    deliver = null;
    mockConnectToDevice.mockResolvedValue(mockDevice);
    useSensorStore.setState({ knownSensors: [SENSOR], connections: {} });
  });

  afterEach(async () => {
    await disconnectAllSensors();
    jest.useRealTimers();
  });

  it('records the registration, the silence, the late first sample on the same subscription and an asked-for reconnect', async () => {
    void connectKnownSensors();
    await settle();

    expect(kinds()).toEqual(['connectStart', 'connected', 'discovered', 'monitorRegistered']);
    expect(sensorLinkEvents()[3]).toMatchObject({
      sensorId: SENSOR.id,
      sensorName: SENSOR.name,
      characteristic: HEART_RATE_MEASUREMENT,
    });

    jest.advanceTimersByTime(SENSOR_NO_DATA_MS);
    const watchdog = sensorLinkEvents().find((event) => event.kind === 'watchdogFired');
    expect(watchdog?.ms).toBe(SENSOR_NO_DATA_MS);
    expect(kinds().slice(4)).toEqual(['watchdogFired']);

    jest.advanceTimersByTime(2 * SENSOR_NO_DATA_MS);
    expect(kinds().slice(4)).toEqual(['watchdogFired']);
    expect(mockCancelDeviceConnection).not.toHaveBeenCalled();

    deliver?.(null, HEART_RATE_72);
    deliver?.(null, HEART_RATE_72);

    const firsts = sensorLinkEvents().filter((event) => event.kind === 'firstSample');
    expect(firsts).toHaveLength(1);
    expect(firsts[0]).toMatchObject({
      characteristic: HEART_RATE_MEASUREMENT,
      ms: 3 * SENSOR_NO_DATA_MS,
    });

    await reconnectSensor(SENSOR.id);
    await settle();
    expect(kinds().slice(6)).toEqual([
      'sampleCount',
      'teardown',
      'connectStart',
      'connected',
      'discovered',
      'monitorRegistered',
    ]);
    expect(sensorLinkEvents().find((event) => event.kind === 'sampleCount')?.count).toBe(2);

    const report = readSensorLinkReport() ?? '';
    expect(report).toContain(`Kite tether monitorRegistered ${HEART_RATE_MEASUREMENT}`);
    expect(report).toContain(`watchdogFired ${SENSOR_NO_DATA_MS}ms`);
    expect(report).toContain(`firstSample ${HEART_RATE_MEASUREMENT} ${3 * SENSOR_NO_DATA_MS}ms`);
  });
});
