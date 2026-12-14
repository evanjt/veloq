/**
 * Scenario: a rider starts a GPS recording, taps a tab to look at the feed,
 * then comes back to the recording screen.
 *
 * Expected behaviour: the location watch, the indoor tick and the crash backup
 * belong to the session, not to the screen. Nothing unmounting takes them
 * down; only `stopRecording` or `reset` does.
 */

import { AppState } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import * as Location from 'expo-location';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { installRecordingSession } from '@/features/recording/lib/recordingSession';
import {
  buildRecordingBackup,
  saveRecordingBackup,
} from '@/features/recording/lib/storage/recordingBackup';
import { BACKUP_INTERVAL_MS } from '@/features/recording/lib/constants';
import { useGpsSessionEffect } from '@/features/recording/hooks/useGpsSessionEffect';
import {
  buildAutoPauseDetector,
  resetAutoPause,
  resumeRecordingManually,
} from '@/features/recording/lib/manualPause';
import {
  applyRecordingNotificationAction,
  clearRecordingNotification,
  installRecordingNotificationActions,
  updateRecordingNotification,
} from '@/features/recording/lib/recordingNotification';
import { handleBackgroundLocations } from '@/features/recording/lib/backgroundLocation';
import { pausedSecondsBetween } from '@/features/recording/lib/pausedTime';
import { recording } from '@/theme';
import { sensorSessionPort } from '@/features/sensors/lib/sensorSession';
import { disconnectAllSensors, holdSensors } from '@/features/sensors/lib/sensorManager';

// Each block below sets these in its own beforeEach; the top-level beforeEach
// puts them back to the default, which is the real module where a block did
// not mock it.
jest.mock('@/features/sensors/lib/sensorManager', () => ({
  connectKnownSensors: jest.fn(),
  disconnectAllSensors: jest.fn(),
  holdSensors: jest.fn(),
  holdsSensors: jest.fn(() => true),
  requestBlePermissions: jest.fn(async () => 'granted'),
}));
jest.mock('@/features/sensors/lib/simulatedSensors', () => ({
  startSimulatedSensors: jest.fn(),
  stopSimulatedSensors: jest.fn(),
}));

let mockNotificationMocked = false;
let mockLiveActivityMocked = false;
let mockBuiltBackup: { startTime: number } | null = { startTime: 1 };
let mockLocationPermission = 'granted';
let mockTaskRegistered = false;

const mockControlListeners: ((event: { action: string }) => void)[] = [];

// The notification module, mocked only for the blocks that count its redraws.
// Exports the mock does not list read as undefined, as an explicit mock would.
jest.mock('@/features/recording/lib/recordingNotification', () => {
  const actual = jest.requireActual('@/features/recording/lib/recordingNotification');
  const mocked: Record<string | symbol, unknown> = {
    nameRecordingChannel: jest.fn(),
    installRecordingNotificationActions: jest.fn(() => jest.fn()),
    updateRecordingNotification: jest.fn(),
    clearRecordingNotification: jest.fn(),
    startIndoorRecordingService: jest.fn(() => false),
    stopIndoorRecordingService: jest.fn(),
  };
  return new Proxy(actual, {
    get: (target, key) => (mockNotificationMocked ? mocked[key] : target[key]),
  });
});

// The Live Activity's bridge, so its lock-screen controls can be pressed.
jest.mock('@/features/recording/lib/liveActivity/bridge', () => {
  const actual = jest.requireActual('@/features/recording/lib/liveActivity/bridge');
  const mocked: Record<string | symbol, unknown> = {
    isLiveActivitySupported: () => true,
    startNativeLiveActivity: () => undefined,
    updateNativeLiveActivity: () => undefined,
    endNativeLiveActivity: () => undefined,
    endAllNativeLiveActivities: () => undefined,
    onLiveActivityControl: (listener: (event: { action: string }) => void) => {
      mockControlListeners.push(listener);
      return () => {
        const at = mockControlListeners.indexOf(listener);
        if (at >= 0) mockControlListeners.splice(at, 1);
      };
    },
  };
  return new Proxy(actual, {
    get: (target, key) => (mockLiveActivityMocked ? mocked[key] : target[key]),
  });
});

jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  buildRecordingBackup: jest.fn(() => mockBuiltBackup),
  saveRecordingBackup: jest.fn(),
  loadRecordingBackup: jest.fn(async () => null),
  clearRecordingBackup: jest.fn(),
}));

jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: mockLocationPermission })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  watchPositionAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  hasStartedLocationUpdatesAsync: jest.fn(async () => true),
  stopLocationUpdatesAsync: jest.fn(),
}));

jest.mock('expo-task-manager', () => ({
  ...jest.requireActual('expo-task-manager'),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => mockTaskRegistered),
}));

const defaultPreferences = useRecordingPreferences.getState();

