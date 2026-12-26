import { useSensorStore } from '@/features/sensors/store';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import {
  connectKnownSensors,
  disconnectAllSensors,
  holdSensors,
  releaseSensors,
  SENSOR_RELEASE_GRACE_MS,
  stopScan,
  connectSensorForSession,
  dropSensorForSession,
  connectPairedSensor,
  releasePairingConnections,
  reconnectSensor,
  SCAN_RETRY_BACKOFF_MS,
  startScan,
} from '@/features/sensors/lib/sensorManager';
import { connectPairedSensorsWhenAllowed } from '@/features/sensors/lib/sensorSession';
import {
  CSC_SERVICE,
  CYCLING_POWER_SERVICE,
  HEART_RATE_SERVICE,
} from '@/features/sensors/lib/gatt';
import type { KnownSensor } from '@/features/sensors/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { SENSOR_NO_DATA_MS, sensorConnectionHealth } from '@/features/sensors/lib/connectionHealth';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleErrorCode } from 'react-native-ble-plx';
import { sessionSensorRows } from '@/features/sensors/lib/sensorRows';
import { sensorLinkEvents, clearSensorLinkTrace } from '@/features/sensors/lib/sensorLinkTrace';

jest.mock('react-native-ble-plx', () => ({
  ...jest.requireActual('react-native-ble-plx'),
  BleManager: jest.fn(() => ({
    connectToDevice: (...args: unknown[]) => mockConnectToDevice(...args),
    cancelDeviceConnection: (id: string) => mockCancelDeviceConnection(id),
    onDeviceDisconnected: (id: string, cb: () => void) => mockOnDeviceDisconnected(id, cb),
    onStateChange: jest.fn((cb: (state: string) => void) => {
      mockAdapterListener = cb;
      return { remove: jest.fn() };
    }),
    startDeviceScan: (
      services: unknown,
      options: unknown,
      callback: (error: unknown, device: { id: string }) => void
    ) => mockStartDeviceScan(services, options, callback),
    stopDeviceScan: (...args: unknown[]) => mockStopDeviceScan(...args),
  })),
}));

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        ...jest.requireActual('@/shared/storage'),
        getSetting: (...args: unknown[]) => mockGetSetting(...args),
      }),
    ],
    1
  )
);

jest.mock('@/features/sensors/lib/sensorManager', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/sensors/lib/sensorManager',
    [
      () => jest.requireActual('@/features/sensors/lib/sensorManager'),
      () => ({
        ...jest.requireActual('@/features/sensors/lib/sensorManager'),
        requestBlePermissions: jest.fn(async () => 'granted'),
      }),
    ],
    1
  )
);

const STRAP = 'strap-1';

const mockCancelDeviceConnection = jest.fn(async (_id?: string) => undefined);

const mockConnectToDevice = jest.fn();

const mockOnDeviceDisconnected = jest.fn((id: string, cb: () => void) => {
  mockDisconnectCallbacks.set(id, cb);
  return { remove: jest.fn() };
});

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

const HEART_RATE_72 = { value: Buffer.from([0x00, 72]).toString('base64') };

function sendHeartRate(): void {
  deliver?.(null, HEART_RATE_72);
}

const SENSOR = { id: 'hr-1', name: 'Chest strap', kinds: ['heartRate'] as const };

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

const mockGetSetting = jest.fn();

const mockDeviceSensorSessionColdStore = {
  discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
  monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
  readCharacteristicForService: jest.fn(async () => ({ value: null })),
  readRSSI: jest.fn(async () => ({ rssi: -58 })),
};

const STRAPSensorsStore = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate'] };

const monitors = new Map<string, (error: unknown, characteristic: unknown) => void>();

function mockDeviceFor(id: string) {
  return {
    id,
    discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
    monitorCharacteristicForService: jest.fn(
      (service: string, _characteristic: string, cb: (e: unknown, c: unknown) => void) => {
        monitors.set(`${id}:${service}`, cb);
        return { remove: jest.fn() };
      }
    ),
    readCharacteristicForService: jest.fn(async () => ({ value: null })),
  };
}

const POWER_METER: KnownSensor = { id: 'crank-meter', name: 'Crank meter', kinds: ['power'] };

const CADENCE_POD: KnownSensor = { id: 'cadence-pod', name: 'Cadence pod', kinds: ['cadence'] };

const FIRST_STRAP: KnownSensor = { id: 'strap-a', name: 'Strap A', kinds: ['heartRate'] };

const SECOND_STRAP: KnownSensor = { id: 'strap-b', name: 'Strap B', kinds: ['heartRate'] };

const base64 = (bytes: number[]) => ({ value: Buffer.from(bytes).toString('base64') });

const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

const powerFrame = (watts: number, revs: number, time1024: number) =>
  base64([...u16(0x0020), ...u16(watts), ...u16(revs), ...u16(time1024)]);

const cscFrame = (revs: number, time1024: number) => base64([0x02, ...u16(revs), ...u16(time1024)]);

const heartRateFrame = (bpm: number) => base64([0x00, bpm]);

const ticksFor = (rpm: number) => Math.round((60 * 1024) / rpm);

function crank(rpm: number) {
  let revs = 0;
  let time = 0;
  return () => {
    revs += 1;
    time = (time + ticksFor(rpm)) & 0xffff;
    return { revs, time };
  };
}

function send(sensorId: string, service: string, frame: { value: string }): void {
  const monitor = monitors.get(`${sensorId}:${service}`);
  if (!monitor) throw new Error(`no monitor for ${sensorId} on ${service}`);
  monitor(null, frame);
}

async function pair(sensors: KnownSensor[]): Promise<void> {
  useSensorStore.setState({ knownSensors: sensors, connections: {} });
  void connectKnownSensors();
  await settle();
}

const liveCadence = () => useRecordingStore.getState().latestSensor.cadence?.value;

const liveHeartRate = () => useRecordingStore.getState().latestSensor.heartrate?.value;

const mockDisconnectCallbacks = new Map<string, () => void>();

const mockDeviceSensorEntryHold = {
  discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
  monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
  readCharacteristicForService: jest.fn(async () => ({ value: null })),
  readRSSI: jest.fn(async () => ({ rssi: -58 })),
};

const STRAPSensorEntryHold = { id: 'strap-1', name: 'Chest strap', kinds: ['heartRate' as const] };

const METER = { id: 'meter-1', name: 'Crank meter', kinds: ['power' as const] };

const connectedIds = () => mockConnectToDevice.mock.calls.map(([id]) => id as string);

