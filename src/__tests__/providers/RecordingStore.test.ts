import { buildStreamPrefixes, windowGain } from '@/features/recording/lib/streamPrefixes';
import { useRecordingStore, streamTotals } from '@/features/recording/stores/RecordingStore';
import { elevationOver } from '@/features/recording/lib/elevationChange';
import type { RecordingGpsPoint } from '@/types';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import {
  installRecordingSession,
  ensureLocationWatch,
} from '@/features/recording/lib/recordingSession';
import {
  refreshLiveActivity,
  beginLiveActivity,
  finishLiveActivity,
} from '@/features/recording/lib/liveActivity/controller';
import { composeRouteOutline, ROUTE_OUTLINE_MAX_POINTS } from '@/shared/geo/routePreview';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => {}),
  removeSetting: jest.fn(async () => {}),
}));
jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: jest.fn(() => mockNative),
}));
jest.mock('@/features/recording/lib/recordingNotification', () => ({
  nameRecordingChannel: jest.fn(),
  installRecordingNotificationActions: jest.fn(() => jest.fn()),
  updateRecordingNotification: jest.fn(),
  clearRecordingNotification: jest.fn(),
}));
jest.mock('@/features/recording/lib/storage/recordingBackup', () => ({
  buildRecordingBackup: jest.fn(() => ({ startTime: 1 })),
  saveRecordingBackup: jest.fn(),
  clearRecordingBackup: jest.fn(),
}));
jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
  hasStartedLocationUpdatesAsync: jest.fn(async () => true),
}));
jest.mock('expo-task-manager', () => ({
  ...jest.requireActual('expo-task-manager'),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => true),
}));

const EMPTY = {
  time: [],
  latlng: [],
  altitude: [],
  heartrate: [],
  power: [],
  cadence: [],
  speed: [],
  distance: [],
};

function resetStore() {
  useRecordingStore.getState().reset();
}