beforeEach(() => {
  mockNotificationMocked = false;
  mockLiveActivityMocked = false;
  mockBuiltBackup = { startTime: 1 };
  mockLocationPermission = 'granted';
  mockTaskRegistered = false;
  (Location.watchPositionAsync as jest.Mock).mockReset();
  (Location.startLocationUpdatesAsync as jest.Mock).mockReset();
  (Location.stopLocationUpdatesAsync as jest.Mock).mockReset();
  useRecordingPreferences.setState(defaultPreferences, true);
});

describe('recordingSession', () => {
  const watchRemove = jest.fn();
  let onFix: ((location: unknown) => void) | null = null;

  function fixAt(secondsIn: number, metresNorth: number) {
    return {
      coords: {
        latitude: 47.5 + metresNorth / 111_320,
        longitude: 8.5,
        altitude: 400,
        accuracy: 5,
        speed: null,
        heading: null,
      },
      timestamp: 1_700_000_000_000 + secondsIn * 1000,
    };
  }

  // The watch is started from an async path, and the timers are fake, so drain
  // the microtask queue rather than waiting on one.
  async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  let uninstall: () => void;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.setSystemTime(1_700_000_000_000);
    (Location.watchPositionAsync as jest.Mock).mockImplementation(
      async (_options: unknown, callback: (location: unknown) => void) => {
        onFix = callback;
        return { remove: watchRemove };
      }
    );
    useRecordingStore.getState().reset();
    useRecordingLiveStore.getState().reset();
    uninstall = installRecordingSession();
  });

  afterEach(() => {
    uninstall();
    jest.useRealTimers();
  });

  it('starts the location watch on startRecording and stops it on stopRecording', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(Location.watchPositionAsync).toHaveBeenCalledTimes(1);

    useRecordingStore.getState().stopRecording();
    await settle();
    expect(watchRemove).toHaveBeenCalledTimes(1);
  });

  it('does not start a live session for a manual entry', async () => {
    useRecordingStore.getState().startRecording('Yoga', 'manual');
    await settle();
    expect(saveRecordingBackup).not.toHaveBeenCalled();
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
  });

  it('stops the watch on reset', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();

    useRecordingStore.getState().reset();
    await settle();
    expect(watchRemove).toHaveBeenCalledTimes(1);
  });

  it('keeps one watch when startRecording is called twice', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    useRecordingStore.getState().startRecording('Run', 'gps');
    await settle();

    expect(Location.watchPositionAsync).toHaveBeenCalledTimes(1);
    expect(watchRemove).not.toHaveBeenCalled();
  });

  it('records fixes and publishes them to the live store', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();

    onFix?.(fixAt(0, 0));
    onFix?.(fixAt(1, 10));

    expect(useRecordingStore.getState().streams.latlng).toHaveLength(2);
    expect(useRecordingLiveStore.getState().accuracy).toBe(5);
    expect(useRecordingLiveStore.getState().lastFixAt).not.toBeNull();
  });

  it('records a fix whose altitude iOS marked invalid as missing', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();

    // Core Location reports an invalid altitude as a number with a negative
    // vertical accuracy, not as null.
    const first = fixAt(0, 0);
    Object.assign(first.coords, { altitude: 0, altitudeAccuracy: -1 });
    onFix?.(first);
    onFix?.({ ...fixAt(1, 10), coords: { ...fixAt(1, 10).coords, altitude: 450 } });
    onFix?.({ ...fixAt(2, 20), coords: { ...fixAt(2, 20).coords, altitude: 454 } });
    onFix?.({ ...fixAt(3, 30), coords: { ...fixAt(3, 30).coords, altitude: 458 } });

    const { streams, totals } = useRecordingStore.getState();
    expect(streams.altitude).toEqual([NaN, 450, 454, 458]);
    expect(totals.elevationGain).toBe(4);
  });

  it('drops fixes worse than the accuracy threshold but still shows them', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();

    const coarse = fixAt(0, 0);
    coarse.coords.accuracy = 500;
    onFix?.(coarse);

    expect(useRecordingStore.getState().streams.latlng).toHaveLength(0);
    expect(useRecordingLiveStore.getState().accuracy).toBe(500);
  });

  it('ticks indoor samples instead of watching location for an indoor mode', async () => {
    useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
    await settle();

    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    jest.advanceTimersByTime(3000);
    expect(useRecordingStore.getState().streams.time.length).toBeGreaterThanOrEqual(2);

    useRecordingStore.getState().stopRecording();
    const settled = useRecordingStore.getState().streams.time.length;
    jest.advanceTimersByTime(3000);
    expect(useRecordingStore.getState().streams.time).toHaveLength(settled);
  });

  it('switches from the indoor sampler to the location watch when the sport becomes outdoor', async () => {
    useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
    await settle();
    jest.advanceTimersByTime(2000);
    const indoorSamples = useRecordingStore.getState().streams.time.length;
    expect(indoorSamples).toBeGreaterThanOrEqual(1);
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();

    useRecordingStore.getState().changeActivityType('Ride');
    await settle();

    expect(useRecordingStore.getState().mode).toBe('gps');
    expect(Location.watchPositionAsync).toHaveBeenCalledTimes(1);

    const timeBefore = useRecordingStore.getState().streams.time.length;
    jest.advanceTimersByTime(3000);
    expect(useRecordingStore.getState().streams.time).toHaveLength(timeBefore);

    const first = fixAt(0, 0);
    onFix?.({ ...first, timestamp: Date.now() + 1000 });
    const { streams } = useRecordingStore.getState();
    expect(streams.time).toHaveLength(timeBefore + 1);
    expect(streams.latlng).toHaveLength(streams.time.length);
    expect(streams.latlng[0]).toEqual([0, 0]);
    expect(streams.latlng[streams.latlng.length - 1][0]).toBeCloseTo(47.5, 3);
  });

  it('switches from the location watch to the indoor sampler and keeps the track so far', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    const now = Date.now();
    onFix?.({ ...fixAt(0, 0), timestamp: now + 1000 });
    onFix?.({ ...fixAt(0, 5), timestamp: now + 2000 });
    expect(useRecordingStore.getState().streams.latlng).toHaveLength(2);

    useRecordingStore.getState().changeActivityType('VirtualRide');
    await settle();

    expect(useRecordingStore.getState().mode).toBe('indoor');
    expect(watchRemove).toHaveBeenCalledTimes(1);
    expect(useRecordingStore.getState().streams.latlng).toHaveLength(2);

    jest.advanceTimersByTime(3000);
    const { streams } = useRecordingStore.getState();
    expect(streams.time.length).toBeGreaterThan(2);
    expect(streams.latlng).toHaveLength(2);
  });

  it('keeps a started gps ride on gps when the sport changes to one entered by hand', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().changeActivityType('Other');

    expect(useRecordingStore.getState().mode).toBe('gps');
    expect(useRecordingStore.getState().activityType).toBe('Other');
  });

  vaultIt(
    'keeps a started indoor session on indoor when the sport changes to one entered by hand',
    () => {
      useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
      useRecordingStore.getState().changeActivityType('WeightTraining');

      expect(useRecordingStore.getState().mode).toBe('indoor');
      expect(useRecordingStore.getState().activityType).toBe('WeightTraining');
    }
  );

  it('keeps the watch and the backups running when the sport changes to one entered by hand', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    (saveRecordingBackup as jest.Mock).mockClear();

    useRecordingStore.getState().changeActivityType('Workout');
    await settle();

    expect(watchRemove).not.toHaveBeenCalled();
    jest.advanceTimersByTime(BACKUP_INTERVAL_MS * 2);
    expect(saveRecordingBackup).toHaveBeenCalledTimes(2);

    useRecordingStore.getState().changeActivityType('Run');
    await settle();
    expect(useRecordingStore.getState().mode).toBe('gps');
    expect(Location.watchPositionAsync).toHaveBeenCalledTimes(1);
  });

  vaultIt('does not set a mode on a sport change before the ride has started', () => {
    useRecordingStore.getState().changeActivityType('Run');
    expect(useRecordingStore.getState().mode).toBeNull();
  });

  it('writes a crash backup on start and on the interval, and stops on reset', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(saveRecordingBackup).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(BACKUP_INTERVAL_MS * 2);
    expect(saveRecordingBackup).toHaveBeenCalledTimes(3);

    useRecordingStore.getState().reset();
    await settle();
    (saveRecordingBackup as jest.Mock).mockClear();
    jest.advanceTimersByTime(BACKUP_INTERVAL_MS * 2);
    expect(saveRecordingBackup).not.toHaveBeenCalled();
  });

  it('keeps the watch running when the recording screen unmounts', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();

    const { unmount } = await renderHook(() =>
      useGpsSessionEffect({
        mode: 'gps',
        status: 'recording',
        hasPermission: true,
        precision: 'precise',
        requestPermission: async () => true,
        upgradePrecision: async () => {},
        setGpsWarning: () => {},
      })
    );
    await settle();
    await unmount();
    await settle();

    expect(watchRemove).not.toHaveBeenCalled();
    expect(useRecordingStore.getState().status).toBe('recording');

    onFix?.(fixAt(0, 0));
    expect(useRecordingStore.getState().streams.latlng).toHaveLength(1);
  });

  vaultIt('does nothing for a session that never started', async () => {
    jest.advanceTimersByTime(BACKUP_INTERVAL_MS * 2);
    expect(Location.watchPositionAsync).not.toHaveBeenCalled();
    expect(saveRecordingBackup).not.toHaveBeenCalled();
  });
});

