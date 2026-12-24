import { BleErrorCode } from 'react-native-ble-plx';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, values?: { issue?: string }) =>
          values?.issue === undefined ? key : `${key}(${values.issue})`,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }),
    }),
  ])
);

jest.mock('@/features/recording', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/recording', [
    () => ({
      useRecordingStore: jest.requireActual('@/features/recording/stores/RecordingStore')
        .useRecordingStore,
    }),
    () => jest.requireActual('@/features/recording'),
  ])
);

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      requestForegroundPermissionsAsync: () => mockRequestLocation(),
      getForegroundPermissionsAsync: () => mockReadLocation(),
      hasServicesEnabledAsync: () => mockLocationServicesOn(),
    }),
    () => jest.requireActual('expo-location'),
  ])
);

jest.mock('react-native-ble-plx', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-ble-plx', [
    () => ({
      ...jest.requireActual('react-native-ble-plx'),
      BleManager: jest.fn(() => {
        mockConstructed();
        return {
          onStateChange: jest.fn((listener: (state: string) => void) => {
            mockStateListeners.push(listener);
            return { remove: jest.fn() };
          }),
          state: jest.fn(async () => 'Unknown'),
          startDeviceScan: mockStartDeviceScan,
          stopDeviceScan: mockStopDeviceScan,
          connectToDevice: mockConnectToDevice,
          cancelDeviceConnection: jest.fn(async () => undefined),
          onDeviceDisconnected: jest.fn(() => ({ remove: jest.fn() })),
        };
      }),
    }),
    () => ({
      ...jest.requireActual('react-native-ble-plx'),
      BleManager: jest.fn(() => {
        mockConstructed();
        return {
          onStateChange: jest.fn((listener: (state: string) => void) => {
            mockStateListeners.push(listener);
            return { remove: jest.fn() };
          }),
          state: jest.fn(async () => 'Unknown'),
          startDeviceScan: mockStartDeviceScanSensorSettingsAvailability,
          stopDeviceScan: jest.fn(),
          enable: jest.fn(async () => undefined),
        };
      }),
    }),
  ])
);

jest.mock('@/shared/ui', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui', [
    () => jest.requireActual('@/shared/ui'),
    () => ({
      Card: jest.requireActual('@/shared/ui/Card').Card,
      EmptyState: jest.requireActual('@/shared/ui/EmptyState').EmptyState,
      signalColor: jest.requireActual('@/shared/ui/SignalStatus').signalColor,
      ScreenSafeAreaView: require('react-native').View,
      ScreenScrollView: require('react-native').ScrollView,
      useBottomClearance: () => 0,
      useScrollEndInset: () => 0,
    }),
  ])
);

jest.mock('@/shared/ui/withScreenBoundary', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/withScreenBoundary', [
    () => jest.requireActual('@/shared/ui/withScreenBoundary'),
    () => ({
      withScreenBoundary: (c: unknown) => c,
    }),
  ])
);

const mockRequestLocation = jest.fn();

const mockReadLocation = jest.fn();

const mockLocationServicesOn = jest.fn();

let mockStateListeners: ((state: string) => void)[] = [];

let mockScanCallback: ((error: unknown, device: unknown) => void) | null = null;

const mockStartDeviceScan = jest.fn(
  (_uuids: unknown, _options: unknown, cb: typeof mockScanCallback) => {
    mockScanCallback = cb;
  }
);

const mockStopDeviceScan = jest.fn();

const mockConnectToDevice = jest.fn();

const mockConstructed = jest.fn();

type Manager = typeof import('@/features/sensors/lib/sensorManager');

type Store = typeof import('@/features/sensors/store');

type Issue = typeof import('@/features/sensors/hooks/useSensorIssue');

let manager: Manager;

let store: Store['useSensorStore'];

let useSensorIssue: Issue['useSensorIssue'];

let renderHook: (typeof import('@testing-library/react-native/pure'))['renderHook'];

const SENSOR = { id: 'hr-1', name: 'Chest strap', kinds: ['heartRate' as const] };

function bleError(errorCode: number): Error & { errorCode: number } {
  return Object.assign(new Error(`ble error ${errorCode}`), { errorCode });
}

function emitAdapter(state: string): void {
  for (const listener of mockStateListeners) listener(state);
}

let rn: typeof import('react-native');