describe('RecordingStore', () => {
  beforeEach(() => {
    resetStore();
    jest.restoreAllMocks();
  });

  describe('initial state', () => {
    it('starts with idle status and empty streams', () => {
      const state = useRecordingStore.getState();
      expect(state.status).toBe('idle');
      expect(state.activityType).toBeNull();
      expect(state.mode).toBeNull();
      expect(state.startTime).toBeNull();
      expect(state.pausedDuration).toBe(0);
      expect(state.streams.time).toEqual([]);
      expect(state.streams.latlng).toEqual([]);
      expect(state.streams.altitude).toEqual([]);
      expect(state.streams.heartrate).toEqual([]);
      expect(state.streams.power).toEqual([]);
      expect(state.streams.cadence).toEqual([]);
      expect(state.streams.speed).toEqual([]);
      expect(state.streams.distance).toEqual([]);
      expect(state.laps).toEqual([]);
      expect(state._pauseStart).toBeNull();
    });
  });

  describe('startRecording()', () => {
    it('transitions to recording with startTime and initialised streams', () => {
      const before = Date.now();
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const after = Date.now();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('recording');
      expect(state.activityType).toBe('Ride');
      expect(state.mode).toBe('gps');
      expect(state.startTime).toBeGreaterThanOrEqual(before);
      expect(state.startTime).toBeLessThanOrEqual(after);
      expect(state.pausedDuration).toBe(0);
      expect(state.streams.time).toEqual([]);
      expect(state.laps).toEqual([]);
      expect(state._pauseStart).toBeNull();
    });

    it('accepts optional pairedEventId', () => {
      useRecordingStore.getState().startRecording('Run', 'gps', 42);
      expect(useRecordingStore.getState().pairedEventId).toBe(42);
    });

    it('sets pairedEventId to null when not provided', () => {
      useRecordingStore.getState().startRecording('Run', 'gps');
      expect(useRecordingStore.getState().pairedEventId).toBeNull();
    });

    it('clears any previous recording data', () => {
      // Start a recording and add data
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;
      useRecordingStore.getState().addGpsPoint({
        latitude: 45.0,
        longitude: 10.0,
        altitude: 100,
        accuracy: 5,
        speed: 8,
        heading: 0,
        timestamp: startTime + 1000,
      });

      // Start a new recording
      useRecordingStore.getState().startRecording('Run', 'gps');
      const state = useRecordingStore.getState();
      expect(state.activityType).toBe('Run');
      expect(state.streams.time).toEqual([]);
      expect(state.streams.latlng).toEqual([]);
    });
  });

  describe('pauseRecording()', () => {
    it('transitions from recording to paused with _pauseStart set', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');

      const before = Date.now();
      useRecordingStore.getState().pauseRecording();
      const after = Date.now();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('paused');
      expect(state._pauseStart).toBeGreaterThanOrEqual(before);
      expect(state._pauseStart).toBeLessThanOrEqual(after);
    });

    it('is ignored when idle', () => {
      useRecordingStore.getState().pauseRecording();
      expect(useRecordingStore.getState().status).toBe('idle');
      expect(useRecordingStore.getState()._pauseStart).toBeNull();
    });

    it('is ignored when already paused', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      dateNowSpy.mockReturnValue(5000);
      useRecordingStore.getState().pauseRecording();
      const pauseStart = useRecordingStore.getState()._pauseStart;

      // Second pause call should be ignored (status is 'paused', not 'recording')
      dateNowSpy.mockReturnValue(8000);
      useRecordingStore.getState().pauseRecording();
      expect(useRecordingStore.getState()._pauseStart).toBe(pauseStart);
    });

    it('is ignored when stopped', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().stopRecording();
      useRecordingStore.getState().pauseRecording();
      expect(useRecordingStore.getState().status).toBe('stopped');
    });
  });

  describe('resumeRecording()', () => {
    it('transitions from paused to recording and accumulates pausedDuration', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');

      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      dateNowSpy.mockReturnValue(5000);
      useRecordingStore.getState().pauseRecording();

      dateNowSpy.mockReturnValue(8000);
      useRecordingStore.getState().resumeRecording();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('recording');
      expect(state.pausedDuration).toBe(3000); // 8000 - 5000
      expect(state._pauseStart).toBeNull();
    });

    it('is ignored when recording (not paused)', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().resumeRecording();
      expect(useRecordingStore.getState().status).toBe('recording');
      expect(useRecordingStore.getState().pausedDuration).toBe(0);
    });

    it('is ignored when idle', () => {
      useRecordingStore.getState().resumeRecording();
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('is ignored when stopped', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().stopRecording();
      useRecordingStore.getState().resumeRecording();
      expect(useRecordingStore.getState().status).toBe('stopped');
    });
  });

  describe('stopRecording()', () => {
    it('transitions from recording to stopped', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().stopRecording();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('stopped');
      expect(state._pauseStart).toBeNull();
    });

    it('accumulates final pause duration when stopping from paused state', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');

      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      dateNowSpy.mockReturnValue(5000);
      useRecordingStore.getState().pauseRecording();

      dateNowSpy.mockReturnValue(10000);
      useRecordingStore.getState().stopRecording();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('stopped');
      expect(state.pausedDuration).toBe(5000); // 10000 - 5000
      expect(state._pauseStart).toBeNull();
    });

    it('preserves existing pausedDuration when stopping from recording', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');

      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      // Pause for 2s
      dateNowSpy.mockReturnValue(3000);
      useRecordingStore.getState().pauseRecording();
      dateNowSpy.mockReturnValue(5000);
      useRecordingStore.getState().resumeRecording();

      // Stop from recording state
      dateNowSpy.mockReturnValue(8000);
      useRecordingStore.getState().stopRecording();

      expect(useRecordingStore.getState().pausedDuration).toBe(2000);
    });

    it('is ignored when idle', () => {
      useRecordingStore.getState().stopRecording();
      expect(useRecordingStore.getState().status).toBe('idle');
    });

    it('is ignored when already stopped', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().stopRecording();
      // Second stop should be ignored
      useRecordingStore.getState().stopRecording();
      expect(useRecordingStore.getState().status).toBe('stopped');
    });
  });

  describe('reset()', () => {
    it('returns to idle with all data cleared', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;
      useRecordingStore.getState().addGpsPoint({
        latitude: 45.0,
        longitude: 10.0,
        altitude: 100,
        accuracy: 5,
        speed: 8,
        heading: 90,
        timestamp: startTime + 1000,
      });
      useRecordingStore.getState().reset();

      const state = useRecordingStore.getState();
      expect(state.status).toBe('idle');
      expect(state.activityType).toBeNull();
      expect(state.mode).toBeNull();
      expect(state.startTime).toBeNull();
      expect(state.pausedDuration).toBe(0);
      expect(state.streams.time).toEqual([]);
      expect(state.streams.latlng).toEqual([]);
      expect(state.streams.distance).toEqual([]);
      expect(state.laps).toEqual([]);
      expect(state.pairedEventId).toBeNull();
      expect(state.latestSensor).toEqual({
        heartrate: null,
        power: null,
        cadence: null,
        speed: null,
      });
      expect(state._pauseStart).toBeNull();
    });
  });

  const makePoint = (overrides: Partial<RecordingGpsPoint> = {}): RecordingGpsPoint => ({
    latitude: 45.0,
    longitude: 10.0,
    altitude: 100,
    accuracy: 5,
    speed: 8,
    heading: 0,
    timestamp: Date.now(),
    ...overrides,
  });

  describe('addGpsPoint()', () => {
    it('only adds points while recording', () => {
      const point = makePoint();

      // Idle - should not add
      useRecordingStore.getState().addGpsPoint(point);
      expect(useRecordingStore.getState().streams.time).toEqual([]);

      // Recording - should add
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;
      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 1000 }));
      expect(useRecordingStore.getState().streams.time).toHaveLength(1);

      // Paused - should not add
      useRecordingStore.getState().pauseRecording();
      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 2000 }));
      expect(useRecordingStore.getState().streams.time).toHaveLength(1);

      // Stopped - should not add
      useRecordingStore.getState().resumeRecording();
      useRecordingStore.getState().stopRecording();
      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 3000 }));
      expect(useRecordingStore.getState().streams.time).toHaveLength(1);
    });

    it('computes cumulative distance via haversine', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      // Two points ~111m apart (0.001° latitude ≈ 111m), 10s apart ≈ 11 m/s
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 11_000 })
        );

      const { streams } = useRecordingStore.getState();
      expect(streams.distance).toHaveLength(2);
      expect(streams.distance[0]).toBe(0); // First point: no previous
      expect(streams.distance[1]).toBeGreaterThan(100);
      expect(streams.distance[1]).toBeLessThan(120);
    });

    it('accumulates distance over multiple points', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 11_000 })
        );
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.002, longitude: 10.0, timestamp: startTime + 21_000 })
        );

      const { streams } = useRecordingStore.getState();
      expect(streams.distance[2]).toBeGreaterThan(streams.distance[1]);
      // Third point distance should be roughly double the second
      expect(streams.distance[2]).toBeGreaterThan(200);
      expect(streams.distance[2]).toBeLessThan(240);
    });

    it('records elapsed time in seconds', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 5000 }));

      expect(useRecordingStore.getState().streams.time[0]).toBe(5); // 5000ms / 1000
    });

    it('records latlng as [lat, lng] tuples', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 48.8566, longitude: 2.3522, timestamp: startTime + 1000 })
        );

      const { streams } = useRecordingStore.getState();
      expect(streams.latlng[0]).toEqual([48.8566, 2.3522]);
    });

    it('records altitude from GPS point', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ altitude: 350, timestamp: startTime + 1000 }));

      expect(useRecordingStore.getState().streams.altitude[0]).toBe(350);
    });

    it('computes speed from delta distance / delta time', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 11_000 })
        );

      const { streams } = useRecordingStore.getState();
      // ~111m in 10s ≈ 11.1 m/s - matches delta distance / delta time
      expect(streams.speed[1]).toBeGreaterThan(10);
      expect(streams.speed[1]).toBeLessThan(12);
    });

    it('rejects teleport jumps implying implausible speed', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));
      // ~111m in 1s = 111 m/s - far above the cycling ceiling, must be dropped
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 2000 }));

      const { streams } = useRecordingStore.getState();
      expect(streams.time).toHaveLength(1);
      expect(streams.distance).toHaveLength(1);
    });

    it('keeps the first fix after an indoor stretch: delta and dt share the last positioned fix', () => {
      useRecordingStore.getState().startRecording('Run', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));

      jest.spyOn(Date, 'now').mockReturnValue(startTime + 1_800_000);
      useRecordingStore.getState().setSensorSample('heartrate', 140);
      useRecordingStore.getState().addIndoorSample();

      // ~111m from the last fix, 1s after the indoor sample, 1799s after the fix
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 1_801_000 })
        );

      const { streams } = useRecordingStore.getState();
      expect(streams.time).toHaveLength(3);
      expect(streams.heartrate[2]).toBe(140);
      expect(streams.speed[2]).toBeLessThan(1);
    });

    it('teleport ceiling is per sport: a running jump passes for cycling speeds only', () => {
      useRecordingStore.getState().startRecording('Run', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 }));
      // ~111m in 5s = 22 m/s - plausible on a bike, impossible on foot
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 6000 }));
      expect(useRecordingStore.getState().streams.time).toHaveLength(1);

      useRecordingStore.getState().reset();
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const rideStart = useRecordingStore.getState().startTime!;
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0, longitude: 10.0, timestamp: rideStart + 1000 }));
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.001, longitude: 10.0, timestamp: rideStart + 6000 }));
      expect(useRecordingStore.getState().streams.time).toHaveLength(2);
    });

    it('uses point.speed for first GPS point (no previous reference)', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ speed: 7.5, timestamp: startTime + 1000 }));

      expect(useRecordingStore.getState().streams.speed[0]).toBe(7.5);
    });

    it.each([
      ['negative', -1],
      ['NaN', NaN],
      ['infinite', Infinity],
    ])('records a %s OS speed on the first fix as 0', (_label, osSpeed) => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ speed: osSpeed, timestamp: startTime + 1000 }));

      expect(useRecordingStore.getState().streams.speed[0]).toBe(0);
    });
  });

  describe('sensor sample-and-hold', () => {
    it('attaches fresh sensor values to each GPS point, aligned with time[]', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      useRecordingStore.getState().setSensorSample('heartrate', 145);
      useRecordingStore.getState().setSensorSample('power', 210);
      useRecordingStore.getState().setSensorSample('cadence', 88);
      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 1000 }));

      const { streams } = useRecordingStore.getState();
      expect(streams.heartrate).toEqual([145]);
      expect(streams.power).toEqual([210]);
      expect(streams.cadence).toEqual([88]);
      expect(streams.heartrate).toHaveLength(streams.time.length);
    });

    it('records 0 (FIT no-data) when a sensor value is stale', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;

      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(startTime);
      useRecordingStore.getState().setSensorSample('heartrate', 150);
      // 10s later - sample is past the 5s staleness window
      dateNowSpy.mockReturnValue(startTime + 10_000);
      useRecordingStore
        .getState()
        .addGpsPoint(
          makePoint({ latitude: 45.0001, longitude: 10.0, timestamp: startTime + 10_000 })
        );

      expect(useRecordingStore.getState().streams.heartrate).toEqual([0]);
    });

    it('records null for stale or absent power, and keeps a fresh 0 W', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      const startTime = useRecordingStore.getState().startTime!;
      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(startTime);
      useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: startTime + 1000 }));
      useRecordingStore.getState().setSensorSample('power', 0);
      dateNowSpy.mockReturnValue(startTime + 2000);
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0001, timestamp: startTime + 2000 }));
      dateNowSpy.mockReturnValue(startTime + 20_000);
      useRecordingStore
        .getState()
        .addGpsPoint(makePoint({ latitude: 45.0002, timestamp: startTime + 20_000 }));

      expect(useRecordingStore.getState().streams.power).toEqual([null, 0, null]);
    });

    it('rejects non-finite and negative sensor values', () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      useRecordingStore.getState().setSensorSample('power', NaN);
      useRecordingStore.getState().setSensorSample('power', -50);
      expect(useRecordingStore.getState().latestSensor.power).toBeNull();
    });
  });

  describe('addIndoorSample()', () => {
    it('appends aligned samples without positions', () => {
      useRecordingStore.getState().startRecording('WeightTraining', 'indoor');
      useRecordingStore.getState().setSensorSample('heartrate', 132);

      useRecordingStore.getState().addIndoorSample();

      const { streams } = useRecordingStore.getState();
      expect(streams.time).toHaveLength(1);
      expect(streams.heartrate).toEqual([132]);
      expect(streams.latlng).toHaveLength(0);
      expect(streams.distance).toEqual([0]);
    });

    it('is ignored when not recording', () => {
      useRecordingStore.getState().addIndoorSample();
      expect(useRecordingStore.getState().streams.time).toHaveLength(0);
    });
  });

  describe('addLap()', () => {
    describe.each([
      ['heartrate', 'avgHeartrate', 150],
      ['cadence', 'avgCadence', 90],
    ] as const)('%s averages', (sensor, average, value) => {
      const recordSamples = (samples: number[]) => {
        const dateNowSpy = jest.spyOn(Date, 'now');
        dateNowSpy.mockReturnValue(1000);
        useRecordingStore.getState().startRecording('Ride', 'indoor');
        samples.forEach((sample, index) => {
          dateNowSpy.mockReturnValue(2000 + index * 1000);
          useRecordingStore.getState().setSensorSample(sensor, sample);
          useRecordingStore.getState().addIndoorSample();
        });
      };

      it('excludes no-data zeros from a half-valid lap', () => {
        recordSamples([value, value, 0, 0]);
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[0][average]).toBe(value);
      });

      it.each([{ samples: [] }, { samples: [0, 0] }])(
        'returns null without valid samples: $samples',
        ({ samples }) => {
          recordSamples(samples);
          useRecordingStore.getState().addLap();

          expect(useRecordingStore.getState().laps[0][average]).toBeNull();
        }
      );

      it('keeps an empty and a subsequent lap separate from previous samples', () => {
        recordSamples([value]);
        useRecordingStore.getState().addLap();
        useRecordingStore.getState().addLap();
        expect(useRecordingStore.getState().laps[1][average]).toBeNull();

        jest.spyOn(Date, 'now').mockReturnValue(3000);
        useRecordingStore.getState().setSensorSample(sensor, 0);
        useRecordingStore.getState().addIndoorSample();
        jest.spyOn(Date, 'now').mockReturnValue(4000);
        useRecordingStore.getState().setSensorSample(sensor, value + 10);
        useRecordingStore.getState().addIndoorSample();
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[2][average]).toBe(value + 10);
      });
    });

    describe('power average', () => {
      const recordPower = (samples: (number | null)[]) => {
        const dateNowSpy = jest.spyOn(Date, 'now');
        dateNowSpy.mockReturnValue(1000);
        useRecordingStore.getState().startRecording('Ride', 'indoor');
        samples.forEach((sample, index) => {
          const at = 2000 + index * 10_000;
          dateNowSpy.mockReturnValue(at);
          if (sample != null) useRecordingStore.getState().setSensorSample('power', sample);
          useRecordingStore.getState().addIndoorSample();
        });
      };

      it('counts a fresh 0 W reading as coasting', () => {
        recordPower([200, 0, 0, 200]);
        expect(useRecordingStore.getState().streams.power).toEqual([200, 0, 0, 200]);
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[0].avgPower).toBe(100);
      });

      it('leaves a stale sample out of the stream and the average', () => {
        recordPower([200, null, 200]);
        expect(useRecordingStore.getState().streams.power).toEqual([200, null, 200]);
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[0].avgPower).toBe(200);
      });

      it('is 0 W for a lap of nothing but coasting', () => {
        recordPower([0, 0]);
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[0].avgPower).toBe(0);
      });

      it('is null for a lap with no sensor at all', () => {
        recordPower([null, null]);
        useRecordingStore.getState().addLap();

        expect(useRecordingStore.getState().laps[0].avgPower).toBeNull();
      });
    });

    it('records lap with correct start/end times', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      // Add GPS point at 1s elapsed
      useRecordingStore.getState().addGpsPoint({
        latitude: 45.0,
        longitude: 10.0,
        altitude: 100,
        accuracy: 5,
        speed: 8,
        heading: 0,
        timestamp: 2000,
      });

      dateNowSpy.mockReturnValue(6000);
      useRecordingStore.getState().addLap();

      const { laps } = useRecordingStore.getState();
      expect(laps).toHaveLength(1);
      expect(laps[0].index).toBe(0);
      expect(laps[0].startTime).toBe(0); // First lap starts at 0
      expect(laps[0].endTime).toBe(5); // (6000 - 1000) / 1000 = 5s wall clock
      expect(laps[0].movingEndTime).toBe(5);
      expect(laps[0].startIndex).toBe(0);
      expect(laps[0].endIndex).toBe(0);
    });

    it('measures lap distance and speed on the samples after a pause', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      const point = (timestamp: number, longitude: number) => ({
        latitude: 45.0,
        longitude,
        altitude: 100,
        accuracy: 5,
        speed: 8,
        heading: 0,
        timestamp,
      });

      useRecordingStore.getState().addGpsPoint(point(2000, 10.0));
      useRecordingStore.getState().addGpsPoint(point(3000, 10.0001));

      dateNowSpy.mockReturnValue(4000);
      useRecordingStore.getState().pauseRecording();
      dateNowSpy.mockReturnValue(64000); // 60 s paused
      useRecordingStore.getState().resumeRecording();

      useRecordingStore.getState().addGpsPoint(point(65000, 10.0002));

      dateNowSpy.mockReturnValue(66000);
      useRecordingStore.getState().addLap();

      const { laps, streams } = useRecordingStore.getState();
      expect(laps[0].endTime).toBe(65); // wall clock
      expect(laps[0].movingEndTime).toBe(5); // 65 s wall less 60 s paused
      expect(laps[0].distance).toBeCloseTo(streams.distance[2], 6);
      expect(laps[0].avgSpeed).toBeCloseTo(streams.distance[2] / 5, 6);
    });

    it('is ignored when not recording', () => {
      useRecordingStore.getState().addLap();
      expect(useRecordingStore.getState().laps).toEqual([]);
    });

    it('sequential laps have contiguous start/end times', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');
      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      useRecordingStore.getState().addGpsPoint({
        latitude: 45.0,
        longitude: 10.0,
        altitude: 100,
        accuracy: 5,
        speed: 8,
        heading: 0,
        timestamp: 2000,
      });

      dateNowSpy.mockReturnValue(6000);
      useRecordingStore.getState().addLap();

      dateNowSpy.mockReturnValue(11000);
      useRecordingStore.getState().addLap();

      const { laps } = useRecordingStore.getState();
      expect(laps).toHaveLength(2);
      // Second lap starts where first lap ended
      expect(laps[1].startTime).toBe(laps[0].endTime);
      expect(laps[1].startIndex).toBe(laps[0].endIndex + 1);
      expect(laps[1].index).toBe(1);
    });
  });

  describe('multiple pause/resume cycles', () => {
    it('accumulates duration correctly across cycles', () => {
      const dateNowSpy = jest.spyOn(Date, 'now');

      dateNowSpy.mockReturnValue(1000);
      useRecordingStore.getState().startRecording('Ride', 'gps');

      // First pause: 2s
      dateNowSpy.mockReturnValue(5000);
      useRecordingStore.getState().pauseRecording();
      dateNowSpy.mockReturnValue(7000);
      useRecordingStore.getState().resumeRecording();
      expect(useRecordingStore.getState().pausedDuration).toBe(2000);

      // Second pause: 3s
      dateNowSpy.mockReturnValue(10000);
      useRecordingStore.getState().pauseRecording();
      dateNowSpy.mockReturnValue(13000);
      useRecordingStore.getState().resumeRecording();
      expect(useRecordingStore.getState().pausedDuration).toBe(5000); // 2000 + 3000

      // Third pause then stop: 1s
      dateNowSpy.mockReturnValue(15000);
      useRecordingStore.getState().pauseRecording();
      dateNowSpy.mockReturnValue(16000);
      useRecordingStore.getState().stopRecording();
      expect(useRecordingStore.getState().pausedDuration).toBe(6000); // 5000 + 1000
    });
  });

  it.each([
    [[null, 450, 454, 458], 4],
    [[450, null, 454, 458], 4],
    [[450, 454, 458, null], 4],
    [[null, null], 0],
    [[0, 4, 8], 4],
  ])('keeps missing altitude out of live and restored gain: %j', (altitudes, gain) => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const start = useRecordingStore.getState().startTime!;
    altitudes.forEach((altitude, i) => {
      useRecordingStore.getState().addGpsPoint({
        latitude: 47 + i * 0.00001,
        longitude: 8,
        altitude,
        accuracy: 5,
        speed: 2,
        heading: 0,
        timestamp: start + (i + 1) * 1000,
      });
    });
    const { streams, totals } = useRecordingStore.getState();
    expect(streams.altitude).toEqual(altitudes.map((alt) => alt ?? NaN));
    expect(totals.elevationGain).toBeCloseTo(gain, 9);
    expect(streamTotals(streams).elevationGain).toBeCloseTo(gain, 9);
    const prefixes = buildStreamPrefixes(streams);
    expect(windowGain(prefixes, 0, streams.time.length - 1)).toBeCloseTo(gain, 9);
  });

  it('continues ascent from the last valid altitude after restoring a gap', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    const streams = { ...EMPTY, time: [1, 2, 3], altitude: [450, 454, NaN] };
    useRecordingStore.setState({ streams, totals: streamTotals(streams) });
    const start = useRecordingStore.getState().startTime!;
    useRecordingStore.getState().addGpsPoint({
      latitude: 47,
      longitude: 8,
      altitude: 458,
      accuracy: 5,
      speed: 2,
      heading: 0,
      timestamp: start + 4000,
    });
    expect(useRecordingStore.getState().totals.elevationGain).toBe(4);
  });

  describe('running totals', () => {
    /// Scenario: the metrics hook used to rescan the altitude and heart-rate
    /// arrays on every fix, which is quadratic over a five-hour ride.
    ///
    /// Expected behaviour: the store carries the totals and keeps them per
    /// appended sample, so they say the same thing a full scan would.
    it('match a full scan of the stream they were accumulated from', () => {
      const store = useRecordingStore.getState();
      store.startRecording('Ride', 'gps');

      const start = useRecordingStore.getState().startTime as number;
      const altitudes = [100, 105, 103, 103, 120, 118, 130];
      altitudes.forEach((altitude, i) => {
        useRecordingStore.getState().setSensorSample('heartrate', 120 + i);
        useRecordingStore.getState().addGpsPoint({
          latitude: 46.5 + i * 0.001,
          longitude: 6.6,
          altitude,
          timestamp: start + (i + 1) * 1000,
        } as RecordingGpsPoint);
      });

      const { streams, totals } = useRecordingStore.getState();
      const scanned = streams.heartrate.filter((v) => v > 0);
      expect(totals.elevationGain).toBeCloseTo(elevationOver(streams.altitude).gain, 6);
      expect(totals.heartrateSum).toBe(scanned.reduce((sum, v) => sum + v, 0));
      expect(totals.heartrateCount).toBe(scanned.length);
    });

    it('count an indoor sample, which carries no altitude and may carry no pulse', () => {
      const store = useRecordingStore.getState();
      store.startRecording('Ride', 'indoor');
      useRecordingStore.getState().addIndoorSample();

      const { streams, totals } = useRecordingStore.getState();
      expect(totals).toEqual(streamTotals(streams));
      expect(totals.heartrateCount).toBe(0);
    });

    it('start again from nothing when a new recording starts', () => {
      const store = useRecordingStore.getState();
      store.startRecording('Ride', 'gps');
      const start = useRecordingStore.getState().startTime as number;
      useRecordingStore.getState().addGpsPoint({
        latitude: 46.5,
        longitude: 6.6,
        altitude: 100,
        timestamp: start + 1000,
      } as RecordingGpsPoint);
      useRecordingStore.getState().addGpsPoint({
        latitude: 46.5001,
        longitude: 6.6,
        altitude: 150,
        timestamp: start + 2000,
      } as RecordingGpsPoint);
      useRecordingStore.getState().addGpsPoint({
        latitude: 46.5002,
        longitude: 6.6,
        altitude: 200,
        timestamp: start + 3000,
      } as RecordingGpsPoint);
      expect(useRecordingStore.getState().totals.elevationGain).toBeCloseTo(50, 6);

      useRecordingStore.getState().startRecording('Run', 'gps');
      expect(useRecordingStore.getState().totals).toEqual(streamTotals(EMPTY));

      useRecordingStore.getState().reset();
      expect(useRecordingStore.getState().totals).toEqual(streamTotals(EMPTY));
    });

    /// A restore from the crash backup sets the streams wholesale, so the
    /// totals are scanned back once rather than accumulated.
    it('are rebuilt by streamTotals for a restored stream', () => {
      const totals = streamTotals({
        ...EMPTY,
        altitude: [10, 20, 15, 25],
        heartrate: [0, 140, 150, 0],
      });
      expect(totals.elevationGain).toBeCloseTo(5, 6);
      expect(totals.heartrateSum).toBe(290);
      expect(totals.heartrateCount).toBe(2);
    });

    /// Scenario: a walk on phone GPS, its altitude rising 10 m over 226 fixes
    /// with every fix 1.5 m off one way and then the other.
    ///
    /// Expected behaviour: after every fix the live gain is what the review
    /// gives the same samples, and the walk ends on the engine's 9.1 m rather
    /// than the 344 m of summed steps.
    it('read the gain the review gives the same fixes, on a jittered phone altitude', () => {
      useRecordingStore.getState().startRecording('Walk', 'gps');
      const start = useRecordingStore.getState().startTime as number;
      const points = 226;
      for (let i = 0; i < points; i += 1) {
        useRecordingStore.getState().addGpsPoint({
          latitude: 46.5 + i * 0.00005,
          longitude: 6.6,
          altitude: 100 + (10 * i) / (points - 1) + (i % 2 === 1 ? 1.5 : -1.5),
          timestamp: start + (i + 1) * 1000,
        } as RecordingGpsPoint);
        const { streams, totals } = useRecordingStore.getState();
        expect(totals.elevationGain).toBe(windowGain(buildStreamPrefixes(streams), 0, i));
      }
      const { streams, totals } = useRecordingStore.getState();
      expect(totals.elevationGain).toBeCloseTo(9.1, 9);
      expect(streamTotals(streams)).toEqual(totals);
    });
  });

  describe('setRawLocationFix()', () => {
    const FIX_START = 1_700_000_000_000;

    // Metres north of a fixed origin, so distance between fixes is exact.
    function rawFix(
      metresNorth: number,
      secondsIn: number,
      speed: number | null
    ): RecordingGpsPoint {
      return {
        latitude: 47.5 + metresNorth / 111_320,
        longitude: 8.5,
        altitude: 400,
        accuracy: 5,
        speed,
        heading: null,
        timestamp: FIX_START + secondsIn * 1000,
      };
    }

    beforeEach(() => {
      useRecordingStore.getState().startRecording('Walk', 'gps');
    });

    it('publishes the speed the receiver reported over the distance between fixes', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 1, 0));

      expect(useRecordingStore.getState().rawSpeed?.value).toBe(0);
    });

    it('publishes a reported speed that differs from the distance between fixes', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 1, 4.5));

      expect(useRecordingStore.getState().rawSpeed?.value).toBe(4.5);
    });

    it('derives the speed from the previous fix when the receiver reports none', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 1, null));

      expect(useRecordingStore.getState().rawSpeed?.value).toBeCloseTo(3, 1);
    });

    it('derives the speed when iOS reports an undetermined speed of -1', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 1, -1));

      expect(useRecordingStore.getState().rawSpeed?.value).toBeCloseTo(3, 1);
    });

    it('takes the reported speed on the first fix, which has nothing to derive from', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, 2));

      expect(useRecordingStore.getState().rawSpeed?.value).toBe(2);
    });

    it('leaves rawSpeed unset when the first fix reports no speed', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));

      expect(useRecordingStore.getState().rawSpeed).toBeNull();
    });

    it('derives from the most recent fix, whichever source its speed came from', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 1, 0));
      useRecordingStore.getState().setRawLocationFix(rawFix(9, 2, null));

      expect(useRecordingStore.getState().rawSpeed?.value).toBeCloseTo(6, 1);
    });

    it('publishes a reported speed on a fix with the same timestamp as the previous one', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, null));
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, 2));

      expect(useRecordingStore.getState().rawSpeed?.value).toBe(2);
    });

    it('drops a fix with no reported speed and the same timestamp as the previous one', () => {
      useRecordingStore.getState().setRawLocationFix(rawFix(0, 0, 1));
      useRecordingStore.getState().setRawLocationFix(rawFix(3, 0, null));

      expect(useRecordingStore.getState().rawSpeed?.value).toBe(1);
      expect(useRecordingStore.getState()._lastRawFix?.latitude).toBe(rawFix(0, 0, null).latitude);
    });
  });
});