/**
 * Scenario: a ride auto-pauses at a traffic light, then the rider sets off again.
 *
 * Expected behaviour: the detector keeps seeing speed while paused, because raw
 * location fixes are published whether or not the point is recorded, so the
 * resume branch fires. Driving it from `streams.speed` could never resume: the
 * stream stops growing the moment `addGpsPoint` starts refusing. The session
 * owns the detector, so this holds with no recording screen mounted.
 */

const FIX_EPOCH = 1_700_000_000_000;

function pressLiveActivity(action: string): void {
  for (const listener of [...mockControlListeners]) listener({ action });
}

describe('recordingSession auto-pause', () => {
  function fixAt(secondsIn: number, metresNorth: number) {
    return {
      latitude: 47.5 + metresNorth / 111_320,
      longitude: 8.5,
      altitude: 400,
      accuracy: 5,
      speed: null,
      heading: null,
      timestamp: FIX_EPOCH + secondsIn * 1000,
    };
  }

  // One fix per second, moving north from a fixed origin at the given speed.
  function pushFix(secondsIn: number, metresNorth: number) {
    useRecordingStore.getState().setRawLocationFix(fixAt(secondsIn, metresNorth));
  }

  // A fix handled the way a location batch handles it: published raw, then
  // recorded if auto-pause left the ride recording.
  function recordFix(secondsIn: number, metresNorth: number) {
    const fix = fixAt(secondsIn, metresNorth);
    useRecordingStore.getState().setRawLocationFix(fix);
    if (useRecordingStore.getState().status === 'recording') {
      useRecordingStore.getState().addGpsPoint(fix);
    }
  }

  let uninstall: () => void;

  beforeEach(() => {
    mockLiveActivityMocked = true;
    mockBuiltBackup = null;
    jest.useFakeTimers({
      now: FIX_EPOCH,
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    useRecordingStore.getState().reset();
    useRecordingLiveStore.getState().reset();
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      autoPauseThresholds: { cycling: 3.6 }, // 1 m/s
      autoPauseDurationMs: 5000,
    });
    uninstall = installRecordingSession();
  });

  afterEach(() => {
    uninstall();
    jest.useRealTimers();
  });

  it('pauses after the stationary duration and resumes when moving again', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');

    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
    expect(useRecordingLiveStore.getState().autoPaused).toBe(false);

    // Stationary: same position, so derived speed is 0.
    for (let second = 4; second <= 10; second++) pushFix(second, metres);
    expect(useRecordingStore.getState().status).toBe('paused');
    expect(useRecordingLiveStore.getState().autoPaused).toBe(true);

    // Rolling again, well above the resume hysteresis.
    for (let second = 11; second <= 13; second++) pushFix(second, (metres += 10));

    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
  });

  it('publishes raw speed while paused, when addGpsPoint refuses the point', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    pushFix(0, 0);
    useRecordingStore.getState().pauseRecording();

    pushFix(1, 10);

    expect(useRecordingStore.getState().streams.speed).toHaveLength(0);
    expect(useRecordingStore.getState().rawSpeed?.value).toBeCloseTo(10, 1);
  });

  it('does not auto-resume a pause the rider took', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    pushFix(0, 0);
    useRecordingStore.getState().pauseRecording();
    resetAutoPause();

    for (let second = 1; second <= 5; second++) pushFix(second, second * 10);

    expect(useRecordingStore.getState().status).toBe('paused');
  });

  it('leaves the session alone once it has stopped', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
    useRecordingStore.getState().stopRecording();

    for (let second = 4; second <= 12; second++) pushFix(second, metres);

    expect(useRecordingStore.getState().status).toBe('stopped');
  });

  it('writes the backup at an auto-pause with the pause reason', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
    (buildRecordingBackup as jest.Mock).mockClear();
    for (let second = 4; second <= 10; second++) pushFix(second, metres);

    const written = (buildRecordingBackup as jest.Mock).mock.calls.map(([state]) => state);
    expect(written.at(-1)).toMatchObject({ status: 'paused', autoPaused: true });
  });

  it('still resumes an auto-pause after a preference changes mid-stop', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
    for (let second = 4; second <= 10; second++) pushFix(second, metres);
    expect(useRecordingLiveStore.getState().autoPaused).toBe(true);

    useRecordingPreferences.setState({ autoPauseDurationMs: 4000 });
    for (let second = 11; second <= 13; second++) pushFix(second, (metres += 10));

    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
  });

  it('hands an auto-pause to the rider when auto-pause is turned off, and Resume ends it', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
    for (let second = 4; second <= 10; second++) pushFix(second, metres);
    expect(useRecordingLiveStore.getState().autoPaused).toBe(true);

    useRecordingPreferences.setState({ autoPauseEnabled: false });

    expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
    expect(useRecordingStore.getState().status).toBe('paused');

    resumeRecordingManually();
    recordFix(11, (metres += 10));
    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingStore.getState().streams.time.length).toBeGreaterThan(0);
  });

  it("takes the new sport's threshold when the sport changes mid-ride", () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    let metres = 0;
    for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));

    useRecordingStore.getState().changeActivityType('OpenWaterSwim');
    for (let second = 4; second <= 14; second++) pushFix(second, (metres += 0.5));

    expect(useRecordingStore.getState().status).toBe('recording');
  });

  it('keeps that the ride has moved when a data field is picked at a stop', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(FIX_EPOCH);
    useRecordingStore.getState().startRecording('Ride', 'gps');
    now.mockReturnValue(FIX_EPOCH + 10_000);
    let metres = 0;
    for (let second = 0; second <= 3; second++) recordFix(second, (metres += 10));
    for (let second = 4; second <= 5; second++) recordFix(second, metres);

    useRecordingPreferences.getState().setSlotField('gps', 1, 'cadence');
    for (let second = 6; second <= 10; second++) recordFix(second, metres);
    now.mockRestore();

    expect(useRecordingStore.getState().status).toBe('paused');
    expect(useRecordingStore.getState()._pauseStart).toBe(FIX_EPOCH + 4_000);
  });

  it('resumes a ride the session starts on while auto-paused', () => {
    uninstall();
    useRecordingStore.setState({
      activityType: 'Ride',
      mode: 'gps',
      status: 'paused',
      startTime: 1_700_000_000_000,
      _pauseStart: 1_700_000_000_000,
    });
    useRecordingLiveStore.getState().setAutoPaused(true);
    uninstall = installRecordingSession();

    let metres = 0;
    for (let second = 1; second <= 3; second++) pushFix(second, (metres += 10));

    expect(useRecordingStore.getState().status).toBe('recording');
    expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
  });

  describe.each([
    ['the notification', (action: 'pause' | 'resume') => applyRecordingNotificationAction(action)],
    ['the Live Activity', async (action: 'pause' | 'resume') => pressLiveActivity(action)],
  ])('pause and resume from %s', (_surface, press) => {
    function autoPauseAtALight(): number {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      let metres = 0;
      for (let second = 0; second <= 3; second++) pushFix(second, (metres += 10));
      for (let second = 4; second <= 10; second++) pushFix(second, metres);
      expect(useRecordingStore.getState().status).toBe('paused');
      expect(useRecordingLiveStore.getState().autoPaused).toBe(true);
      return metres;
    }

    it('clears the auto-paused flag on a resume by hand', async () => {
      let metres = autoPauseAtALight();

      await press('resume');
      for (let second = 11; second <= 13; second++) pushFix(second, (metres += 10));

      expect(useRecordingStore.getState().status).toBe('recording');
      expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
    });

    it('never auto-resumes a later pause taken by hand', async () => {
      let metres = autoPauseAtALight();
      await press('resume');
      for (let second = 11; second <= 13; second++) pushFix(second, (metres += 10));

      // A café stop, paused by hand, then standing still long enough to latch
      // the detector and walking around inside above the resume threshold.
      await press('pause');
      for (let second = 14; second <= 20; second++) pushFix(second, metres);
      for (let second = 21; second <= 25; second++) pushFix(second, (metres += 3));

      expect(useRecordingStore.getState().status).toBe('paused');
      expect(useRecordingLiveStore.getState().autoPaused).toBe(false);
    });
  });

  describe('the foreground watch', () => {
    it('records the fix that resumes an auto-pause as the first sample after the pause', async () => {
      let onFix: (location: unknown) => void = () => undefined;
      (Location.watchPositionAsync as jest.Mock).mockImplementation(
        async (_options: unknown, callback: (location: unknown) => void) => {
          onFix = callback;
          return { remove: jest.fn() };
        }
      );
      const now = jest.spyOn(Date, 'now').mockReturnValue(FIX_EPOCH);
      useRecordingStore.getState().startRecording('Ride', 'gps');
      now.mockRestore();
      for (let i = 0; i < 20; i++) await Promise.resolve();

      const deliver = (second: number, metres: number) => {
        const fix = fixAt(second, metres);
        const { timestamp, ...coords } = fix;
        onFix({ coords, timestamp });
      };
      let metres = 0;
      for (let second = 0; second <= 3; second++) deliver(second, (metres += 10));
      for (let second = 4; second <= 10; second++) deliver(second, metres);
      expect(useRecordingStore.getState().status).toBe('paused');
      deliver(11, (metres += 10));
      deliver(12, (metres += 10));

      expect(useRecordingStore.getState().status).toBe('recording');
      const { time } = useRecordingStore.getState().streams;
      expect(time.slice(-2)).toEqual([11, 12]);
    });
  });

  describe('the GPS watch under each preset', () => {
    vaultIt.each(['high', 'balanced', 'batterySaver'] as const)(
      'asks for a fix at every interval under the %s preset, so a standing receiver keeps delivering and a stop can be paused',
      async (mode) => {
        useRecordingPreferences.setState({ gpsAccuracyMode: mode });
        (Location.watchPositionAsync as jest.Mock).mockClear();
        (Location.startLocationUpdatesAsync as jest.Mock).mockClear();

        useRecordingStore.getState().startRecording('Ride', 'gps');
        for (let i = 0; i < 20; i++) await Promise.resolve();

        expect(Location.watchPositionAsync).toHaveBeenCalledWith(
          expect.objectContaining({ distanceInterval: 0 }),
          expect.any(Function)
        );
        expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ distanceInterval: 0 })
        );
      }
    );
  });

  describe('a batch handled after its fixes were taken', () => {
    let now: jest.SpyInstance<number, []>;

    function startAt(secondsIn: number): void {
      now.mockReturnValue(FIX_EPOCH + secondsIn * 1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');
    }

    beforeEach(() => {
      now = jest.spyOn(Date, 'now');
    });

    afterEach(() => now.mockRestore());

    it('stamps the pause and resume at the fixes, not at the time the batch lands', () => {
      startAt(0);
      now.mockReturnValue(FIX_EPOCH + 20_000);

      let metres = 0;
      for (let second = 0; second <= 3; second++) recordFix(second, (metres += 10));
      for (let second = 4; second <= 10; second++) recordFix(second, metres);
      for (let second = 11; second <= 13; second++) recordFix(second, (metres += 10));

      const { status, pauseIntervals, pausedDuration } = useRecordingStore.getState();
      expect(status).toBe('recording');
      expect(pauseIntervals).toEqual([{ start: 4, end: 11 }]);
      expect(pausedDuration).toBe(7000);
    });

    it('keeps ridden points out of a pause a late batch resumes', () => {
      startAt(0);
      let metres = 0;
      for (let second = 0; second <= 3; second++) {
        now.mockReturnValue(FIX_EPOCH + second * 1000);
        recordFix(second, (metres += 10));
      }
      for (let second = 4; second <= 100; second++) {
        now.mockReturnValue(FIX_EPOCH + second * 1000);
        recordFix(second, metres);
      }
      expect(useRecordingStore.getState().status).toBe('paused');

      // Fixes from 101 to 110 s, the rider setting off at 102 s, arrive at 120 s.
      now.mockReturnValue(FIX_EPOCH + 120_000);
      recordFix(101, metres);
      for (let second = 102; second <= 110; second++) recordFix(second, (metres += 10));

      const { pauseIntervals, streams } = useRecordingStore.getState();
      expect(pauseIntervals).toEqual([{ start: 4, end: 102 }]);
      const ridden = streams.time.filter((t) => t >= 102);
      expect(ridden).toEqual([102, 103, 104, 105, 106, 107, 108, 109, 110]);
      for (const t of ridden) expect(pausedSecondsBetween(pauseIntervals, t, t + 1)).toBe(0);
    });

    it('never opens a pause before the previous one closed', () => {
      startAt(0);
      now.mockReturnValue(FIX_EPOCH + 3_000);
      let metres = 0;
      for (let second = 0; second <= 3; second++) recordFix(second, (metres += 10));

      // A pause by hand at 3 s and a resume by hand at 30 s, then a batch whose
      // stop began at 5 s, inside that manual pause, lands at 40 s. The rider moves
      // at 4 s, since a reset ride cannot auto-pause before it has moved again.
      useRecordingStore.getState().pauseRecording();
      now.mockReturnValue(FIX_EPOCH + 30_000);
      resetAutoPause();
      useRecordingStore.getState().resumeRecording();
      now.mockReturnValue(FIX_EPOCH + 40_000);
      pushFix(4, (metres += 10));
      for (let second = 5; second <= 35; second++) pushFix(second, metres);

      const { status, pauseIntervals } = useRecordingStore.getState();
      expect(status).toBe('paused');
      const open = useRecordingStore.getState()._pauseStart;
      expect(pauseIntervals).toEqual([{ start: 3, end: 30 }]);
      expect(open).toBe(FIX_EPOCH + 30_000);
    });

    it('never stamps a pause or resume after the time it is handled', () => {
      startAt(0);
      now.mockReturnValue(FIX_EPOCH + 3_000);
      let metres = 0;
      for (let second = 0; second <= 3; second++) recordFix(second, (metres += 10));
      // A device clock that runs ahead puts fixes in the future.
      now.mockReturnValue(FIX_EPOCH + 5_000);
      for (let second = 4; second <= 10; second++) recordFix(second, metres);
      expect(useRecordingStore.getState()._pauseStart).toBe(FIX_EPOCH + 4_000);
      now.mockReturnValue(FIX_EPOCH + 6_000);
      for (let second = 11; second <= 13; second++) recordFix(second, (metres += 10));

      expect(useRecordingStore.getState().pauseIntervals).toEqual([{ start: 4, end: 6 }]);
    });
  });
});