const cancelledIds = () => mockCancelDeviceConnection.mock.calls.map(([id]) => id);

async function openEntry(): Promise<void> {
  holdSensors('entry');
  void connectKnownSensors();
  await settle();
}

const mockDeviceSensorPairingConnection = {
  discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
  monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
  readCharacteristicForService: jest.fn(async () => ({ value: null })),
};

const STRAPSensorPairingConnection = {
  id: 'strap-1',
  name: 'Chest strap',
  kinds: ['heartRate' as const],
};

const mockStopDeviceScan = jest.fn();

let mockAdapterListener: ((state: string) => void) | null = null;

const mockDeviceSensorPendingReconnect = {
  discoverAllServicesAndCharacteristics: jest.fn(async () => undefined),
  monitorCharacteristicForService: jest.fn(() => ({ remove: jest.fn() })),
  readCharacteristicForService: jest.fn(async () => ({ value: null })),
};

const STRAPSensorPendingReconnect = {
  id: 'strap-1',
  name: 'Chest strap',
  kinds: ['heartRate' as const],
};

const timeoutError = { errorCode: BleErrorCode.OperationTimedOut, message: 'timed out' };

function advertise(id: string): void {
  const callback = mockStartDeviceScan.mock.calls.at(-1)?.[2] as
    ((error: unknown, device: unknown) => void) | undefined;
  callback?.(null, { id, name: 'Chest strap', serviceUUIDs: [HEART_RATE_SERVICE], rssi: -60 });
}

function connectCalls(): [string, Record<string, unknown> | undefined][] {
  return mockConnectToDevice.mock.calls as [string, Record<string, unknown> | undefined][];
}

async function startSession(): Promise<void> {
  await connectKnownSensors();
  await settle();
}

let advertiseSensorSilentLink: ((error: unknown, device: { id: string }) => void) | null = null;

const mockStartDeviceScan = jest.fn(
  (_services: unknown, _options: unknown, cb: (e: unknown, d: { id: string }) => void) => {
    advertiseSensorSilentLink = cb;
  }
);

const SENSORSensorSilentLink = { id: 'hr-1', name: 'Chest strap', kinds: ['heartRate' as const] };

afterAll(settleVariants);

describe('sensorStore', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
  });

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

  /** The monitor callback the manager registered, so a test can deliver to it. */

  /** A 72 bpm measurement: flags byte 0, then the 8-bit rate. */

  /** Connected means a sample has landed, so every case has to deliver one. */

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
});