const started = Location.startLocationUpdatesAsync as jest.Mock;

const hasStarted = Location.hasStartedLocationUpdatesAsync as jest.Mock;

const watchPosition = Location.watchPositionAsync as jest.Mock;

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

describe('coldStartForegroundRace', () => {
  // Scenario: a widget, tile, shortcut or Siri phrase cold-starts the app straight
  // into the recording screen. On a release build that is fast enough to run the
  // session's effects before Android has resumed the activity, and Android then
  // refuses the foreground location service.
  //
  // Expected behaviour: nothing assumes the session began in the foreground. The
  // session reads the real app state, a refused service is recognised as refused
  // rather than taken on trust, it is retried on the transition into `active`, and
  // a start that never recovers says so instead of reading as a weak GPS signal.

  describe('a cold start that beats the foreground transition', () => {
    let uninstall: () => void;
    let listener: ((state: string) => void) | null = null;

    function install(currentState: string) {
      listener = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        _event: string,
        next: (state: string) => void
      ) => {
        listener = next;
        return { remove: jest.fn() };
      }) as never);
      Object.defineProperty(AppState, 'currentState', {
        value: currentState,
        configurable: true,
      });
      uninstall = installRecordingSession();
    }

    beforeEach(() => {
      jest.clearAllMocks();
      hasStarted.mockResolvedValue(true);
      useRecordingStore.getState().reset();
      useRecordingLiveStore.getState().reset();
    });

    afterEach(() => {
      uninstall?.();
      useRecordingStore.getState().reset();
      jest.restoreAllMocks();
    });

    it('does not start the screen watch before the activity is resumed', async () => {
      install('background');
      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      expect(watchPosition).not.toHaveBeenCalled();
    });

    it('starts it on the transition into active, not on a timer', async () => {
      install('background');
      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      listener?.('active');
      await settle();
      expect(watchPosition).toHaveBeenCalledTimes(1);
    });

    it('retries a refused service on that transition, which needs the real state', async () => {
      install('background');
      hasStarted.mockResolvedValue(false);
      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      expect(started).toHaveBeenCalledTimes(1);

      hasStarted.mockResolvedValue(true);
      listener?.('active');
      await settle();
      expect(started).toHaveBeenCalledTimes(2);
      expect(useRecordingLiveStore.getState().backgroundTrackingFailed).toBe(false);
    });

    it('does not take a silent refusal for a start, which is how a ride records nothing', async () => {
      install('active');
      // expo-location logs the refusal and resolves, so the promise is no signal.
      hasStarted.mockResolvedValue(false);
      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      expect(useRecordingLiveStore.getState().backgroundTrackingFailed).toBe(true);
    });

    it('does not re-arm a service that is already running', async () => {
      install('active');
      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      listener?.('background');
      listener?.('active');
      await settle();
      expect(started).toHaveBeenCalledTimes(1);
    });
  });

  describe('a refused start is not a weak signal', () => {
    vaultIt('outranks the GPS warning and says something else', () => {
      const { selectStatusMessage } =
        require('@/features/recording/lib/statusSlot') as typeof import('@/features/recording/lib/statusSlot');
      const message = selectStatusMessage({
        backgroundTrackingWarning: 'Could not start GPS tracking. Try pausing and resuming.',
        gpsWarning: 'Waiting for GPS signal. Move outdoors for a better fix.',
        sensorIssue: null,
        splitBanner: null,
      });
      expect(message).toMatchObject({
        kind: 'background',
        text: 'Could not start GPS tracking. Try pausing and resuming.',
      });
    });
  });
});