describe('auto-pause detector defaults', () => {
  it('falls back to the walking default when a stored preference omits it', () => {
    useRecordingStore.getState().reset();
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      autoPauseThresholds: { cycling: 2 },
      autoPauseDurationMs: 0,
    });
    useRecordingStore.getState().startRecording('Walk', 'gps');
    const detector = buildAutoPauseDetector();
    // 0.3 m/s is 1.08 km/h: above walking's 0.5 km/h, under a 2 km/h fallback.
    detector.update(1, 0);
    const verdicts = [detector.update(0.3, 1000), detector.update(0.3, 2000)];
    expect(verdicts).toEqual([null, null]);
  });

  it.each([
    ['OpenWaterSwim', 0.5],
    ['Snowshoe', 0.42],
    ['Kayaking', 0.5],
  ] as const)('does not pause a %s moving at %s m/s', (type, speed) => {
    useRecordingStore.getState().reset();
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      autoPauseThresholds: { cycling: 2, running: 1, walking: 0.5 },
      autoPauseDurationMs: 0,
    });
    useRecordingStore.getState().startRecording(type, 'gps');
    const detector = buildAutoPauseDetector();
    detector.update(2, 0);
    const verdicts = [detector.update(speed, 1000), detector.update(speed, 2000)];
    expect(verdicts).toEqual([null, null]);
  });

  it('still pauses a ride moving at 1.5 km/h', () => {
    useRecordingStore.getState().reset();
    useRecordingPreferences.setState({
      autoPauseEnabled: true,
      autoPauseThresholds: { cycling: 2, running: 1, walking: 0.5 },
      autoPauseDurationMs: 0,
    });
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const detector = buildAutoPauseDetector();
    detector.update(5, 0);
    const verdicts = [detector.update(1.5 / 3.6, 1000), detector.update(1.5 / 3.6, 2000)];
    expect(verdicts).toContain('pause');
  });
});