describe('sensorsStore', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('@/features/sensors/lib/sensorManager', 1);
  });

  describe('sensorDuplicateConnect', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/sensors/lib/sensorManager', 0);
      require('react-native').NativeModules.BlePlx = {};
    });

    /**
     * Scenario: the entry screen's connect for a strap is still in flight when the
     * recording screen mounts and asks for the same strap again.
     *
     * Expected behaviour: the second request joins the pending connect. One
     * `connectToDevice` call is made, since a second connect to a device that is
     * connecting makes the platform cancel the first.
     */

    /** The monitor callback the manager registered, so a test can deliver to it. */

    /** A 72 bpm measurement: flags byte 0, then the 8-bit rate. */

    /** Connected means a sample has landed, so every case has to deliver one. */

    // The manager constructs nothing unless the build carries the native module.

    describe('a second connect request for a sensor that is already connecting', () => {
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

      it('makes one connect call and leaves one live link', async () => {
        const held: { land?: () => void } = {};
        mockConnectToDevice.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              held.land = () => resolve(mockDevice);
            })
        );

        void connectKnownSensors();
        await settle();
        void connectKnownSensors();
        await settle();
        expect(mockConnectToDevice).toHaveBeenCalledTimes(1);

        held.land?.();
        await settle();
        sendHeartRate();
        expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
        expect(mockDevice.monitorCharacteristicForService).toHaveBeenCalledTimes(1);
        expect(useSensorStore.getState().connections[SENSOR.id]?.status).toBe('connected');
      });

      it('connects again after the first connect has failed', async () => {
        mockConnectToDevice.mockRejectedValueOnce(new Error('refused'));
        mockConnectToDevice.mockResolvedValue(mockDevice);

        void connectKnownSensors();
        await settle();
        expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
        void connectKnownSensors();
        await settle();
        expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('sensorSessionColdStore', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('@/features/sensors/lib/sensorManager', 1);
      require('react-native').NativeModules.BlePlx = {};
    });

    /**
     * Scenario: the recording screen is opened on a fresh process without the
     * entry screen (a deep link), so the paired-sensor store has not been read
     * from storage yet.
     *
     * Expected behaviour: the session loads the store before deciding there is
     * nothing to connect, and connects the paired sensor; a screen left while the
     * load was pending connects nothing.
     */

    beforeEach(async () => {
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      mockConnectToDevice.mockResolvedValue(mockDeviceSensorSessionColdStore);
      mockGetSetting.mockResolvedValue(JSON.stringify([STRAPSensorsStore]));
      useSensorStore.setState({ knownSensors: [], connections: {}, isLoaded: false });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    describe('the recording screen opened with the sensor store unloaded', () => {
      it('loads the paired sensors and connects them once', async () => {
        holdSensors('session');
        connectPairedSensorsWhenAllowed('session');
        await settle();

        expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
        expect(mockConnectToDevice).toHaveBeenCalledWith(STRAPSensorsStore.id, expect.anything());
      });

      it('connects nothing when the screen is left while the store loads', async () => {
        holdSensors('session');
        connectPairedSensorsWhenAllowed('session');
        releaseSensors('session', { immediate: true });
        await settle();

        expect(mockConnectToDevice).not.toHaveBeenCalled();
      });

      it('connects nothing when no sensor is paired', async () => {
        mockGetSetting.mockResolvedValue(null);
        holdSensors('session');
        connectPairedSensorsWhenAllowed('session');
        await settle();

        expect(mockConnectToDevice).not.toHaveBeenCalled();
      });
    });
  });

  describe('sensorRestoredPairing', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/sensors/lib/sensorManager', 0);
      require('react-native').NativeModules.BlePlx = {};
    });

    /**
     * Scenario: a record backup restored onto another iPhone carries the paired
     * strap with the id the first phone's Bluetooth library gave it, which this
     * phone does not know. An Android address restored onto Android is still the
     * sensor's own address.
     *
     * Expected behaviour: an entry made on another install reads as needing to be
     * paired again and no connect is tried with its old id. A strap of the same
     * name and kinds, paired next, takes the row's place. An entry made here, or
     * on Android and restored onto Android, connects by its stored id.
     */

    const OTHER_IPHONE: KnownSensor = {
      id: 'old-phone-id',
      name: 'Chest strap',
      kinds: ['heartRate'],
      pairedOn: 'ios:first-phone',
    };

    beforeEach(async () => {
      await disconnectAllSensors();
      jest.clearAllMocks();
      mockConnectToDevice.mockResolvedValue(mockDeviceSensorPairingConnection);
      useSensorStore.setState({ knownSensors: [], connections: {}, pairedOn: 'ios:this-phone' });
    });

    afterEach(async () => {
      await disconnectAllSensors();
    });

    it('makes no connect for an entry made on another iPhone and asks to pair again', async () => {
      useSensorStore.setState({ knownSensors: [OTHER_IPHONE] });
      await startSession();

      expect(mockConnectToDevice).not.toHaveBeenCalled();
      const [row] = sessionSensorRows({
        knownSensors: useSensorStore.getState().knownSensors,
        connections: useSensorStore.getState().connections,
        activeSources: {},
        suppliedKinds: {},
        latestSensor: {},
        pairedOn: useSensorStore.getState().pairedOn,
      });
      expect(row.needsPairing).toBe(true);
    });

    it('makes no connect for an iPhone entry restored onto Android', async () => {
      useSensorStore.setState({ knownSensors: [OTHER_IPHONE], pairedOn: 'android' });
      await startSession();

      expect(mockConnectToDevice).not.toHaveBeenCalled();
    });

    it('connects by the stored id an entry made on this iPhone', async () => {
      useSensorStore.setState({ knownSensors: [{ ...OTHER_IPHONE, pairedOn: 'ios:this-phone' }] });
      await startSession();

      expect(connectedIds()).toEqual(['old-phone-id']);
    });

    it('connects by the stored id an Android entry restored onto Android', async () => {
      useSensorStore.setState({
        knownSensors: [{ ...OTHER_IPHONE, pairedOn: 'android' }],
        pairedOn: 'android',
      });
      await startSession();

      expect(connectedIds()).toEqual(['old-phone-id']);
    });

    it('connects an entry with no mark, which an earlier release wrote', async () => {
      const { pairedOn: _mark, ...unmarked } = OTHER_IPHONE;
      useSensorStore.setState({ knownSensors: [unmarked] });
      await startSession();

      expect(connectedIds()).toEqual(['old-phone-id']);
    });

    it('lets a strap of the same name and kinds take the row, keeping its place and choice', () => {
      const power: KnownSensor = { id: 'meter-9', name: 'Crank meter', kinds: ['power'] };
      useSensorStore.setState({
        knownSensors: [{ ...OTHER_IPHONE, preferredFor: ['heartRate'] }, power],
      });
      useSensorStore.getState().addKnownSensor({
        id: 'new-phone-id',
        name: 'Chest strap',
        kinds: ['heartRate'],
      });

      expect(useSensorStore.getState().knownSensors).toEqual([
        {
          id: 'new-phone-id',
          name: 'Chest strap',
          kinds: ['heartRate'],
          preferredFor: ['heartRate'],
          pairedOn: 'ios:this-phone',
        },
        power,
      ]);
    });

    it('leaves a row alone when the strap paired differs in name, and marks the new one', () => {
      useSensorStore.setState({ knownSensors: [OTHER_IPHONE] });
      useSensorStore.getState().addKnownSensor({
        id: 'other-id',
        name: 'Other strap',
        kinds: ['heartRate'],
      });

      const ids = useSensorStore.getState().knownSensors.map((s) => s.id);
      expect(ids).toEqual(['old-phone-id', 'other-id']);
      expect(useSensorStore.getState().knownSensors[1].pairedOn).toBe('ios:this-phone');
    });

    it('does not replace a row made on this phone that happens to share the name', () => {
      useSensorStore.setState({
        knownSensors: [{ ...OTHER_IPHONE, pairedOn: 'ios:this-phone' }],
      });
      useSensorStore.getState().addKnownSensor({
        id: 'second-id',
        name: 'Chest strap',
        kinds: ['heartRate'],
      });

      expect(useSensorStore.getState().knownSensors.map((s) => s.id)).toEqual([
        'old-phone-id',
        'second-id',
      ]);
    });
  });

  describe('sensorSourceArbitration', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('@/features/sensors/lib/sensorManager', 0);
      require('react-native').NativeModules.BlePlx = {};
    });

    /**
     * Scenario: two paired sensors supply the same metric, a power meter working
     * cadence out from its crank and a dedicated cadence sensor, or two heart rate
     * straps. Every notification from either wrote the one live sample, so the
     * recorded stream alternated between the two.
     *
     * Expected behaviour: one source per metric. The athlete's choice wins, then a
     * dedicated sensor over a derived value, then the sensor paired first, and a
     * source that goes quiet hands over to the next until it sends again.
     */

    /** The monitor callbacks the manager registered, by sensor and service. */

    // The manager constructs nothing unless the build carries the native module.

    /** Cycling power with crank data: flags 0x20, power, revolutions, event time. */

    /** Speed and cadence with crank data only: flags 0x02, revolutions, event time. */

    /** One crank revolution in this many 1/1024 s ticks reads as the rpm wanted. */

    /** Each sensor's crank counters, so every frame is one more revolution. */

    beforeEach(async () => {
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      monitors.clear();
      mockConnectToDevice.mockImplementation(async (id: string) => mockDeviceFor(id));
      useRecordingStore.setState({
        latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
      });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      useSensorStore.setState({ knownSensors: [], connections: {} });
      jest.useRealTimers();
    });

    describe('cadence from a power meter and a cadence sensor', () => {
      /**
       * Alternate the two, the meter at 85 rpm and the pod at 92, reading cadence
       * after each. A crank's first frame only primes it, so each sends two
       * before anything is read.
       */
      function alternate(rounds: number): number[] {
        const meter = crank(85);
        const pod = crank(92);
        const sendMeter = () => {
          const m = meter();
          send(POWER_METER.id, CYCLING_POWER_SERVICE, powerFrame(200, m.revs, m.time));
        };
        const sendPod = () => {
          const p = pod();
          send(CADENCE_POD.id, CSC_SERVICE, cscFrame(p.revs, p.time));
        };
        for (let i = 0; i < 2; i++) {
          sendMeter();
          sendPod();
        }
        const seen: number[] = [];
        for (let i = 0; i < rounds; i++) {
          jest.advanceTimersByTime(500);
          sendMeter();
          seen.push(liveCadence()!);
          jest.advanceTimersByTime(500);
          sendPod();
          seen.push(liveCadence()!);
        }
        return seen;
      }

      it('records the dedicated cadence sensor over the crank meter paired before it', async () => {
        await pair([POWER_METER, CADENCE_POD]);

        expect(alternate(4)).toEqual(Array(8).fill(92));
        expect(useSensorStore.getState().activeSources.cadence).toBe(CADENCE_POD.id);
      });

      it('records the power meter when the athlete chose it for cadence', async () => {
        await pair([{ ...POWER_METER, preferredFor: ['cadence'] }, CADENCE_POD]);

        expect(alternate(4)).toEqual(Array(8).fill(85));
        expect(useSensorStore.getState().activeSources.cadence).toBe(POWER_METER.id);
      });

      it('still records the power meter as the power source', async () => {
        await pair([POWER_METER, CADENCE_POD]);
        alternate(2);

        expect(useRecordingStore.getState().latestSensor.power?.value).toBe(200);
        expect(useSensorStore.getState().activeSources.power).toBe(POWER_METER.id);
      });

      it('falls back to the crank meter once the cadence sensor goes quiet, and back again', async () => {
        await pair([POWER_METER, CADENCE_POD]);
        alternate(3);
        expect(liveCadence()).toBe(92);

        // The pod stops; the meter carries on once a second.
        const meter = crank(85);
        send(POWER_METER.id, CYCLING_POWER_SERVICE, powerFrame(200, 0, 0));
        for (let i = 0; i < 8; i++) {
          jest.advanceTimersByTime(1000);
          const m = meter();
          send(POWER_METER.id, CYCLING_POWER_SERVICE, powerFrame(200, m.revs, m.time));
        }
        expect(liveCadence()).toBe(85);
        expect(useSensorStore.getState().activeSources.cadence).toBe(POWER_METER.id);

        // The pod's first frame primes its crank, the second carries a value.
        send(CADENCE_POD.id, CSC_SERVICE, cscFrame(100, 0));
        send(CADENCE_POD.id, CSC_SERVICE, cscFrame(101, ticksFor(92)));
        expect(liveCadence()).toBe(92);
        expect(useSensorStore.getState().activeSources.cadence).toBe(CADENCE_POD.id);
      });
    });

    describe('heart rate from two straps', () => {
      it('records the strap paired first while both send', async () => {
        await pair([FIRST_STRAP, SECOND_STRAP]);

        for (let i = 0; i < 4; i++) {
          jest.advanceTimersByTime(500);
          send(FIRST_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(140));
          expect(liveHeartRate()).toBe(140);
          jest.advanceTimersByTime(500);
          send(SECOND_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(150));
          expect(liveHeartRate()).toBe(140);
        }
        expect(useSensorStore.getState().activeSources.heartRate).toBe(FIRST_STRAP.id);
      });

      it('hands over to the second strap only once the first goes quiet', async () => {
        await pair([FIRST_STRAP, SECOND_STRAP]);
        send(FIRST_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(140));

        // Within the stale window the first strap still holds the metric.
        jest.advanceTimersByTime(3000);
        send(SECOND_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(150));
        expect(liveHeartRate()).toBe(140);

        jest.advanceTimersByTime(3000);
        send(SECOND_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(151));
        expect(liveHeartRate()).toBe(151);
        expect(useSensorStore.getState().activeSources.heartRate).toBe(SECOND_STRAP.id);

        send(FIRST_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(142));
        expect(liveHeartRate()).toBe(142);
        send(SECOND_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(152));
        expect(liveHeartRate()).toBe(142);
      });

      it('records the strap the athlete chose over the one paired first', async () => {
        await pair([FIRST_STRAP, { ...SECOND_STRAP, preferredFor: ['heartRate'] }]);

        send(FIRST_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(140));
        send(SECOND_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(150));
        send(FIRST_STRAP.id, HEART_RATE_SERVICE, heartRateFrame(141));
        expect(liveHeartRate()).toBe(150);
      });
    });
  });
});