function setPlatform(os: 'ios' | 'android', version: number): void {
  Object.defineProperty(rn.Platform, 'OS', { value: os, configurable: true });
  Object.defineProperty(rn.Platform, 'Version', { value: version, configurable: true });
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

async function scanWithRadioOn(): Promise<void> {
  const scan = manager.startScan();
  await settle();
  emitAdapter('PoweredOn');
  await scan;
}

const NEVER = 'never_ask_again';

const DENIED = 'denied';

const GRANTED = 'granted';

function androidAnswers(scan: string, connect: string): void {
  const { PermissionsAndroid } = rn;
  jest.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
    [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN]: scan,
    [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]: connect,
  } as never);
}

const mockStartDeviceScanSensorSettingsAvailability = jest.fn();

type Rtl = typeof import('@testing-library/react-native/pure');

let rtl: Rtl;

let managerSensorSettingsAvailability: typeof import('@/features/sensors/lib/sensorManager');

let appStateListeners: ((state: string) => void)[] = [];

function renderScreen(): ReturnType<Rtl['render']> {
  const { createElement } = require('react');
  const Screen = require('@/app/sensor-settings').default;
  return rtl.render(createElement(Screen));
}

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

async function press(testID: string): Promise<void> {
  await rtl.act(async () => {
    await rtl.fireEvent.press(rtl.screen.getByTestId(testID));
    await flush();
  });
}

async function emitAdapterSensorSettingsAvailability(state: string): Promise<void> {
  await rtl.act(() => {
    for (const listener of mockStateListeners) listener(state);
  });
}

async function emitAppState(state: string): Promise<void> {
  await rtl.act(async () => {
    for (const listener of appStateListeners) listener(state);
    await flush();
  });
}

function androidAnswersSensorSettingsAvailability(result: string): void {
  const { PermissionsAndroid } = rn;
  jest.spyOn(PermissionsAndroid, 'requestMultiple').mockResolvedValue({
    [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN]: result,
    [PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]: result,
  } as never);
}

afterAll(settleVariants);