describe('duplicateForegroundWatch', () => {
  // Scenario: the session and the screen effect both arm the location watch on
  // the same status change, and each awaits the permission check first.
  //
  // Expected behaviour: one watch. The `if (watch) return` guard is read before
  // either await resolves, so both calls used to pass it and the second
  // subscription was never held and never removed, leaving a foreground GPS
  // watch running for the life of the process.

  describe('the foreground location watch', () => {
    let uninstall: (() => void) | undefined;
    let listener: ((state: string) => void) | null = null;
    let removals: jest.Mock[] = [];

    beforeEach(() => {
      jest.clearAllMocks();
      removals = [];
      watchPosition.mockImplementation(async () => {
        const remove = jest.fn();
        removals.push(remove);
        return { remove };
      });
      listener = null;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        _event: string,
        next: (state: string) => void
      ) => {
        listener = next;
        return { remove: jest.fn() };
      }) as never);
      Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
      useRecordingStore.getState().reset();
      useRecordingLiveStore.getState().reset();
      uninstall = installRecordingSession();
    });

    afterEach(() => {
      uninstall?.();
      useRecordingStore.getState().reset();
      jest.restoreAllMocks();
    });

    it('is armed once when two callers arm it together', async () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      // The screen effect arms it on the same status change the session did.
      void ensureLocationWatch();
      await settle();

      expect(watchPosition).toHaveBeenCalledTimes(1);
    });

    vaultIt('is armed once when three callers arm it together', async () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      void ensureLocationWatch();
      void ensureLocationWatch();
      await settle();

      expect(watchPosition).toHaveBeenCalledTimes(1);
    });

    it('removes a watch that landed after the app went to the background', async () => {
      const remove = jest.fn();
      const held: { release?: () => void } = {};
      watchPosition.mockImplementationOnce(
        () =>
          new Promise<{ remove: jest.Mock }>((resolve) => {
            held.release = () => resolve({ remove });
          })
      );

      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      listener?.('background');
      await settle();
      held.release?.();
      await settle();

      expect(remove).toHaveBeenCalled();
    });

    it('removes the one watch it holds when the app goes to the background', async () => {
      useRecordingStore.getState().startRecording('Ride', 'gps');
      void ensureLocationWatch();
      await settle();
      listener?.('background');
      await settle();

      expect(removals).toHaveLength(1);
      expect(removals[0]).toHaveBeenCalledTimes(1);
    });
  });
});