describe('sensorEntryHold', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
    require('react-native').NativeModules.BlePlx = {};
  });

  /**
   * Scenario: the athlete opens the record entry screen with paired sensors.
   * Nothing connected them until Start, so the screen could not say whether a
   * strap was sending, and a sensor could not be dropped before the ride.
   *
   * Expected behaviour: the entry screen holds the paired sensors connected,
   * the recording screen takes the hold over without a reconnect, leaving
   * without starting disconnects them, and a sensor the athlete disconnects
   * stays off for the rest of that session.
   */

  beforeEach(async () => {
    jest.useFakeTimers();
    await disconnectAllSensors();
    jest.clearAllMocks();
    mockDisconnectCallbacks.clear();
    mockConnectToDevice.mockResolvedValue(mockDeviceSensorEntryHold);
    useRecordingStore.setState({ status: 'idle' });
    useSensorStore.setState({ knownSensors: [STRAPSensorEntryHold, METER], connections: {} });
  });

  afterEach(async () => {
    useRecordingStore.setState({ status: 'idle' });
    await disconnectAllSensors();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe('the record entry screen holding the paired sensors', () => {
    it('connects every paired sensor before Start', async () => {
      await openEntry();

      expect(connectedIds().sort()).toEqual([METER.id, STRAPSensorEntryHold.id]);
      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]).toBeDefined();
    });

    it('disconnects them when the screen is left without starting, leaving no timer', async () => {
      await openEntry();

      releaseSensors('entry');
      jest.advanceTimersByTime(SENSOR_RELEASE_GRACE_MS);
      await settle();

      expect(cancelledIds().sort()).toEqual([METER.id, STRAPSensorEntryHold.id]);
      expect(useSensorStore.getState().connections).toEqual({});
      expect(jest.getTimerCount()).toBe(0);
    });

    it('hands the connections to the recording screen when it takes the hold after the entry lets go', async () => {
      await openEntry();
      mockConnectToDevice.mockClear();

      releaseSensors('entry');
      holdSensors('session');
      void connectKnownSensors();
      jest.advanceTimersByTime(SENSOR_RELEASE_GRACE_MS * 2);
      await settle();

      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
      expect(mockConnectToDevice).not.toHaveBeenCalled();
      expect(Object.keys(useSensorStore.getState().connections).sort()).toEqual([
        METER.id,
        STRAPSensorEntryHold.id,
      ]);
    });

    it('keeps them while a ride is live, even with no screen holding them', async () => {
      await openEntry();
      useRecordingStore.setState({ status: 'recording' });

      releaseSensors('entry');
      jest.advanceTimersByTime(SENSOR_RELEASE_GRACE_MS * 2);
      await settle();

      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
    });

    it('reconnects a link that drops while the entry screen is open', async () => {
      await openEntry();

      mockConnectToDevice.mockClear();
      mockDisconnectCallbacks.get(STRAPSensorEntryHold.id)?.();
      jest.advanceTimersByTime(60_000);
      await settle();

      expect(mockConnectToDevice).toHaveBeenCalledWith(STRAPSensorEntryHold.id, expect.anything());
    });
  });

  describe('disconnecting one sensor for the session', () => {
    it('disconnects it and the recording screen does not connect it again', async () => {
      await openEntry();

      await dropSensorForSession(STRAPSensorEntryHold.id);
      expect(cancelledIds()).toEqual([STRAPSensorEntryHold.id]);
      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]).toBeUndefined();

      mockConnectToDevice.mockClear();
      holdSensors('session');
      releaseSensors('entry');
      void connectKnownSensors();
      await settle();

      expect(mockConnectToDevice).not.toHaveBeenCalledWith(
        STRAPSensorEntryHold.id,
        expect.anything()
      );
      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]).toBeUndefined();
    });

    it('connects it again when the athlete asks for it back', async () => {
      await openEntry();
      await dropSensorForSession(STRAPSensorEntryHold.id);
      mockConnectToDevice.mockClear();

      await connectSensorForSession(STRAPSensorEntryHold.id);
      await settle();

      expect(connectedIds()).toEqual([STRAPSensorEntryHold.id]);
      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]).toBeDefined();
    });

    it('is forgotten when the session ends, so the next one connects it', async () => {
      await openEntry();
      await dropSensorForSession(STRAPSensorEntryHold.id);

      await disconnectAllSensors();
      mockConnectToDevice.mockClear();
      await openEntry();

      expect(connectedIds().sort()).toEqual([METER.id, STRAPSensorEntryHold.id]);
    });
  });

  describe('the signal of a connected sensor', () => {
    it('leaves the connection standing when the read fails', async () => {
      mockDeviceSensorEntryHold.readRSSI.mockRejectedValue(new Error('Device not connected'));
      await openEntry();

      jest.advanceTimersByTime(2_000);
      await settle();

      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]).toBeDefined();
      expect(useSensorStore.getState().connections[STRAPSensorEntryHold.id]?.rssi).toBeUndefined();
      mockDeviceSensorEntryHold.readRSSI.mockResolvedValue({ rssi: -58 });
    });
  });

  describe('the recording screen letting go while no ride is under way', () => {
    it('disconnects at once, since no screen takes the sensors over from it', async () => {
      holdSensors('session');
      void connectKnownSensors();
      await settle();

      releaseSensors('session', { immediate: true });
      await settle();

      expect(cancelledIds().sort()).toEqual([METER.id, STRAPSensorEntryHold.id]);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

describe('sensorPairingConnection', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
    require('react-native').NativeModules.BlePlx = {};
  });

  /**
   * Scenario: an athlete pairs a sensor on the Sensors screen with no ride
   * running. Pairing connected every paired sensor, the screen's unmount only
   * stopped the scan, and each connection kept a watchdog interval and a
   * backoff reconnect alive for as long as the app ran.
   *
   * Expected behaviour: pairing connects only the new sensor, leaving the
   * screen disconnects it unless a recording session owns the connections, and
   * a link that drops outside a session is not reconnected.
   */

  /** The disconnect callback the manager registered per device id. */

  // The manager constructs nothing unless the build carries the native module.

  describe('pairing a sensor outside a recording session', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      mockDisconnectCallbacks.clear();
      mockConnectToDevice.mockResolvedValue(mockDeviceSensorPairingConnection);
      useRecordingStore.setState({ status: 'idle' });
      useSensorStore.setState({
        knownSensors: [STRAPSensorPairingConnection, METER],
        connections: {},
      });
    });

    afterEach(async () => {
      useRecordingStore.setState({ status: 'idle' });
      await disconnectAllSensors();
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    it('connects only the sensor being paired', async () => {
      void connectPairedSensor(METER);
      await settle();

      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      expect(mockConnectToDevice).toHaveBeenCalledWith(METER.id, expect.anything());
      expect(
        useSensorStore.getState().connections[STRAPSensorPairingConnection.id]
      ).toBeUndefined();
    });

    it('disconnects the paired sensor when the screen is left, leaving no timer', async () => {
      void connectPairedSensor(METER);
      await settle();

      await releasePairingConnections();

      expect(mockCancelDeviceConnection).toHaveBeenCalledWith(METER.id);
      expect(useSensorStore.getState().connections[METER.id]).toBeUndefined();

      mockConnectToDevice.mockClear();
      mockDisconnectCallbacks.get(METER.id)?.();
      jest.advanceTimersByTime(120_000);
      await settle();
      expect(mockConnectToDevice).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not reconnect a pairing link that drops while the screen is open', async () => {
      void connectPairedSensor(METER);
      await settle();

      mockConnectToDevice.mockClear();
      mockDisconnectCallbacks.get(METER.id)?.();
      jest.advanceTimersByTime(120_000);
      await settle();

      expect(mockConnectToDevice).not.toHaveBeenCalled();
      expect(useSensorStore.getState().connections[METER.id]).toBeUndefined();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('keeps a silent pairing link open while the screen is open and drops it on leaving', async () => {
      void connectPairedSensor(METER);
      await settle();

      mockConnectToDevice.mockClear();
      jest.advanceTimersByTime(SENSOR_NO_DATA_MS + 120_000);
      await settle();

      expect(mockConnectToDevice).not.toHaveBeenCalled();
      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();

      await releasePairingConnections();
      expect(mockCancelDeviceConnection).toHaveBeenCalledWith(METER.id);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not reconnect a pairing connect that fails', async () => {
      mockConnectToDevice.mockRejectedValueOnce(new Error('Device not found'));
      void connectPairedSensor(METER);
      await settle();

      mockConnectToDevice.mockClear();
      jest.advanceTimersByTime(120_000);
      await settle();

      expect(mockConnectToDevice).not.toHaveBeenCalled();
      expect(useSensorStore.getState().connections[METER.id]).toBeUndefined();
    });
  });

  describe('pairing a sensor while a recording session owns the connections', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      mockDisconnectCallbacks.clear();
      mockConnectToDevice.mockResolvedValue(mockDeviceSensorPairingConnection);
      useSensorStore.setState({
        knownSensors: [STRAPSensorPairingConnection, METER],
        connections: {},
      });
    });

    afterEach(async () => {
      useRecordingStore.setState({ status: 'idle' });
      await disconnectAllSensors();
      jest.clearAllTimers();
      jest.useRealTimers();
    });

    it('leaves the connection open when a ride is live', async () => {
      useRecordingStore.setState({ status: 'recording' });
      void connectPairedSensor(METER);
      await settle();

      await releasePairingConnections();

      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
      expect(useSensorStore.getState().connections[METER.id]).toBeDefined();
    });

    it('reconnects a link that drops during a live ride', async () => {
      useRecordingStore.setState({ status: 'recording' });
      void connectPairedSensor(METER);
      await settle();

      mockConnectToDevice.mockClear();
      mockDisconnectCallbacks.get(METER.id)?.();
      jest.advanceTimersByTime(60_000);
      await settle();

      expect(mockConnectToDevice).toHaveBeenCalledWith(METER.id, expect.anything());
    });

    it('leaves the connections open when the recording screen holds them before the start', async () => {
      void connectKnownSensors();
      await settle();

      await releasePairingConnections();
      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();

      mockConnectToDevice.mockClear();
      mockDisconnectCallbacks.get(STRAPSensorPairingConnection.id)?.();
      jest.advanceTimersByTime(60_000);
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledWith(
        STRAPSensorPairingConnection.id,
        expect.anything()
      );
    });
  });
});