describe('sensorManager', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/features/recording', 0);
    useVariant('expo-location', 0);
    useVariant('react-native-ble-plx', 0);
    useVariant('@/shared/ui', 0);
    useVariant('@/shared/ui/withScreenBoundary', 0);
  });

  /**
   * Scenario: Bluetooth is off, refused or unusable. A scan error only logged and
   * stopped the spinner, a refused permission returned a bare false that every
   * caller dropped, Android 7 to 11 never asked for the location grant a scan
   * needs there, a failed connect retried for the whole ride under
   * "Reconnecting…", and an empty scan never ended.
   *
   * Expected behaviour: one availability value in the sensor store, written from
   * the permission outcome, the adapter state and the scan and connect errors. A
   * connect that cannot reach the radio waits for it to come back rather than
   * retrying, the recording screen says why, and a scan ends after its window.
   */

  // The manager reads the recording store through the feature barrel, which loads
  // the whole recording feature. The store itself is the real one, from its own
  // file, so a fresh registry still gives each case a fresh store.

  /** Every adapter state listener the manager registered, so a case can drive the radio. */

  /** Loaded beside the hook, so both see the same fresh copy of React. */

  /** The fresh copy of react-native the manager loaded, which is the one whose platform counts. */

  /** Start a scan and answer the adapter read it waits on with the radio on. */

  beforeEach(() => {
    // The manager keeps the radio, the grant and its connections in module
    // state, so every case loads it fresh.
    jest.resetModules();
    jest.clearAllMocks();
    mockStateListeners = [];
    mockScanCallback = null;
    manager = require('@/features/sensors/lib/sensorManager');
    store = require('@/features/sensors/store').useSensorStore;
    useSensorIssue = require('@/features/sensors/hooks/useSensorIssue').useSensorIssue;
    renderHook = require('@testing-library/react-native/pure').renderHook;
    rn = require('react-native');
    rn.NativeModules.BlePlx = {};
    setPlatform('ios', 17);
  });

  afterEach(async () => {
    await manager.disconnectAllSensors();
    manager.stopScan();
    jest.useRealTimers();
  });

  describe('availability without the manager', () => {
    it('reports a build with no Bluetooth module as unavailable', () => {
      delete rn.NativeModules.BlePlx;
      expect(manager.isBleAvailable()).toBe(false);
    });
  });

  describe('the scan', () => {
    it('reads Bluetooth off from the scan error', async () => {
      await scanWithRadioOn();
      mockScanCallback?.(bleError(BleErrorCode.BluetoothPoweredOff), null);

      expect(store.getState().availability).toBe('poweredOff');
      expect(store.getState().scanning).toBe(false);
    });

    it('reads a refusal from the scan error as blocked on iOS, which never asks twice', async () => {
      await scanWithRadioOn();
      mockScanCallback?.(bleError(BleErrorCode.BluetoothUnauthorized), null);

      expect(store.getState().availability).toBe('blocked');
    });

    it('does not start scanning while the adapter reports it is off', async () => {
      const scan = manager.startScan();
      await settle();
      emitAdapter('PoweredOff');
      await scan;

      expect(mockStartDeviceScan).not.toHaveBeenCalled();
      expect(store.getState().availability).toBe('poweredOff');
      expect(store.getState().scanning).toBe(false);
    });

    it('scans once the adapter settles on', async () => {
      const scan = manager.startScan();
      await settle();
      emitAdapter('PoweredOn');
      await scan;

      expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);
      expect(store.getState().availability).toBe('ready');
    });

    it('follows the adapter after the scan, both ways', async () => {
      await scanWithRadioOn();
      emitAdapter('PoweredOff');
      expect(store.getState().availability).toBe('poweredOff');
      emitAdapter('PoweredOn');
      expect(store.getState().availability).toBe('ready');
    });

    it("waits for the athlete's scan to end before it searches for a sensor", async () => {
      await scanWithRadioOn();
      const sensorWatchdog = require('@/features/sensors/lib/sensorWatchdog');
      store.getState().setConnection(SENSOR.id, {
        status: 'connected',
        name: SENSOR.name,
        kinds: SENSOR.kinds,
      });

      sensorWatchdog.seekSensor(SENSOR);
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(1);

      manager.stopScan();
      expect(mockStartDeviceScan).toHaveBeenCalledTimes(2);
    });

    it('ends an empty scan after its window and says it found nothing', async () => {
      jest.useFakeTimers();
      const scan = manager.startScan();
      await settle();
      emitAdapter('PoweredOn');
      await scan;
      expect(store.getState().scanning).toBe(true);
      expect(store.getState().scanFinished).toBe(false);

      jest.advanceTimersByTime(manager.SCAN_WINDOW_MS);

      expect(mockStopDeviceScan).toHaveBeenCalled();
      expect(store.getState().scanning).toBe(false);
      expect(store.getState().scanFinished).toBe(true);
    });
  });

  describe('requestBlePermissions', () => {
    it('asks for the location grant below Android 12 and reports a refusal', async () => {
      setPlatform('android', 30);
      mockRequestLocation.mockResolvedValue({ status: 'denied', canAskAgain: true });

      await expect(manager.requestBlePermissions()).resolves.toBe('denied');
      expect(mockRequestLocation).toHaveBeenCalled();
      expect(store.getState().availability).toBe('unauthorised');
    });

    it('reports a location grant that will not be asked again as blocked', async () => {
      setPlatform('android', 29);
      mockRequestLocation.mockResolvedValue({ status: 'denied', canAskAgain: false });

      await expect(manager.requestBlePermissions()).resolves.toBe('blocked');
      expect(store.getState().availability).toBe('blocked');
    });

    it('reports location services off below Android 12, where a scan finds nothing without them', async () => {
      setPlatform('android', 30);
      mockRequestLocation.mockResolvedValue({ status: 'granted', canAskAgain: true });
      mockLocationServicesOn.mockResolvedValue(false);

      await expect(manager.requestBlePermissions()).resolves.toBe('needsLocation');
      expect(store.getState().availability).toBe('needsLocation');
    });

    it('grants below Android 12 with the location grant and services on', async () => {
      setPlatform('android', 30);
      mockRequestLocation.mockResolvedValue({ status: 'granted', canAskAgain: true });
      mockLocationServicesOn.mockResolvedValue(true);

      await expect(manager.requestBlePermissions()).resolves.toBe('granted');
    });

    it('does not ask for location from Android 12', async () => {
      setPlatform('android', 33);
      androidAnswers(GRANTED, GRANTED);

      await expect(manager.requestBlePermissions()).resolves.toBe('granted');
      expect(mockRequestLocation).not.toHaveBeenCalled();
    });

    it('reports one refused Bluetooth permission as denied', async () => {
      setPlatform('android', 33);
      androidAnswers(GRANTED, DENIED);

      await expect(manager.requestBlePermissions()).resolves.toBe('denied');
      expect(store.getState().availability).toBe('unauthorised');
    });

    it("reports don't ask again as blocked", async () => {
      setPlatform('android', 33);
      androidAnswers(NEVER, DENIED);

      await expect(manager.requestBlePermissions()).resolves.toBe('blocked');
      expect(store.getState().availability).toBe('blocked');
    });

    it('reports a request that throws as denied', async () => {
      setPlatform('android', 33);
      jest
        .spyOn(rn.PermissionsAndroid, 'requestMultiple')
        .mockRejectedValue(new Error('no activity'));

      await expect(manager.requestBlePermissions()).resolves.toBe('denied');
    });

    it('clears a refusal once a later request is granted', async () => {
      setPlatform('android', 33);
      androidAnswers(DENIED, DENIED);
      await manager.requestBlePermissions();
      androidAnswers(GRANTED, GRANTED);
      await manager.requestBlePermissions();

      expect(store.getState().availability).not.toBe('unauthorised');
    });

    it('does not scan after a refusal', async () => {
      setPlatform('android', 33);
      androidAnswers(DENIED, DENIED);

      await manager.startScan();

      expect(mockConstructed).not.toHaveBeenCalled();
      expect(mockStartDeviceScan).not.toHaveBeenCalled();
      expect(store.getState().scanning).toBe(false);
    });
  });

  describe('refreshBleAccess, on the way back from the system settings', () => {
    afterAll(() => {
      jest.restoreAllMocks();
    });

    function androidHolds(held: boolean): void {
      jest.spyOn(rn.PermissionsAndroid, 'check').mockResolvedValue(held);
    }

    it('reads a grant made in the settings without asking', async () => {
      setPlatform('android', 33);
      androidAnswers(NEVER, NEVER);
      await manager.requestBlePermissions();
      expect(store.getState().availability).toBe('blocked');

      androidHolds(true);
      await manager.refreshBleAccess();

      expect(store.getState().availability).not.toBe('blocked');
      expect(rn.PermissionsAndroid.requestMultiple).toHaveBeenCalledTimes(1);
    });

    it('keeps a refusal blocked while it is still refused', async () => {
      setPlatform('android', 33);
      androidAnswers(NEVER, NEVER);
      await manager.requestBlePermissions();

      androidHolds(false);
      await manager.refreshBleAccess();

      expect(store.getState().availability).toBe('blocked');
    });

    it('reads location services turned on below Android 12', async () => {
      setPlatform('android', 30);
      mockRequestLocation.mockResolvedValue({ status: 'granted', canAskAgain: true });
      mockLocationServicesOn.mockResolvedValue(false);
      await manager.requestBlePermissions();
      expect(store.getState().availability).toBe('needsLocation');

      mockReadLocation.mockResolvedValue({ status: 'granted', canAskAgain: true });
      mockLocationServicesOn.mockResolvedValue(true);
      await manager.refreshBleAccess();

      expect(store.getState().availability).not.toBe('needsLocation');
    });

    describe('a grant made during a recording session', () => {
      afterEach(() => {
        mockConnectToDevice.mockReset();
      });

      it('connects a paired sensor the session holds when the grant is read back', async () => {
        setPlatform('android', 33);
        store.setState({ knownSensors: [SENSOR], connections: {} });
        androidAnswers(NEVER, NEVER);
        await manager.requestBlePermissions();
        manager.holdSensors('session');
        mockConnectToDevice.mockReturnValueOnce(new Promise(() => {}));

        androidHolds(true);
        await manager.refreshBleAccess();
        await settle();

        expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
        expect(mockConnectToDevice).toHaveBeenCalledWith(SENSOR.id, expect.anything());
      });

      it('connects nothing when no recording session owns the sensors', async () => {
        setPlatform('android', 33);
        store.setState({ knownSensors: [SENSOR], connections: {} });
        androidAnswers(NEVER, NEVER);
        await manager.requestBlePermissions();

        androidHolds(true);
        await manager.refreshBleAccess();
        await settle();

        expect(mockConnectToDevice).not.toHaveBeenCalled();
      });

      it('leaves out a sensor the session dropped', async () => {
        setPlatform('android', 33);
        store.setState({ knownSensors: [SENSOR], connections: {} });
        androidAnswers(NEVER, NEVER);
        await manager.requestBlePermissions();
        manager.holdSensors('session');
        await manager.dropSensorForSession(SENSOR.id);

        androidHolds(true);
        await manager.refreshBleAccess();
        await settle();

        expect(mockConnectToDevice).not.toHaveBeenCalled();
      });

      it('connects a paired sensor once when the grant comes through the start of the session', async () => {
        setPlatform('android', 33);
        store.setState({ knownSensors: [SENSOR], connections: {} });
        androidAnswers(NEVER, NEVER);
        await manager.requestBlePermissions();
        manager.holdSensors('session');
        mockConnectToDevice.mockReturnValueOnce(new Promise(() => {}));

        androidAnswers(GRANTED, GRANTED);
        await manager.requestBlePermissions();
        await manager.connectKnownSensors();
        await settle();

        expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('a ride with paired sensors and the radio off', () => {
    beforeEach(() => {
      store.setState({ knownSensors: [SENSOR], connections: {} });
    });

    it('says Bluetooth is off rather than reconnecting', async () => {
      mockConnectToDevice.mockRejectedValue(bleError(BleErrorCode.BluetoothPoweredOff));

      await manager.connectKnownSensors();
      await settle();

      const { result, unmount } = await renderHook(() => useSensorIssue());
      expect(result.current).toBe('sensors.issueSummary(sensors.issue.bluetoothOff)');
      await unmount();
    });

    it('does not retry while the radio is off, and reconnects when it comes on', async () => {
      jest.useFakeTimers();
      mockConnectToDevice.mockRejectedValue(bleError(BleErrorCode.BluetoothPoweredOff));

      await manager.connectKnownSensors();
      await settle();
      jest.advanceTimersByTime(5 * 60_000);
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);

      emitAdapter('PoweredOn');
      await settle();
      expect(mockConnectToDevice).toHaveBeenCalledTimes(2);
    });

    it('does not reconnect a sensor forgotten while the radio was off', async () => {
      mockConnectToDevice.mockRejectedValue(bleError(BleErrorCode.BluetoothPoweredOff));

      await manager.connectKnownSensors();
      await settle();
      await manager.disconnectSensor(SENSOR.id);
      emitAdapter('PoweredOn');
      await settle();

      expect(mockConnectToDevice).toHaveBeenCalledTimes(1);
    });

    it('says a permission is needed when the ride starts refused', async () => {
      setPlatform('android', 33);
      androidAnswers(DENIED, DENIED);
      await manager.requestBlePermissions();

      const { result, unmount } = await renderHook(() => useSensorIssue());
      expect(result.current).toBe('sensors.issueSummary(sensors.issue.permission)');
      await unmount();
    });

    it('says nothing about the radio when no sensor is paired', async () => {
      store.setState({ knownSensors: [] });
      const scan = manager.startScan();
      await settle();
      emitAdapter('PoweredOff');
      await scan;

      const { result, unmount } = await renderHook(() => useSensorIssue());
      expect(result.current).toBeNull();
      await unmount();
    });
  });
});

describe('sensorSettingsAvailability', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/features/recording', 1);
    useVariant('expo-location', 1);
    useVariant('react-native-ble-plx', 1);
    useVariant('@/shared/ui', 1);
    useVariant('@/shared/ui/withScreenBoundary', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the Sensors screen constructed the BLE manager while rendering,
   * which raises the iOS Bluetooth prompt on arrival, and a refused permission,
   * Bluetooth off or an empty scan each left the screen saying nothing, or
   * "Searching…" for ever.
   *
   * Expected behaviour: nothing touches the radio until Scan is pressed. A
   * refusal, the radio off and an empty scan each draw a notice with the one
   * action that fixes it, and a grant made in the system settings is read on
   * the way back.
   */

  // The manager keeps the radio and the grant in module state, so every case
  // loads the screen, the manager, React and the renderer fresh, together.

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    mockStateListeners = [];
    appStateListeners = [];
    rn = require('react-native');
    rn.NativeModules.BlePlx = {};
    jest.spyOn(rn.AppState, 'addEventListener').mockImplementation(((
      _type: string,
      listener: (state: string) => void
    ) => {
      appStateListeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    rtl = require('@testing-library/react-native/pure');
    managerSensorSettingsAvailability = require('@/features/sensors/lib/sensorManager');
    setPlatform('ios', 17);
  });

  afterEach(() => {
    rtl.cleanup();
    managerSensorSettingsAvailability.stopScan();
    jest.useRealTimers();
  });

  describe('the Sensors screen', () => {
    it('does not touch the radio until Scan is pressed', async () => {
      await renderScreen();
      expect(mockConstructed).not.toHaveBeenCalled();

      await press('sensor-scan-button');
      expect(mockConstructed).toHaveBeenCalledTimes(1);
    });

    it('offers Open settings for a permission that will not be asked again', async () => {
      setPlatform('android', 33);
      androidAnswersSensorSettingsAvailability('never_ask_again');
      const openSettings = jest.spyOn(rn.Linking, 'openSettings').mockResolvedValue(undefined);
      await renderScreen();

      await press('sensor-scan-button');
      expect(rtl.screen.getByTestId('sensor-availability-blocked')).toBeTruthy();
      expect(rtl.screen.queryByTestId('sensor-scan-button')).toBeNull();
      await press('sensor-availability-action');

      expect(openSettings).toHaveBeenCalled();
    });

    it('reads a grant made in the settings on the way back', async () => {
      setPlatform('android', 33);
      androidAnswersSensorSettingsAvailability('never_ask_again');
      await renderScreen();
      await press('sensor-scan-button');
      expect(rtl.screen.getByTestId('sensor-availability-blocked')).toBeTruthy();

      jest.spyOn(rn.PermissionsAndroid, 'check').mockResolvedValue(true);
      await emitAppState('background');
      await emitAppState('active');

      expect(rtl.screen.queryByTestId('sensor-availability-blocked')).toBeNull();
      expect(rtl.screen.getByTestId('sensor-scan-button')).toBeTruthy();
    });

    it('asks again for a permission refused once', async () => {
      setPlatform('android', 33);
      androidAnswersSensorSettingsAvailability('denied');
      await renderScreen();

      await press('sensor-scan-button');
      expect(rtl.screen.getByTestId('sensor-availability-unauthorised')).toBeTruthy();
      expect(mockStartDeviceScanSensorSettingsAvailability).not.toHaveBeenCalled();

      androidAnswersSensorSettingsAvailability('granted');
      await press('sensor-availability-action');

      expect(rn.PermissionsAndroid.requestMultiple).toHaveBeenCalledTimes(2);
      expect(rtl.screen.queryByTestId('sensor-availability-unauthorised')).toBeNull();
    });

    it('asks the system to turn Bluetooth on when it is off on Android', async () => {
      setPlatform('android', 33);
      androidAnswersSensorSettingsAvailability('granted');
      const sendIntent = jest.spyOn(rn.Linking, 'sendIntent').mockResolvedValue(undefined);
      await renderScreen();

      await press('sensor-scan-button');
      await emitAdapterSensorSettingsAvailability('PoweredOff');
      expect(rtl.screen.getByTestId('sensor-availability-poweredOff')).toBeTruthy();
      expect(rtl.screen.queryByTestId('sensor-scan-button')).toBeNull();
      await press('sensor-availability-action');

      expect(sendIntent).toHaveBeenCalledWith('android.bluetooth.adapter.action.REQUEST_ENABLE');
    });

    it('offers no action for Bluetooth off on iOS, which lets an app do nothing about it', async () => {
      await renderScreen();

      await press('sensor-scan-button');
      await emitAdapterSensorSettingsAvailability('PoweredOff');

      expect(rtl.screen.getByTestId('sensor-availability-poweredOff')).toBeTruthy();
      expect(rtl.screen.queryByTestId('sensor-availability-action')).toBeNull();
    });

    it('brings Scan back once the radio comes on', async () => {
      await renderScreen();

      await press('sensor-scan-button');
      await emitAdapterSensorSettingsAvailability('PoweredOff');
      expect(rtl.screen.getByTestId('sensor-availability-poweredOff')).toBeTruthy();
      await emitAdapterSensorSettingsAvailability('PoweredOn');

      expect(rtl.screen.queryByTestId('sensor-availability-poweredOff')).toBeNull();
      expect(rtl.screen.getByTestId('sensor-scan-button')).toBeTruthy();
    });

    it('ends an empty scan with a notice and Scan again', async () => {
      jest.useFakeTimers();
      await renderScreen();

      await press('sensor-scan-button');
      await emitAdapterSensorSettingsAvailability('PoweredOn');
      await rtl.act(flush);
      expect(mockStartDeviceScanSensorSettingsAvailability).toHaveBeenCalledTimes(1);
      expect(rtl.screen.queryByTestId('sensor-scan-empty')).toBeNull();
      await rtl.act(() => {
        jest.advanceTimersByTime(managerSensorSettingsAvailability.SCAN_WINDOW_MS);
      });

      expect(rtl.screen.getByTestId('sensor-scan-empty')).toBeTruthy();
      await press('sensor-availability-action');
      expect(mockStartDeviceScanSensorSettingsAvailability).toHaveBeenCalledTimes(2);
      expect(rtl.screen.queryByTestId('sensor-scan-empty')).toBeNull();
    });
  });
});