const START = 1_000_000;

function startIndoor() {
  useRecordingStore.setState({
    status: 'recording',
    mode: 'indoor',
    startTime: START,
    latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    streams: {
      time: [],
      latlng: [],
      altitude: [],
      speed: [],
      distance: [],
      heartrate: [],
      power: [],
      cadence: [],
    } as never,
  });
}

function sampleAt(offsetMs: number) {
  jest.spyOn(Date, 'now').mockReturnValue(START + offsetMs);
  useRecordingStore.getState().addIndoorSample();
}

describe('indoorSpeedDistance', () => {
  // Scenario: an indoor run records with a foot pod, or with heart rate alone.
  //
  // Expected behaviour: distance accumulates from the fresh speed over the elapsed
  // time, and a missing or stale speed is stored as no reading, never as 0 m/s.

  beforeEach(startIndoor);
  afterEach(() => jest.restoreAllMocks());

  it('accumulates indoor distance from a fresh speed sensor', () => {
    jest.spyOn(Date, 'now').mockReturnValue(START);
    useRecordingStore.getState().setSensorSample('speed', 3);
    sampleAt(0 + 1);
    sampleAt(1000);
    const { distance } = useRecordingStore.getState().streams;
    expect(distance).toHaveLength(2);
    expect(distance[0]).toBe(0);
    expect(distance[1]).toBeCloseTo((3 * (1000 - 1)) / 1000, 5);
  });

  it('stores an absent speed sensor as a missing value, not 0 m/s', () => {
    sampleAt(1000);
    const { speed, distance } = useRecordingStore.getState().streams;
    expect(speed[0] === null || Number.isNaN(speed[0])).toBe(true);
    expect(distance).toEqual([0]);
  });

  it('stores a stale speed as missing and adds no distance', () => {
    jest.spyOn(Date, 'now').mockReturnValue(START);
    useRecordingStore.getState().setSensorSample('speed', 3);
    sampleAt(1000);
    sampleAt(60_000);
    const { speed, distance } = useRecordingStore.getState().streams;
    expect(Number.isNaN(speed[1] as number) || speed[1] === null).toBe(true);
    expect(distance[1]).toBe(distance[0]);
  });
});