describe('sensorPendingReconnect', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
    require('react-native').NativeModules.BlePlx = {};
  });

  /**
   * Scenario: a paired sensor drops mid-ride, or is not in range when the ride
   * starts. The app retried a direct connect with a 10 s timeout on its own
   * timer, so a sensor returning between attempts was found late and each
   * attempt held the radio for ten seconds.
   *
   * Expected behaviour: after a drop, one connect without a timeout is left
   * pending with the platform (`autoConnect` on Android) and nothing else is
   * issued while it waits. A first connect that times out scans for the sensor
   * and pends the connect once it is seen. A deliberate disconnect cancels the
   * pending connect. A connect that fails for another reason keeps the timed
   * backoff.
   */

  /** Deliver an advertisement to the scan the manager started last. */

  describe.each(['android', 'ios'] as const)('a sensor reconnect on %s', (os) => {
    const originalOs = Platform.OS;

    beforeEach(async () => {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      mockDisconnectCallbacks.clear();
      mockConnectToDevice.mockResolvedValue(mockDeviceSensorPendingReconnect);
      useRecordingStore.setState({ status: 'idle' });
      useSensorStore.setState({ knownSensors: [STRAPSensorPendingReconnect], connections: {} });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      jest.clearAllTimers();
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    });

    it('leaves one untimed connect pending after a drop and issues nothing else', async () => {
      await startSession();
      expect(connectCalls()).toHaveLength(1);
      expect(connectCalls()[0]?.[1]).toEqual({ timeout: 10_000 });

      let land: (() => void) | undefined;
      mockConnectToDevice.mockImplementationOnce(
        () => new Promise((resolve) => (land = () => resolve(mockDeviceSensorPendingReconnect)))
      );
      mockDisconnectCallbacks.get(STRAPSensorPendingReconnect.id)?.();
      await settle();

      expect(connectCalls()).toHaveLength(2);
      const options = connectCalls()[1]?.[1] ?? {};
      expect(options).not.toHaveProperty('timeout');
      expect(options).not.toHaveProperty('refreshGatt');
      if (os === 'android') expect(options).toHaveProperty('autoConnect', true);
      expect(useSensorStore.getState().connections[STRAPSensorPendingReconnect.id]?.status).toBe(
        'reconnecting'
      );
      expect(sensorLinkEvents().some((e) => e.kind === 'reconnectPending' && e.detail === os)).toBe(
        true
      );

      jest.advanceTimersByTime(120_000);
      await settle();
      expect(connectCalls()).toHaveLength(2);

      mockDeviceSensorPendingReconnect.monitorCharacteristicForService.mockClear();
      land?.();
      await settle();
      expect(mockDeviceSensorPendingReconnect.monitorCharacteristicForService).toHaveBeenCalled();
    });

    it('scans after a first connect that times out and pends the connect once the sensor is seen', async () => {
      mockConnectToDevice.mockRejectedValueOnce(timeoutError);
      await startSession();

      expect(connectCalls()).toHaveLength(1);
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);
      expect(mockStartDeviceScan.mock.calls[0]?.[0]).toContain(HEART_RATE_SERVICE);

      jest.advanceTimersByTime(120_000);
      await settle();
      expect(connectCalls()).toHaveLength(1);

      advertise(STRAPSensorPendingReconnect.id);
      await settle();

      expect(connectCalls()).toHaveLength(2);
      expect(connectCalls()[1]?.[1] ?? {}).not.toHaveProperty('timeout');
      expect(mockStopDeviceScan).toHaveBeenCalled();
    });

    it('searches again when the Sensors screen stops the scan mid-search', async () => {
      mockConnectToDevice.mockRejectedValueOnce(timeoutError);
      await startSession();
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);

      stopScan();
      await settle();
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(2);

      advertise(STRAPSensorPendingReconnect.id);
      await settle();
      expect(connectCalls()).toHaveLength(2);
    });

    it('cancels the pending connect on a deliberate disconnect and registers nothing after it', async () => {
      await startSession();
      let land: (() => void) | undefined;
      mockConnectToDevice.mockImplementationOnce(
        () => new Promise((resolve) => (land = () => resolve(mockDeviceSensorPendingReconnect)))
      );
      mockDisconnectCallbacks.get(STRAPSensorPendingReconnect.id)?.();
      await settle();

      mockCancelDeviceConnection.mockClear();
      mockDeviceSensorPendingReconnect.monitorCharacteristicForService.mockClear();
      await disconnectAllSensors();
      expect(mockCancelDeviceConnection).toHaveBeenCalledWith(STRAPSensorPendingReconnect.id);

      land?.();
      await settle();
      expect(
        mockDeviceSensorPendingReconnect.monitorCharacteristicForService
      ).not.toHaveBeenCalled();
      expect(useSensorStore.getState().connections[STRAPSensorPendingReconnect.id]).toBeUndefined();
    });

    it('stops looking for an unfound sensor when the session ends', async () => {
      mockConnectToDevice.mockRejectedValueOnce(timeoutError);
      await startSession();
      mockStopDeviceScan.mockClear();

      await disconnectAllSensors();
      expect(mockStopDeviceScan).toHaveBeenCalled();

      advertise(STRAPSensorPendingReconnect.id);
      await settle();
      expect(connectCalls()).toHaveLength(1);
    });

    it('keeps the timed backoff for a connect that fails for another reason', async () => {
      mockConnectToDevice.mockRejectedValueOnce({
        errorCode: BleErrorCode.DeviceConnectionFailed,
        message: 'gatt 133',
      });
      await startSession();
      expect(mockStartDeviceScan).not.toHaveBeenCalled();
      expect(connectCalls()).toHaveLength(1);

      jest.advanceTimersByTime(30_000);
      await settle();
      expect(connectCalls()).toHaveLength(2);
      expect(connectCalls()[1]?.[1]).toEqual({ timeout: 10_000 });
    });
  });
});