/**
 * Scenario: a rider starts a GPS recording and then leaves the app.
 *
 * Expected behaviour: Android 12 forbids an app that is already in the
 * background from starting a foreground service, so the service is armed while
 * the recording screen still holds the foreground. Backgrounding then only
 * swaps which watch consumes the fixes, and a start that fails anyway is told
 * to the rider rather than logged and dropped.
 */
describe('the recording session and the foreground service', () => {
  async function settle(): Promise<void> {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }

  let uninstall: () => void;
  let appStateListener: ((state: string) => void) | null = null;

  beforeEach(() => {
    jest.clearAllMocks();
    mockNotificationMocked = true;
    mockTaskRegistered = true;
    (Location.watchPositionAsync as jest.Mock).mockImplementation(async () => ({
      remove: jest.fn(),
    }));
    (Location.startLocationUpdatesAsync as jest.Mock).mockImplementation(async () => undefined);
    (Location.stopLocationUpdatesAsync as jest.Mock).mockImplementation(async () => undefined);
    appStateListener = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _event: string,
      listener: (state: string) => void
    ) => {
      appStateListener = listener;
      return { remove: jest.fn() };
    }) as never);
    useRecordingStore.getState().reset();
    useRecordingLiveStore.getState().reset();
    uninstall = installRecordingSession();
  });

  afterEach(() => {
    uninstall();
    useRecordingStore.getState().reset();
    jest.restoreAllMocks();
  });

  it('arms the service while the recording screen still holds the foreground', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  vaultIt('tints the service notification in the recording tone', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        foregroundService: expect.objectContaining({ notificationColor: recording.light }),
      })
    );
  });

  /**
   * The bug: asking on the transition is asking from the background, which is
   * exactly what Android refuses.
   */
  it('does not ask again on the way out', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    (Location.startLocationUpdatesAsync as jest.Mock).mockClear();
    appStateListener?.('background');
    await settle();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('keeps the service through a return to the foreground', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    appStateListener?.('background');
    await settle();
    (Location.stopLocationUpdatesAsync as jest.Mock).mockClear();
    appStateListener?.('active');
    await settle();
    expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('lets the service go when the ride ends', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    useRecordingStore.getState().stopRecording();
    await settle();
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
  });

  it('never asks for one in indoor mode', async () => {
    useRecordingStore.getState().startRecording('Ride', 'indoor');
    await settle();
    expect(Location.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('tells the rider when the service is refused anyway', async () => {
    (Location.startLocationUpdatesAsync as jest.Mock).mockRejectedValueOnce(
      new Error('Foreground service cannot be started when the application is in the background')
    );
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(useRecordingLiveStore.getState().backgroundTrackingFailed).toBe(true);
  });

  it('still starts the service when the foreground watch is refused', async () => {
    (Location.watchPositionAsync as jest.Mock).mockRejectedValueOnce(
      new Error('LocationSettingsUnsatisfiedException')
    );
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(Location.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  vaultIt('says nothing when the service starts', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    await settle();
    expect(useRecordingLiveStore.getState().backgroundTrackingFailed).toBe(false);
  });
});

/**
 * Scenario: the rider leaves the app while a GPS recording runs, and every fix
 * from then on arrives in the background.
 *
 * Expected behaviour: the session owns the notification the way it owns the
 * watch and the backups. It installs the buttons when the ride starts, redraws
 * on a pause, a lap and each background batch, and lets it go when the ride
 * ends.
 */
vaultDescribe('the recording session and its notification', () => {
  function fix(secondsIn: number) {
    return {
      coords: {
        latitude: 47.5 + secondsIn / 111_320,
        longitude: 8.5,
        altitude: 400,
        accuracy: 5,
        speed: null,
        heading: null,
      },
      timestamp: Date.now() + secondsIn * 1000,
    };
  }

  let uninstall: () => void;

  beforeEach(() => {
    mockNotificationMocked = true;
    mockLocationPermission = 'denied';
    useRecordingStore.getState().reset();
    uninstall = installRecordingSession();
    // Installing reaps an orphaned notification, so the counts below are taken
    // from the ride and not from the launch.
    jest.clearAllMocks();
  });

  afterEach(() => {
    uninstall();
    useRecordingStore.getState().reset();
  });

  it('installs the buttons when the ride starts', () => {
    expect(installRecordingNotificationActions).not.toHaveBeenCalled();
    useRecordingStore.getState().startRecording('Ride', 'gps');
    expect(installRecordingNotificationActions).toHaveBeenCalledTimes(1);
  });

  it('redraws on a pause and on a resume', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    (updateRecordingNotification as jest.Mock).mockClear();
    useRecordingStore.getState().pauseRecording();
    expect(updateRecordingNotification).toHaveBeenCalledTimes(1);
    useRecordingStore.getState().resumeRecording();
    expect(updateRecordingNotification).toHaveBeenCalledTimes(2);
  });

  it('redraws on a lap', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().addGpsPoint({ ...fix(1).coords, timestamp: fix(1).timestamp });
    (updateRecordingNotification as jest.Mock).mockClear();
    useRecordingStore.getState().addLap();
    expect(updateRecordingNotification).toHaveBeenCalledTimes(1);
  });

  it('redraws on a background batch, which is all that happens out there', async () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    (updateRecordingNotification as jest.Mock).mockClear();
    await handleBackgroundLocations([fix(1), fix(2)] as never);
    expect(updateRecordingNotification).toHaveBeenCalledTimes(1);
  });

  it('draws nothing for a batch that arrives with no session', async () => {
    await handleBackgroundLocations([fix(1)] as never);
    expect(updateRecordingNotification).not.toHaveBeenCalled();
  });

  it('lets the notification go when the ride ends', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    expect(clearRecordingNotification).not.toHaveBeenCalled();
    useRecordingStore.getState().stopRecording();
    expect(clearRecordingNotification).toHaveBeenCalledTimes(1);
  });
});