const mockNative = {
  addListener: jest.fn(() => ({ remove: () => {} })),
  isSupported: jest.fn(() => true),
  start: jest.fn(() => 'activity-1'),
  update: jest.fn(),
  end: jest.fn(),
  endAll: jest.fn(),
};

/** An array that says how many of its elements were looked at. */
function countingTrack(length: number): { track: [number, number][]; reads: () => number } {
  let reads = 0;
  const raw: [number, number][] = Array.from({ length }, (_, i) => [
    46.0 + i * 0.00001,
    7.0 + i * 0.00001,
  ]);
  const track = new Proxy(raw, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  return { track, reads: () => reads };
}

function ride(track: [number, number][]): void {
  useRecordingStore.getState().startRecording('Ride', 'gps');
  useRecordingStore.setState({
    startTime: Date.now() - 300_000,
    streams: { ...useRecordingStore.getState().streams, latlng: track, distance: [12_345] },
  });
}

describe('liveActivityTraceStride', () => {
  // Scenario: a five-hour ride refreshes the Live Activity card every five
  // seconds, and the card draws a 150-point outline of the track so far.
  // Expected behaviour: building the card reads a sample of the track, not all
  // of it. The store already holds `[lat, lng]` pairs, so a projection into
  // objects is one throwaway object per fix for the 150 the outline keeps.

  describe('the live activity card samples the track', () => {
    beforeEach(() => {
      finishLiveActivity();
      jest.clearAllMocks();
      useRecordingStore.getState().reset();
    });

    it('reads a sample of a long ride, not every fix', () => {
      const { track, reads } = countingTrack(10_000);
      ride(track);
      beginLiveActivity();

      expect(mockNative.start).toHaveBeenCalled();
      // The outline keeps 150 points and adds the last one, so a couple of
      // hundred reads is the sample. Ten thousand is a copy of the ride.
      expect(reads()).toBeLessThan(ROUTE_OUTLINE_MAX_POINTS * 3);
    });

    it('reads a sample on every refresh too, not just the first build', () => {
      const { track, reads } = countingTrack(10_000);
      ride(track);
      beginLiveActivity();
      const afterStart = reads();
      refreshLiveActivity();

      expect(mockNative.update).toHaveBeenCalled();
      expect(reads() - afterStart).toBeLessThan(ROUTE_OUTLINE_MAX_POINTS * 3);
    });

    it('draws the same outline from pairs as from points', () => {
      const pairs: [number, number][] = Array.from({ length: 400 }, (_, i) => [
        46.0 + i * 0.0001,
        7.0 + i * 0.0002,
      ]);
      const points = pairs.map(([latitude, longitude]) => ({ latitude, longitude }));

      expect(composeRouteOutline(pairs)).toEqual(composeRouteOutline(points));
    });

    it('skips a pair whose numbers are not finite, the same as a point', () => {
      const pairs: [number, number][] = [
        [46.0, 7.0],
        [NaN, 7.1],
        [46.2, 7.2],
      ];
      const outline = composeRouteOutline(pairs, 10);

      expect(outline?.points).toHaveLength(2);
    });

    it('draws the origin placeholders of positionless samples as no point', () => {
      const placed: [number, number][] = [
        [46.0, 7.0],
        [46.1, 7.1],
        [46.2, 7.2],
      ];
      const padded: [number, number][] = [[0, 0], [0, 0], ...placed, [0, 0]];

      expect(composeRouteOutline(padded, 10)).toEqual(composeRouteOutline(placed, 10));
    });

    vaultIt('has nothing to draw from a single pair', () => {
      expect(composeRouteOutline([[46.0, 7.0]])).toBeNull();
    });
  });
});

const permission = Location.getForegroundPermissionsAsync as jest.Mock;

const startService = Location.startLocationUpdatesAsync as jest.Mock;

describe('locationWatchAfterStop', () => {
  // Scenario: the rider stops the ride while the location watch is still waiting on the permission
  // check that arms it.
  //
  // Expected behaviour: nothing is started once the session has stopped. The check used to be read
  // once on entry, so the late arrival started the foreground service and its supervisor for a ride
  // that no longer existed, and nothing was left to stop them.

  describe('arming the location watch for a stopped session', () => {
    let uninstall: (() => void) | undefined;

    beforeEach(() => {
      jest.clearAllMocks();
      jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({
        remove: jest.fn(),
      })) as never);
      Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
      useRecordingStore.getState().reset();
      useRecordingLiveStore.getState().reset();
      uninstall = installRecordingSession();
    });

    afterEach(() => {
      uninstall?.();
      useRecordingStore.getState().reset();
      jest.restoreAllMocks();
    });

    it('starts no service when the ride ends before the permission check answers', async () => {
      let answer: (value: { status: string }) => void = () => undefined;
      permission.mockImplementationOnce(
        () => new Promise<{ status: string }>((resolve) => (answer = resolve))
      );

      useRecordingStore.getState().startRecording('Ride', 'gps');
      await settle();
      useRecordingStore.getState().reset();
      answer({ status: 'granted' });
      await settle();

      expect(startService).not.toHaveBeenCalled();
    });
  });
});