describe('sensorSilentLink', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/sensors/lib/sensorManager', 0);
    require('react-native').NativeModules.BlePlx = {};
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: a strap pairs and connects, the notification enable fails or the
   * peripheral stops sending, and nothing ever arrives. The row said connected
   * from the moment the monitors were registered, and the monitor's own error
   * was returned into an `if (error) return`.
   *
   * Expected behaviour: connected means a sample has landed. A link that has
   * sent nothing for the watchdog interval reads as no data and stays
   * subscribed, so a frame that lands later reads connected. Reconnect is the
   * athlete's action on the row, and ends the link and connects again at once.
   */

  /** The scan callback the manager registered, so a test can play an advertisement into it. */

  /** The monitor callback the manager registered, so a test can deliver to it. */

  // The manager constructs nothing unless the build carries the native module.

  /** A 72 bpm measurement: flags byte 0, then the 8-bit rate. */

  describe('sensorConnectionHealth', () => {
    const base = { attempt: 'first' as const, subscribedAt: null, lastSampleAt: null, now: 1000 };

    it('stays connecting while a subscribed link has sent nothing yet', () => {
      expect(sensorConnectionHealth({ ...base, subscribedAt: 1000, now: 1000 })).toBe('connecting');
      expect(
        sensorConnectionHealth({ ...base, attempt: 'retry', subscribedAt: 1000, now: 1000 })
      ).toBe('reconnecting');
    });

    it('is connected once a sample lands', () => {
      expect(
        sensorConnectionHealth({ ...base, subscribedAt: 1000, lastSampleAt: 1200, now: 1300 })
      ).toBe('connected');
    });

    it('is no data when nothing has arrived for the watchdog interval', () => {
      expect(
        sensorConnectionHealth({ ...base, subscribedAt: 1000, now: 1000 + SENSOR_NO_DATA_MS })
      ).toBe('noData');
    });

    it('is no data when a sensor that was sending goes quiet', () => {
      expect(
        sensorConnectionHealth({
          ...base,
          subscribedAt: 1000,
          lastSampleAt: 2000,
          now: 2000 + SENSOR_NO_DATA_MS,
        })
      ).toBe('noData');
    });
  });

  describe('a sensor that connects and sends nothing', () => {
    beforeEach(async () => {
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      deliver = null;
      advertiseSensorSilentLink = null;
      mockConnectToDevice.mockResolvedValue(mockDevice);
      useSensorStore.setState({ knownSensors: [SENSORSensorSilentLink], connections: {} });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      jest.useRealTimers();
    });

    it('does not read connected until the first sample arrives', async () => {
      void connectKnownSensors();
      await settle();

      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'connecting'
      );

      deliver?.(null, HEART_RATE_72);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'connected'
      );
      expect(useRecordingStore.getState().latestSensor.heartrate?.value).toBe(72);
    });

    it('reads no data and stays subscribed through a long silence', async () => {
      void connectKnownSensors();
      await settle();

      jest.advanceTimersByTime(SENSOR_NO_DATA_MS);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'noData'
      );

      jest.advanceTimersByTime(170_000 - SENSOR_NO_DATA_MS);
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      expect(mockCancelDeviceConnection).not.toHaveBeenCalled();
      expect(mockDevice.monitorCharacteristicForService).toHaveBeenCalledTimes(1);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'noData'
      );

      deliver?.(null, HEART_RATE_72);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'connected'
      );
    });

    it('reconnects at once on request and reads no data until a frame lands', async () => {
      void connectKnownSensors();
      await settle();
      jest.advanceTimersByTime(SENSOR_NO_DATA_MS + 1000);

      void reconnectSensor(SENSORSensorSilentLink.id);
      await settle();

      expect(mockCancelDeviceConnection).toHaveBeenCalledTimes(1);
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).not.toBe(
        'connected'
      );

      jest.advanceTimersByTime(SENSOR_NO_DATA_MS + 1000);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'noData'
      );
      deliver?.(null, HEART_RATE_72);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.status).toBe(
        'connected'
      );
    });
  });

  describe.each(['android', 'ios'] as const)('a reconnect of a silent link on %s', (os) => {
    const originalOs = Platform.OS;

    beforeEach(async () => {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      clearSensorLinkTrace();
      deliver = null;
      advertiseSensorSilentLink = null;
      mockConnectToDevice.mockResolvedValue(mockDevice);
      useSensorStore.setState({ knownSensors: [SENSORSensorSilentLink], connections: {} });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    });

    it('asks for a fresh service table on Android only, and not on the first connect', async () => {
      void connectKnownSensors();
      await settle();
      expect(mockConnectToDevice.mock.calls[0]?.[1]).not.toHaveProperty('refreshGatt');

      jest.advanceTimersByTime(SENSOR_NO_DATA_MS + 1000);
      void reconnectSensor(SENSORSensorSilentLink.id);
      await settle();

      const options = mockConnectToDevice.mock.calls[1]?.[1] ?? {};
      if (os === 'android') expect(options).toHaveProperty('refreshGatt', 'OnConnected');
      else expect(options).not.toHaveProperty('refreshGatt');
    });
  });

  describe.each(['android', 'ios'] as const)('a monitor error on %s', (os) => {
    const originalOs = Platform.OS;
    const recordingStatus = useRecordingStore.getState().status;

    beforeEach(async () => {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      deliver = null;
      advertiseSensorSilentLink = null;
      mockConnectToDevice.mockResolvedValue(mockDevice);
      useRecordingStore.setState({ status: 'recording' });
      useSensorStore.setState({ knownSensors: [SENSORSensorSilentLink], connections: {} });
    });

    afterEach(async () => {
      await disconnectAllSensors();
      useRecordingStore.setState({ status: recordingStatus });
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    });

    it('ends a link that has sent a frame and connects again at once with a fresh table', async () => {
      void connectKnownSensors();
      await settle();
      deliver?.(null, HEART_RATE_72);

      deliver?.({ message: 'Characteristic notification failed' }, null);
      await settle();

      expect(mockCancelDeviceConnection).toHaveBeenCalledTimes(1);
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      const options = mockConnectToDevice.mock.calls[1]?.[1] ?? {};
      if (os === 'android') {
        expect(options).toHaveProperty('refreshGatt', 'OnConnected');
        expect(options).toHaveProperty('autoConnect', true);
      } else {
        expect(options).not.toHaveProperty('refreshGatt');
      }
    });

    it('acts once for a link, however many errors its torn-down subscriptions deliver', async () => {
      void connectKnownSensors();
      await settle();
      deliver?.(null, HEART_RATE_72);
      const staleDeliver = deliver;

      staleDeliver?.({ message: 'first' }, null);
      await settle();
      staleDeliver?.({ message: 'second' }, null);
      await settle();

      expect(mockCancelDeviceConnection).toHaveBeenCalledTimes(1);
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
    });

    it('paces a link that never sent a frame by the timed backoff', async () => {
      void connectKnownSensors();
      await settle();

      deliver?.({ message: 'Characteristic notification failed' }, null);
      await settle();

      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      jest.advanceTimersByTime(1000);
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(60_000);
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      const options = mockConnectToDevice.mock.calls[1]?.[1] ?? {};
      if (os === 'android') expect(options).toHaveProperty('refreshGatt', 'OnConnected');
    });
  });

  describe('a silent link whose sensor is advertising', () => {
    const originalOs = Platform.OS;

    beforeEach(async () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      jest.useFakeTimers();
      await disconnectAllSensors();
      jest.clearAllMocks();
      // Jest has no native module behind PermissionsAndroid, so an unanswered ask reads as a refusal.
      jest.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
        [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN]: 'granted',
        [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]: 'granted',
      } as never);
      clearSensorLinkTrace();
      deliver = null;
      advertiseSensorSilentLink = null;
      mockConnectToDevice.mockResolvedValue(mockDevice);
      useSensorStore.setState({ knownSensors: [SENSORSensorSilentLink], connections: {} });
    });

    afterEach(async () => {
      stopScan();
      await disconnectAllSensors();
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    });

    async function silentFor(ms: number): Promise<void> {
      jest.advanceTimersByTime(ms);
      await settle();
    }

    it('reconnects once with a fresh service table, then says the broadcast is stuck', async () => {
      void connectKnownSensors();
      await settle();
      await silentFor(SENSOR_NO_DATA_MS + 2000);
      expect(mockStartDeviceScan).toHaveBeenCalled();
      advertiseSensorSilentLink?.(null, { id: SENSORSensorSilentLink.id });
      await silentFor(2000);

      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      expect(mockConnectToDevice.mock.calls[1]?.[1]).toHaveProperty('refreshGatt', 'OnConnected');
      expect(
        useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.stuck
      ).toBeUndefined();

      await silentFor(SENSOR_NO_DATA_MS + 2000);
      advertiseSensorSilentLink?.(null, { id: SENSORSensorSilentLink.id });
      await silentFor(2000);

      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
      expect(useSensorStore.getState().connections[SENSORSensorSilentLink.id]).toMatchObject({
        status: 'noData',
        stuck: true,
      });

      deliver?.(null, HEART_RATE_72);
      expect(
        useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.stuck
      ).toBeUndefined();
    });

    it('leaves a silent link alone while its sensor is not advertising', async () => {
      void connectKnownSensors();
      await settle();
      await silentFor(SENSOR_NO_DATA_MS * 3);

      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      expect(
        useSensorStore.getState().connections[SENSORSensorSilentLink.id]?.stuck
      ).toBeUndefined();
    });

    it('keeps the athlete scan to itself while a linked sensor is silent', async () => {
      mockStartDeviceScan.mockImplementation((_s, _o, cb) => {
        advertiseSensorSilentLink = cb;
      });
      void connectKnownSensors();
      await settle();
      const scan = startScan();
      await settle();
      mockAdapterListener?.('PoweredOn');
      await scan;
      expect(useSensorStore.getState().scanning).toBe(true);
      mockStartDeviceScan.mockClear();
      mockStopDeviceScan.mockClear();

      await silentFor(SENSOR_NO_DATA_MS + 2000);
      expect(mockStartDeviceScan).not.toHaveBeenCalled();

      advertiseSensorSilentLink?.(null, { id: SENSORSensorSilentLink.id });
      await silentFor(2000);
      expect(mockStopDeviceScan).not.toHaveBeenCalled();
      expect(useSensorStore.getState().scanning).toBe(true);
    });

    it('stops a running search before the athlete scan starts', async () => {
      void connectKnownSensors();
      await settle();
      await silentFor(SENSOR_NO_DATA_MS + 2000);
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);
      mockStopDeviceScan.mockClear();

      const scan = startScan();
      await settle();
      mockAdapterListener?.('PoweredOn');
      await scan;

      expect(mockStartDeviceScan).toHaveBeenCalledTimes(2);
      expect(mockStopDeviceScan).toHaveBeenCalledTimes(1);
      expect(mockStopDeviceScan.mock.invocationCallOrder[0]).toBeLessThan(
        mockStartDeviceScan.mock.invocationCallOrder[1] as number
      );
    });

    it('does not restart a failing search scan on every watchdog tick', async () => {
      const failing = {
        errorCode: 601,
        message: 'Location services are disabled',
      };
      mockStartDeviceScan.mockImplementation((_s, _o, cb) => {
        cb(failing, null as never);
      });
      void connectKnownSensors();
      await settle();
      await silentFor(SENSOR_NO_DATA_MS + 60_000);

      expect(mockStartDeviceScan.mock.calls.length).toBeLessThanOrEqual(5);
      expect(mockStartDeviceScan.mock.calls.length).toBeGreaterThan(0);

      mockStartDeviceScan.mockImplementation((_s, _o, cb) => {
        advertiseSensorSilentLink = cb;
      });
      await silentFor(SCAN_RETRY_BACKOFF_MS * 2);
      expect(advertiseSensorSilentLink).not.toBeNull();
    });
  });
});