describe('the recording session and the paired sensors', () => {
  let uninstall: () => void;

  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.getState().reset();
    useRecordingLiveStore.getState().reset();
    uninstall = installRecordingSession(sensorSessionPort);
  });

  afterEach(() => uninstall());

  it('holds the sensors as the ride starts and disconnects them once as it ends, with no screen', () => {
    useRecordingStore.getState().startRecording('Ride', 'indoor');
    expect(holdSensors).toHaveBeenCalledTimes(1);
    expect(holdSensors).toHaveBeenCalledWith('session');
    expect(disconnectAllSensors).not.toHaveBeenCalled();

    useRecordingStore.getState().reset();
    expect(disconnectAllSensors).toHaveBeenCalledTimes(1);
  });

  it('keeps the sensors through a pause and a resume', () => {
    useRecordingStore.getState().startRecording('Ride', 'indoor');
    useRecordingStore.getState().pauseRecording();
    useRecordingStore.getState().resumeRecording();
    expect(holdSensors).toHaveBeenCalledTimes(1);
    expect(disconnectAllSensors).not.toHaveBeenCalled();
    useRecordingStore.getState().reset();
  });

  it('takes no sensors for a session it was not given a port for', () => {
    uninstall();
    uninstall = installRecordingSession();
    useRecordingStore.getState().startRecording('Ride', 'indoor');
    useRecordingStore.getState().reset();
    expect(holdSensors).not.toHaveBeenCalled();
    expect(disconnectAllSensors).not.toHaveBeenCalled();
  });
});