const withoutScope = () => useUploadPermissionStore.getState().recordingWithoutScope;

describe('rideWithoutScopeEnds', () => {
  // Scenario: an athlete without upload access takes a ride past the warning,
  // then the ride ends unsaved or upload access arrives.
  // Expected behaviour: the "recorded without scope" mark belongs to that one
  // ride, so it is gone once the ride ends or write access is granted, and the
  // next ride's save is free to upload.

  beforeEach(() => {
    useUploadPermissionStore.getState().reset();
    useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ');
    useUploadPermissionStore.getState().continueWithoutScope();
  });

  it('forgets the mark when an OAuth upgrade grants write access', () => {
    useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,ACTIVITY:WRITE');
    expect(withoutScope()).toBe(false);
  });

  it('keeps the mark when a scope answer still lacks write access', () => {
    useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:READ,WELLNESS:READ');
    expect(withoutScope()).toBe(true);
  });

  it('forgets the mark when write permission is set granted', () => {
    useUploadPermissionStore.getState().setHasWritePermission(true);
    expect(withoutScope()).toBe(false);
  });

  it('keeps the mark when write permission is set denied', () => {
    useUploadPermissionStore.getState().setHasWritePermission(false);
    expect(withoutScope()).toBe(true);
  });

  it('forgets the mark when the ride it belongs to is discarded', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    useRecordingStore.getState().stopRecording();
    useRecordingStore.getState().reset();
    expect(withoutScope()).toBe(false);
  });

  it('keeps the mark through the start of the ride it was given for', () => {
    useRecordingStore.getState().startRecording('Ride', 'gps');
    expect(withoutScope()).toBe(true);
    useRecordingStore.getState().reset();
  });
});
