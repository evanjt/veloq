import {
  useRecordingStore,
  streamTotals,
  movingMsAt,
  SENSOR_STALE_MS,
} from '@/features/recording/stores/RecordingStore';
import type { RecordingGpsPoint } from '@/types';
import { AppState } from 'react-native';
import { fixesArriveWhenMade } from '../__shared__/fixesArriveWhenMade';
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
import {
  clearRecordingNotification,
  installRecordingNotificationActions,
  buildRecordingNotificationPayload,
  startIndoorRecordingService,
  stopIndoorRecordingService,
} from '@/features/recording/lib/recordingNotification';
import { renderHook, act } from '@testing-library/react-native';
import { useTimer } from '@/features/recording/hooks/useTimer';
import { useRecordingMetrics } from '@/features/recording/hooks/useRecordingMetrics';
import { FfiFollowStatus, engine } from 'veloqrs';
import { sessionGuidanceCue } from '@/features/recording/lib/guidanceCue';
import { liveMock, settleVariants, useVariant } from '../__shared__/moduleVariants';
import { saveRecordingBackup } from '@/features/recording/lib/storage/recordingBackup';
import { BACKUP_INTERVAL_MS } from '@/features/recording/lib/constants';
import { ingestFix } from '@/features/recording/lib/fixIngestion';
import { setAutoPauseDetector } from '@/features/recording/lib/manualPause';
import { createAutoPauseDetector } from '@/features/recording/lib/autoPause';

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => {}),
      removeSetting: jest.fn(async () => {}),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('expo-modules-core', () =>
  require('../__shared__/moduleVariants').variants('expo-modules-core', [
    () => ({
      ...jest.requireActual('expo-modules-core'),
      requireOptionalNativeModule: jest.fn(() => mockNative),
    }),
    () => jest.requireActual('expo-modules-core'),
  ])
);

jest.mock('@/features/recording/lib/recordingNotification', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/recordingNotification',
    [
      () => ({
        nameRecordingChannel: jest.fn(),
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
      }),
      () => ({
        nameRecordingChannel: jest.fn(),
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
        locationServiceRunning: jest.fn(() => true),
      }),
      () => ({
        nameRecordingChannel: jest.fn(),
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
        locationServiceRunning: (...a: unknown[]) => mockLocationServiceRunning(...a),
        startIndoorRecordingService: jest.fn(() => false),
        stopIndoorRecordingService: jest.fn(),
      }),
      () => ({
        nameRecordingChannel: jest.fn(),
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
        locationServiceRunning: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/recording/lib/recordingNotification'),
      () => ({
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
        locationServiceRunning: jest.fn(async () => true),
        startIndoorRecordingService: jest.fn(() => true),
        stopIndoorRecordingService: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingBackup',
    [
      () => ({
        buildRecordingBackup: jest.fn(() => ({ startTime: 1 })),
        saveRecordingBackup: jest.fn(),
        clearRecordingBackup: jest.fn(),
      }),
      () => ({
        buildRecordingBackup: jest.fn(() => ({ startTime: 1 })),
        saveRecordingBackup: jest.fn(),
        loadRecordingBackup: jest.fn(async () => null),
        clearRecordingBackup: jest.fn(),
      }),
      () => ({
        ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
        loadRecordingBackup: jest.fn(async () => null),
        saveRecordingBackup: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
      () => ({
        ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
        saveRecordingBackup: jest.fn(async () => true),
      }),
    ]
  )
);

jest.mock('expo-location', () =>
  require('../__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
      startLocationUpdatesAsync: jest.fn(async () => undefined),
      stopLocationUpdatesAsync: jest.fn(async () => undefined),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
      watchPositionAsync: jest.fn(),
      startLocationUpdatesAsync: jest.fn(),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
      stopLocationUpdatesAsync: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
      startLocationUpdatesAsync: jest.fn(async () => undefined),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
      stopLocationUpdatesAsync: jest.fn(async () => undefined),
    }),
    () => jest.requireActual('expo-location'),
    () => ({
      ...jest.requireActual('expo-location'),
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
      watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
      startLocationUpdatesAsync: jest.fn(async () => undefined),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
      stopLocationUpdatesAsync: jest.fn(async () => undefined),
    }),
    () => ({
      ...jest.requireActual('expo-location'),
      watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
      Accuracy: { BestForNavigation: 6 },
    }),
  ])
);

jest.mock('expo-task-manager', () =>
  require('../__shared__/moduleVariants').variants('expo-task-manager', [
    () => ({
      ...jest.requireActual('expo-task-manager'),
      defineTask: jest.fn(),
      isTaskRegisteredAsync: jest.fn(async () => true),
    }),
    () => ({
      ...jest.requireActual('expo-task-manager'),
      defineTask: jest.fn(),
      isTaskRegisteredAsync: jest.fn(async () => false),
    }),
    () => jest.requireActual('expo-task-manager'),
  ])
);

jest.mock('@/shared/app/useAthlete', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/useAthlete',
    [
      () => jest.requireActual('@/shared/app/useAthlete'),
      () => ({ useAthlete: () => ({ data: null }) }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/liveActivity/bridge', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/liveActivity/bridge',
    [
      () => jest.requireActual('@/features/recording/lib/liveActivity/bridge'),
      () => ({
        isLiveActivitySupported: () => true,
        startNativeLiveActivity: (_attributes: string, state: string) => mockCards.push(state),
        updateNativeLiveActivity: (state: string) => mockCards.push(state),
        endNativeLiveActivity: () => undefined,
        endAllNativeLiveActivities: () => undefined,
        onLiveActivityControl: () => () => undefined,
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('../__shared__/veloqrsStub').withOverrides(),
      () => ({
        ...require('../__shared__/veloqrsStub'),
        routes: {
          followRoute: (...args: unknown[]) => mockFollow(...args),
          advanceRouteFollower: (...args: unknown[]) => mockAdvance(...args),
        },
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/liveActivity/controller', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/liveActivity/controller',
    [
      () => jest.requireActual('@/features/recording/lib/liveActivity/controller'),
      () => ({
        beginLiveActivity: jest.fn(),
        refreshLiveActivity: jest.fn(),
        finishLiveActivity: jest.fn(),
        dismissEndedLiveActivity: jest.fn(),
        reapOrphanedLiveActivities: jest.fn(),
        installLiveActivityControls: jest.fn(() => jest.fn()),
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/lib/backgroundLocation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/backgroundLocation',
    [
      () => jest.requireActual('@/features/recording/lib/backgroundLocation'),
      () => ({
        startBackgroundLocation: jest.fn(async () => undefined),
        stopBackgroundLocation: jest.fn(async () => undefined),
      }),
    ],
    1
  )
);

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

let restoreAddGpsPoint: () => void = () => {};

const started = Location.startLocationUpdatesAsync as jest.Mock;

const hasStarted = Location.hasStartedLocationUpdatesAsync as jest.Mock;

const watchPosition = Location.watchPositionAsync as jest.Mock;

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

const START = 1_000_000;

function startIndoor() {
  useRecordingStore.setState({
    status: 'recording',
    mode: 'indoor',
    startTime: START,
    pauseIntervals: [],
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

const mockNative = {
  addListener: jest.fn(() => ({ remove: () => {} })),
  isSupported: jest.fn(() => true),
  start: jest.fn(() => 'activity-1'),
  update: jest.fn(),
  end: jest.fn(),
  endAll: jest.fn(),
};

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

const permission = Location.getForegroundPermissionsAsync as jest.Mock;

const startService = Location.startLocationUpdatesAsync as jest.Mock;

const withoutScope = () => useUploadPermissionStore.getState().recordingWithoutScope;

const mockLocationServiceRunning = jest.fn();

const failed = () => useRecordingLiveStore.getState().backgroundTrackingFailed;

async function settleRecordingForegroundService(): Promise<void> {
  for (let i = 0; i < 40; i++) await Promise.resolve();
}

async function tick(): Promise<void> {
  await jest.advanceTimersByTimeAsync(SERVICE_WATCH_MS);
  await settleRecordingForegroundService();
}

const SERVICE_WATCH_MS = 3000;

let AppStateBackgroundedRideBackup: typeof import('react-native').AppState;

function setAppState(state: string): void {
  Object.defineProperty(AppStateBackgroundedRideBackup, 'currentState', {
    value: state,
    configurable: true,
  });
}

function liveRuntime() {
  jest.resetModules();
  AppStateBackgroundedRideBackup = require('react-native').AppState;
  const { useRecordingStore } = require('@/features/recording/stores/RecordingStore');
  const { useAuthStore } = require('@/shared/app/AuthStore');
  const backgroundLocation = require('@/features/recording/lib/backgroundLocation');
  const { saveRecordingBackup } = require('@/features/recording/lib/storage/recordingBackup') as {
    saveRecordingBackup: jest.Mock;
  };
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, isLoading: false });
  useRecordingStore.getState().startRecording('Ride', 'gps');
  const startTime: number = useRecordingStore.getState().startTime;
  const fixesAt = (...seconds: number[]) =>
    seconds.map((second) => ({
      coords: {
        latitude: 47.5 + (second * 5) / 111_320,
        longitude: 8.5,
        altitude: 400,
        accuracy: 5,
        speed: 5,
        heading: null,
      },
      timestamp: startTime + second * 1000,
    }));
  // A batch is handed over as its newest fix is made, on a phone with a correct clock.
  const handleBackgroundLocations = (locations: { timestamp: number }[]) => {
    jest.spyOn(Date, 'now').mockReturnValue(Math.max(...locations.map((l) => l.timestamp)));
    return backgroundLocation.handleBackgroundLocations(locations);
  };
  return { useRecordingStore, handleBackgroundLocations, saveRecordingBackup, fixesAt };
}

const mockCards: string[] = [];

function lastCard(): { status: string; frozenElapsedS: number; timerFrom: number } {
  return JSON.parse(mockCards[mockCards.length - 1]);
}

const translate = (_key: string, fallback: string) => fallback;

function start(): void {
  useRecordingStore.getState().startRecording('Ride', 'gps');
}

async function advance(ms: number): Promise<void> {
  await act(() => {
    jest.advanceTimersByTime(ms);
  });
}

const mockFollow = jest.fn();

const mockAdvance = jest.fn();

const TURNS = [{ alongM: 300, angleDeg: 90, lat: 1, lng: 2 }];

const live = () => useRecordingLiveStore.getState();

const fix = (latitude: number) => live().setFix({ latitude, longitude: 6.6 }, 5);

const record = (alongM: number, status = FfiFollowStatus.OnRoute) => ({
  alongM,
  remainingM: 1000 - alongM,
  status,
  crossTrackM: 80,
});

let followers: Record<string, { id: string; turns: () => unknown[] }>;

let uninstall: () => void;

function startFollowedRide(routeId = 'a'): void {
  live().setRouteChoice('Ride', routeId);
  useRecordingStore.getState().startRecording('Ride', 'gps');
}

const T = 1_700_000_000_000;

function fixStaleFirstFix(offsetMs: number, latitude: number) {
  return {
    latitude,
    longitude: 8,
    altitude: 400,
    speed: 0,
    heading: 0,
    accuracy: 5,
    timestamp: T + offsetMs,
  };
}

const STARTBackgroundedIndoorRide = 1_700_000_000_000;

async function settleBackgroundedIndoorRide(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

function wallClockAt(secondsIn: number): void {
  jest.setSystemTime(STARTBackgroundedIndoorRide + secondsIn * 1000);
}

function sensor(kind: 'heartrate' | 'power' | 'cadence', value: number, secondsIn: number): void {
  wallClockAt(secondsIn);
  useRecordingStore.getState().setSensorSample(kind, value);
}

const saved = liveMock(() => saveRecordingBackup as jest.Mock);

afterAll(settleVariants);

describe('RecordingStore', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('expo-modules-core', 0);
    useVariant('@/features/recording/lib/recordingNotification', 0);
    useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    useVariant('expo-location', 0);
    useVariant('expo-task-manager', 0);
    useVariant('@/shared/app/useAthlete', 1);
    useVariant('@/features/recording/lib/liveActivity/bridge', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/recording/lib/liveActivity/controller', 0);
    useVariant('@/features/recording/lib/backgroundLocation', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('RecordingStore', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 0);
      useVariant('expo-modules-core', 0);
      useVariant('@/features/recording/lib/recordingNotification', 0);
      useVariant('@/features/recording/lib/storage/recordingBackup', 0);
      useVariant('expo-location', 0);
      useVariant('expo-task-manager', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    describe('RecordingStore', () => {
      beforeEach(() => {
        resetStore();
        jest.restoreAllMocks();
        restoreAddGpsPoint = fixesArriveWhenMade();
      });

      afterEach(() => restoreAddGpsPoint());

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

        it('keeps a week plan line apart from the paired event', () => {
          useRecordingStore.getState().startRecording('Run', 'gps', undefined, 'line-1');
          expect(useRecordingStore.getState().lineId).toBe('line-1');
          expect(useRecordingStore.getState().pairedEventId).toBeNull();
          useRecordingStore.getState().startRecording('Run', 'gps', 42);
          expect(useRecordingStore.getState().lineId).toBeNull();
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
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );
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

        describe('against a phone clock that differs from the fix clock', () => {
          const T = 1_700_000_000_000;

          beforeEach(() => {
            restoreAddGpsPoint();
            jest.useFakeTimers({ now: T });
          });

          afterEach(() => {
            jest.useRealTimers();
            restoreAddGpsPoint = fixesArriveWhenMade();
          });

          // One fix a second stamped with true time, the phone clock `skewMs` off it.
          const ride = (skewMs: number, seconds: number, firstFix = 1) => {
            jest.setSystemTime(T + skewMs);
            useRecordingStore.getState().startRecording('Ride', 'gps');
            for (let i = 0; i < seconds; i++) {
              jest.setSystemTime(T + skewMs + (i + firstFix) * 1000);
              useRecordingStore
                .getState()
                .addGpsPoint(
                  makePoint({ latitude: 45 + i * 0.00005, timestamp: T + (i + firstFix) * 1000 })
                );
            }
            return useRecordingStore.getState();
          };

          it('records every fix after the first when the phone clock is ahead', () => {
            const { streams } = ride(600_000, 60);
            expect(streams.time).toHaveLength(59);
            expect(streams.time[0]).toBeLessThan(5);
            expect(streams.time.at(-1)).toBe(60);
          });

          it('opens no empty minutes when the phone clock is behind', () => {
            const { streams } = ride(-600_000, 60);
            expect(streams.time[0]).toBeLessThan(5);
            expect(streams.time).toHaveLength(59);
          });

          it('places fixes by their own time on a correct clock', () => {
            const state = ride(0, 5);
            expect(state.fixClock.offset).toBe(0);
            expect(state.streams.time).toEqual([1, 2, 3, 4, 5]);
          });

          it('treats a clock a few seconds off as correct', () => {
            const state = ride(2500, 5);
            expect(state.fixClock.offset).toBe(0);
            expect(state.streams.time).toEqual([0.5, 1.5, 2.5]);
          });

          it('still drops a cached fix from before the ride on a correct clock', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            const start = useRecordingStore.getState().startTime!;
            const add = (timestamp: number) => {
              jest.setSystemTime(Math.max(timestamp, start));
              useRecordingStore.getState().addGpsPoint(makePoint({ timestamp }));
            };
            add(start - 600_000);
            add(start + 1000);
            add(start + 2000);
            expect(useRecordingStore.getState().streams.time).toEqual([1, 2]);
          });

          it('drops a cached fix amid live fixes on a clock that is ahead', () => {
            ride(600_000, 3);
            const before = useRecordingStore.getState().streams.time.length;
            jest.setSystemTime(T + 600_000 + 10_000);
            useRecordingStore.getState().addGpsPoint(makePoint({ timestamp: T - 300_000 }));
            expect(useRecordingStore.getState().streams.time).toHaveLength(before);
          });

          it('does not let a late background batch lower the standing offset', () => {
            ride(-600_000, 5);
            expect(useRecordingStore.getState().fixClock.offset).toBe(600_000);
            // Handed over 30 s after its newest fix was made.
            jest.setSystemTime(T - 600_000 + 40_000);
            useRecordingStore.getState().observeFixClock(T + 10_000);
            expect(useRecordingStore.getState().fixClock.offset).toBe(600_000);
          });

          it('does not finish a timed step early when the phone clock is behind', () => {
            jest.setSystemTime(T - 600_000);
            useRecordingStore.getState().startRecording('Ride', 'gps');
            useRecordingStore.getState().followWorkout({
              name: 'Plan',
              lines: [
                { kind: 'work', text: 'Warm up', durationSeconds: 600 },
                { kind: 'work', text: 'Main', durationSeconds: 600 },
              ],
            });
            for (let i = 1; i <= 5; i++) {
              jest.setSystemTime(T - 600_000 + i * 1000);
              useRecordingStore
                .getState()
                .addGpsPoint(makePoint({ latitude: 45 + i * 0.00005, timestamp: T + i * 1000 }));
            }
            expect(useRecordingStore.getState().streams.time.length).toBeGreaterThan(0);
            expect(useRecordingStore.getState().workout?.follow.index).toBe(0);
          });

          it('puts an auto-pause at the stop on the phone clock when it is ahead', () => {
            setAutoPauseDetector(
              createAutoPauseDetector({
                enabled: true,
                speedThreshold: 1,
                durationThreshold: 5000,
              })
            );
            try {
              jest.setSystemTime(T + 600_000);
              useRecordingStore.getState().startRecording('Ride', 'gps');
              const fixAt = (second: number, speed: number) => {
                jest.setSystemTime(T + 600_000 + second * 1000);
                ingestFix(
                  {
                    latitude: 45 + second * 0.00005,
                    longitude: 10,
                    altitude: 100,
                    accuracy: 5,
                    altitudeAccuracy: 5,
                    heading: 0,
                    speed,
                  },
                  T + second * 1000,
                  { drivesAutoPause: true }
                );
              };
              for (let s = 1; s <= 120; s++) fixAt(s, 5);
              for (let s = 121; s <= 180; s++) fixAt(s, 0);
              for (let s = 181; s <= 190; s++) fixAt(s, 5);
              const { pauseIntervals, status } = useRecordingStore.getState();
              expect(status).toBe('recording');
              expect(pauseIntervals).toHaveLength(1);
              expect(pauseIntervals[0].start).toBeCloseTo(121, 0);
              expect(pauseIntervals[0].end - pauseIntervals[0].start).toBeCloseTo(60, 0);
            } finally {
              setAutoPauseDetector(null);
            }
          });

          it('resets the offset when a new ride starts', () => {
            ride(600_000, 5);
            expect(useRecordingStore.getState().fixClock.offset).toBe(-600_000);
            useRecordingStore.getState().reset();
            useRecordingStore.getState().startRecording('Ride', 'gps');
            expect(useRecordingStore.getState().fixClock.offset).toBe(0);
          });
        });

        describe('when the phone clock is set during a ride', () => {
          const T = 1_700_000_000_000;
          // Phone clock minus boot clock: the boot clock never steps, so a step moves this.
          let phoneAheadOfBoot = 0;
          let phoneNow = T;

          beforeEach(() => {
            restoreAddGpsPoint();
            jest.useFakeTimers({ now: T });
            phoneAheadOfBoot = 0;
            phoneNow = T;
            jest
              .spyOn(engine, 'bootElapsedMs')
              .mockImplementation(() => Date.now() - phoneAheadOfBoot);
          });

          afterEach(() => {
            jest.useRealTimers();
            restoreAddGpsPoint = fixesArriveWhenMade();
          });

          const tick = (seconds: number) => {
            phoneNow += seconds * 1000;
            jest.setSystemTime(phoneNow);
          };
          const step = (ms: number) => {
            phoneAheadOfBoot += ms;
            phoneNow += ms;
            jest.setSystemTime(phoneNow);
          };
          const fix = (i: number) => {
            tick(1);
            useRecordingStore
              .getState()
              .addGpsPoint(makePoint({ latitude: 45 + i * 0.00005, timestamp: phoneNow }));
          };
          const largestGap = (time: number[]) =>
            Math.max(...time.slice(1).map((t, i) => t - time[i]!));

          // Fixes stamped by the receiver, whose clock the phone's being set does not move.
          const receiverNow = () => phoneNow - phoneAheadOfBoot;
          const receiverBatch = (from: number, count: number) => {
            const store = useRecordingStore.getState();
            const points = [];
            for (let i = from; i < from + count; i++) {
              tick(1);
              points.push(makePoint({ latitude: 45 + i * 0.00005, timestamp: receiverNow() }));
            }
            store.observeFixClock(points[points.length - 1]!.timestamp);
            for (const point of points) store.addGpsPoint(point, { batch: true });
          };

          it.each([600_000, -600_000])(
            'keeps every background fix of a receiver clock when the phone is set by %d ms',
            (ms) => {
              useRecordingStore.getState().startRecording('Ride', 'gps');
              for (let i = 0; i < 3; i++) receiverBatch(i * 10, 10);
              step(ms);
              for (let i = 3; i < 6; i++) receiverBatch(i * 10, 10);
              const { time } = useRecordingStore.getState().streams;
              expect(time.length).toBeGreaterThanOrEqual(58);
              expect(time.at(-1)).toBeGreaterThan(58);
              expect(time.at(-1)).toBeLessThan(62);
              expect(largestGap(time)).toBeLessThan(2);
            }
          );

          it('keeps recording after the clock is set back', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            for (let i = 0; i < 30; i++) fix(i);
            step(-600_000);
            for (let i = 30; i < 60; i++) fix(i);
            const { time } = useRecordingStore.getState().streams;
            expect(time.length).toBeGreaterThanOrEqual(58);
            expect(time.at(-1)).toBeGreaterThan(58);
            expect(time.at(-1)).toBeLessThan(62);
          });

          it('opens no hole when the clock is set forward', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            for (let i = 0; i < 30; i++) fix(i);
            step(600_000);
            for (let i = 30; i < 60; i++) fix(i);
            const { time } = useRecordingStore.getState().streams;
            expect(time.at(-1)).toBeGreaterThan(58);
            expect(time.at(-1)).toBeLessThan(62);
            expect(largestGap(time)).toBeLessThan(2);
          });

          it('keeps sampling indoors after the clock is set back', () => {
            useRecordingStore.getState().startRecording('WeightTraining', 'indoor');
            for (let i = 0; i < 30; i++) {
              tick(1);
              useRecordingStore.getState().addIndoorSample();
            }
            step(-600_000);
            for (let i = 0; i < 30; i++) {
              tick(1);
              useRecordingStore.getState().addIndoorSample();
            }
            const { time } = useRecordingStore.getState().streams;
            expect(time).toHaveLength(60);
            expect(time.at(-1)).toBeCloseTo(60, 0);
          });

          it('closes a pause open across a step with its real length', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            tick(10);
            useRecordingStore.getState().pauseRecording();
            tick(5);
            step(600_000);
            tick(5);
            useRecordingStore.getState().resumeRecording();
            const state = useRecordingStore.getState();
            expect(state.pausedDuration).toBeGreaterThan(9_000);
            expect(state.pausedDuration).toBeLessThan(11_000);
            expect(state.pauseIntervals[0]!.start).toBeCloseTo(10, 0);
            expect(state.pauseIntervals[0]!.end).toBeCloseTo(20, 0);
          });

          it('reads the same moving clock just before and just after a step', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            tick(30);
            useRecordingStore.getState().observeClock();
            const before = movingMsAt(useRecordingStore.getState(), Date.now());
            step(-600_000);
            useRecordingStore.getState().observeClock();
            const after = movingMsAt(useRecordingStore.getState(), Date.now());
            expect(Math.abs(after - before)).toBeLessThan(100);
          });

          it('keeps the session id where the ride started while the start time moves', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            const { sessionId, startTime } = useRecordingStore.getState();
            expect(sessionId).toBe(startTime);
            tick(30);
            step(5_000);
            useRecordingStore.getState().observeClock();
            tick(30);
            step(-600_000);
            useRecordingStore.getState().observeClock();
            expect(useRecordingStore.getState().startTime).toBe(startTime! - 595_000);
            expect(useRecordingStore.getState().sessionId).toBe(sessionId);
          });

          it('marks the ride saved by its session id after a step', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            const { sessionId, athleteId } = useRecordingStore.getState();
            tick(30);
            step(5_000);
            useRecordingStore.getState().observeClock();
            useRecordingStore.getState().stopRecording();
            useRecordingStore.getState().markSavedToLibrary(athleteId as string, sessionId!);
            expect(useRecordingStore.getState().savedToLibrary).toBe(true);
          });

          it('shifts nothing when the phone sleeps and its clock keeps pace', () => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            const { startTime } = useRecordingStore.getState();
            tick(600);
            useRecordingStore.getState().observeClock();
            expect(useRecordingStore.getState().startTime).toBe(startTime);
          });
        });

        describe('across a pause', () => {
          const ridePausedAndMoved = (resume: (at: number) => void) => {
            const store = useRecordingStore;
            store.getState().startRecording('Ride', 'gps');
            const t0 = store.getState().startTime!;
            store.getState().addGpsPoint(makePoint({ latitude: 45.0, timestamp: t0 + 1000 }));
            store.getState().addGpsPoint(makePoint({ latitude: 45.001, timestamp: t0 + 11_000 }));
            store.getState().pauseRecording(t0 + 12_000);
            resume(t0 + 912_000);
            // 0.09 degrees of latitude is about 10 km, covered in 900 s while paused
            store.getState().addGpsPoint(makePoint({ latitude: 45.091, timestamp: t0 + 913_000 }));
            store.getState().addGpsPoint(makePoint({ latitude: 45.0911, timestamp: t0 + 923_000 }));
            return store.getState().streams;
          };

          it('adds no distance for ground covered while paused by hand', () => {
            const streams = ridePausedAndMoved((at) =>
              useRecordingStore.getState().resumeRecording(at)
            );
            const [, beforePause, anchor, next] = streams.distance;
            expect(anchor).toBe(beforePause);
            expect(streams.speed[2]).toBeLessThan(20);
            expect(next - anchor).toBeGreaterThan(10);
            expect(next - anchor).toBeLessThan(12);
          });

          it('keeps the short distance covered before an automatic resume', () => {
            const streams = ridePausedAndMoved((at) =>
              useRecordingStore.getState().resumeRecording(at, { continuous: true })
            );
            const [, beforePause, afterResume] = streams.distance;
            expect(afterResume - beforePause).toBeGreaterThan(9000);
          });
        });

        it('accumulates distance over multiple points', () => {
          useRecordingStore.getState().startRecording('Ride', 'gps');
          const startTime = useRecordingStore.getState().startTime!;

          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );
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

          useRecordingStore.getState().addGpsPoint(
            makePoint({
              latitude: 45.0,
              longitude: 10.0,
              speed: null,
              timestamp: startTime + 1000,
            })
          );
          useRecordingStore.getState().addGpsPoint(
            makePoint({
              latitude: 45.001,
              longitude: 10.0,
              speed: null,
              timestamp: startTime + 11_000,
            })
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
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );
          // ~111m in 1s = 111 m/s - far above the cycling ceiling, must be dropped
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 2000 })
            );

          const { streams } = useRecordingStore.getState();
          expect(streams.time).toHaveLength(1);
          expect(streams.distance).toHaveLength(1);
        });

        it('re-anchors when the first fix was a cold-fix snap and later fixes agree with each other', () => {
          useRecordingStore.getState().startRecording('Ride', 'gps');
          const startTime = useRecordingStore.getState().startTime!;

          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );
          // Real fixes begin ~2 km north, moving 5 m/s east.
          const metresPerDegLon = 111_320 * Math.cos((45.018 * Math.PI) / 180);
          for (let i = 1; i <= 60; i++) {
            useRecordingStore.getState().addGpsPoint(
              makePoint({
                latitude: 45.018,
                longitude: 10.0 + (i * 5) / metresPerDegLon,
                timestamp: startTime + 1000 + i * 1000,
              })
            );
          }

          const { streams } = useRecordingStore.getState();
          expect(streams.time.length).toBeGreaterThanOrEqual(58);
          expect(streams.distance[streams.distance.length - 1]).toBeLessThan(400);
        });

        it('keeps the first fix after an indoor stretch: delta and dt share the last positioned fix', () => {
          useRecordingStore.getState().startRecording('Run', 'gps');
          const startTime = useRecordingStore.getState().startTime!;

          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );

          jest.spyOn(Date, 'now').mockReturnValue(startTime + 1_800_000);
          useRecordingStore.getState().setSensorSample('heartrate', 140);
          useRecordingStore.getState().addIndoorSample();

          // ~111m from the last fix, 1s after the indoor sample, 1799s after the fix
          useRecordingStore.getState().addGpsPoint(
            makePoint({
              latitude: 45.001,
              longitude: 10.0,
              speed: null,
              timestamp: startTime + 1_801_000,
            })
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
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: startTime + 1000 })
            );
          // ~111m in 5s = 22 m/s - plausible on a bike, impossible on foot
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.001, longitude: 10.0, timestamp: startTime + 6000 })
            );
          expect(useRecordingStore.getState().streams.time).toHaveLength(1);

          useRecordingStore.getState().reset();
          useRecordingStore.getState().startRecording('Ride', 'gps');
          const rideStart = useRecordingStore.getState().startTime!;
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0, longitude: 10.0, timestamp: rideStart + 1000 })
            );
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.001, longitude: 10.0, timestamp: rideStart + 6000 })
            );
          expect(useRecordingStore.getState().streams.time).toHaveLength(2);
        });

        it('stores the receiver speed across a position jump over a gap', () => {
          useRecordingStore.getState().startRecording('Ride', 'gps');
          const startTime = useRecordingStore.getState().startTime!;
          const metresPerDegLat = 111_195;
          const step = 6.7 / metresPerDegLat;

          useRecordingStore
            .getState()
            .addGpsPoint(makePoint({ latitude: 45.0, speed: 6.7, timestamp: startTime + 1000 }));
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0 + step, speed: 6.7, timestamp: startTime + 2000 })
            );
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: 45.0 + 2 * step, speed: 6.7, timestamp: startTime + 3000 })
            );
          const jumpTo = 45.0 + 2 * step + 345 / metresPerDegLat;
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: jumpTo, speed: 6.7, timestamp: startTime + 13_000 })
            );
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: jumpTo + step, speed: 6.7, timestamp: startTime + 14_000 })
            );
          useRecordingStore
            .getState()
            .addGpsPoint(
              makePoint({ latitude: jumpTo + 2 * step, speed: 6.7, timestamp: startTime + 15_000 })
            );

          const { streams } = useRecordingStore.getState();
          expect(streams.speed).toHaveLength(6);
          for (const speed of streams.speed) {
            expect(Math.abs(speed - 6.7) / 6.7).toBeLessThan(0.1);
          }
          expect(streams.distance[3] - streams.distance[2]).toBeCloseTo(345, -1);
        });

        it.each([
          ['null', null],
          ['-1', -1],
        ])(
          'derives the stored speed from position when the receiver reports %s',
          (_label, reported) => {
            useRecordingStore.getState().startRecording('Ride', 'gps');
            const startTime = useRecordingStore.getState().startTime!;
            const metresPerDegLat = 111_195;

            useRecordingStore
              .getState()
              .addGpsPoint(
                makePoint({ latitude: 45.0, speed: reported, timestamp: startTime + 1000 })
              );
            useRecordingStore.getState().addGpsPoint(
              makePoint({
                latitude: 45.0 + 345 / metresPerDegLat,
                speed: reported,
                timestamp: startTime + 11_000,
              })
            );

            expect(useRecordingStore.getState().streams.speed[1]).toBeCloseTo(34.5, 0);
          }
        );

        it('stores the receiver speed on a run when a fix is 4 m off the line', () => {
          useRecordingStore.getState().startRecording('Run', 'gps');
          const startTime = useRecordingStore.getState().startTime!;
          const metresPerDegLon = 111_195 * Math.cos((45 * Math.PI) / 180);

          useRecordingStore.getState().addGpsPoint(
            makePoint({
              latitude: 45.0,
              longitude: 10.0,
              speed: 3.3,
              timestamp: startTime + 1000,
            })
          );
          useRecordingStore.getState().addGpsPoint(
            makePoint({
              latitude: 45.0,
              longitude: 10.0 + 4 / metresPerDegLon,
              speed: 3.3,
              timestamp: startTime + 2000,
            })
          );

          const { streams } = useRecordingStore.getState();
          expect(streams.speed[1]).toBe(3.3);
          expect(streams.distance[1]).toBeCloseTo(4, 0);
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
        /// Scenario: the athlete presses Lap twice with no sample between,
        /// then rides on and presses it again.
        ///
        /// Expected behaviour: the second lap holds no sample, and the third
        /// starts after the first lap's last sample, so the writer summarises
        /// no sample twice.
        it('keeps an empty and a subsequent lap separate from previous samples', () => {
          const dateNowSpy = jest.spyOn(Date, 'now');
          dateNowSpy.mockReturnValue(1000);
          useRecordingStore.getState().startRecording('Ride', 'indoor');
          dateNowSpy.mockReturnValue(2000);
          useRecordingStore.getState().addIndoorSample();
          useRecordingStore.getState().addLap();
          useRecordingStore.getState().addLap();
          [3000, 4000].forEach((at) => {
            dateNowSpy.mockReturnValue(at);
            useRecordingStore.getState().addIndoorSample();
          });
          useRecordingStore.getState().addLap();

          const bounds = useRecordingStore.getState().laps.map((l) => [l.startIndex, l.endIndex]);
          expect(bounds).toEqual([
            [0, 0],
            [1, 0],
            [1, 2],
          ]);
        });

        describe('power samples', () => {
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

          it('keeps a fresh 0 W reading as coasting', () => {
            recordPower([200, 0, 0, 200]);
            expect(useRecordingStore.getState().streams.power).toEqual([200, 0, 0, 200]);
          });

          it('leaves a stale sample out of the stream', () => {
            recordPower([200, null, 200]);
            expect(useRecordingStore.getState().streams.power).toEqual([200, null, 200]);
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

        it('bounds a lap on both clocks across a pause', () => {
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

          const { laps } = useRecordingStore.getState();
          expect(laps[0].endTime).toBe(65); // wall clock
          expect(laps[0].movingEndTime).toBe(5); // 65 s wall less 60 s paused
          expect([laps[0].startIndex, laps[0].endIndex]).toEqual([0, 2]);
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
          expect(totals.elevationGain).toBeCloseTo(streamTotals(streams).elevationGain, 6);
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
        /// Expected behaviour: after every fix the live gain is what a scan of
        /// the same samples gives, and the walk ends on the engine's 9.1 m rather
        /// than the 344 m of summed steps.
        it('read the gain a scan gives the same fixes, on a jittered phone altitude', () => {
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
            expect(totals.elevationGain).toBe(streamTotals(streams).elevationGain);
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
          expect(useRecordingStore.getState()._lastRawFix?.latitude).toBe(
            rawFix(0, 0, null).latitude
          );
        });
      });
    });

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

      it('adds no distance for the time paused, only the moving second after a resume', () => {
        jest.spyOn(Date, 'now').mockReturnValue(START);
        useRecordingStore.getState().setSensorSample('speed', 3);
        sampleAt(1000);
        sampleAt(2000);
        // Pause at 2 s, sit for 600 s, resume, and run at 3 m/s again.
        jest.spyOn(Date, 'now').mockReturnValue(START + 2000);
        useRecordingStore.getState().pauseRecording();
        jest.spyOn(Date, 'now').mockReturnValue(START + 602_000);
        useRecordingStore.getState().resumeRecording();
        useRecordingStore.getState().setSensorSample('speed', 3);
        sampleAt(603_000);
        const { distance } = useRecordingStore.getState().streams;
        expect(distance).toHaveLength(3);
        expect(distance[2]).toBeCloseTo(6, 5);
      });

      it('caps a stretch with no sample and no pause at the stale limit', () => {
        jest.spyOn(Date, 'now').mockReturnValue(START);
        useRecordingStore.getState().setSensorSample('speed', 3);
        sampleAt(1000);
        sampleAt(2000);
        // Nothing sampled for 60 s with no pause, then a fresh speed at the next tick.
        jest.spyOn(Date, 'now').mockReturnValue(START + 61_000);
        useRecordingStore.getState().setSensorSample('speed', 3);
        sampleAt(62_000);
        const { distance } = useRecordingStore.getState().streams;
        expect(distance).toHaveLength(3);
        expect(distance[2] - distance[1]).toBeCloseTo((3 * SENSOR_STALE_MS) / 1000, 5);
      });
    });

    /** An array that says how many of its elements were looked at. */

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
      });
    });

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
  });

  describe('orphanedRecordingNotification', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 1);
      useVariant('@/features/recording/lib/storage/recordingBackup', 1);
      useVariant('expo-location', 1);
      useVariant('expo-task-manager', 1);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: a ride ends abnormally. The app is force-stopped, or crashes, or is
     * reinstalled over. `stopSession` never runs, so nothing lets the recording
     * notification go, and `manager.notify` handed ownership of it to the app
     * rather than to the service, so neither the service dying nor the process
     * dying takes it down.
     *
     * Expected behaviour: the next launch reaps it, the way the iOS Live Activity
     * is reaped. A restored ride that is still live keeps its notification and
     * re-adopts it instead.
     */

    describe('a recording notification with no ride behind it', () => {
      let uninstall: (() => void) | null = null;

      beforeEach(() => {
        jest.clearAllMocks();
        useRecordingStore.getState().reset();
      });

      afterEach(() => {
        uninstall?.();
        uninstall = null;
        useRecordingStore.getState().reset();
      });

      it('is cancelled on the next launch', () => {
        uninstall = installRecordingSession();
        expect(clearRecordingNotification).toHaveBeenCalledTimes(1);
      });

      it('is kept and re-adopted when the restored ride is still live', () => {
        useRecordingStore.getState().startRecording('Ride', 'gps');
        jest.clearAllMocks();

        uninstall = installRecordingSession();

        expect(clearRecordingNotification).not.toHaveBeenCalled();
        expect(installRecordingNotificationActions).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('recordingForegroundService', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 2);
      useVariant('@/features/recording/lib/storage/recordingBackup', 0);
      useVariant('expo-location', 0);
      useVariant('expo-task-manager', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the location foreground service comes up a moment after it is asked
     * for, and the one check that decides whether to warn happens before it does.
     * The athlete is then told "Could not start GPS tracking. Try pausing and
     * resuming." for a ride that is recording perfectly well, which invites them to
     * interfere with a working session.
     *
     * Expected behaviour: the warning is not a latch. The session keeps asking while
     * the ride is live, clears the warning the moment the service is found running,
     * and raises it again if the service later dies. A state that can only ever be
     * entered is not a state, and the same shape hid the original bug on the
     * detection side.
     */

    /** Run the watchdog's next tick and let its promises resolve. */

    describe('the tracking warning is re-decided, not latched', () => {
      let uninstall: () => void;

      beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({
          remove: jest.fn(),
        })) as never);
        useRecordingStore.getState().reset();
        useRecordingLiveStore.getState().reset();
        uninstall = installRecordingSession();
      });

      afterEach(() => {
        uninstall();
        useRecordingStore.getState().reset();
        jest.useRealTimers();
        jest.restoreAllMocks();
      });

      it('clears the warning once a slow service is found running', async () => {
        // False at the start, which is the 6-in-15 shape, then true a moment later.
        mockLocationServiceRunning.mockResolvedValue(false);
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await settleRecordingForegroundService();
        await jest.advanceTimersByTimeAsync(3000);
        await settleRecordingForegroundService();
        expect(failed()).toBe(true);

        mockLocationServiceRunning.mockResolvedValue(true);
        await tick();
        expect(failed()).toBe(false);
      });

      it('raises it again if the service later dies, so it is not a one-way door either way', async () => {
        mockLocationServiceRunning.mockResolvedValue(true);
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await settleRecordingForegroundService();
        expect(failed()).toBe(false);

        mockLocationServiceRunning.mockResolvedValue(false);
        await tick();
        expect(failed()).toBe(true);
      });

      it('re-arms a service it finds gone rather than only re-labelling it', async () => {
        mockLocationServiceRunning.mockResolvedValue(true);
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await settleRecordingForegroundService();
        const armedOnce = (Location.startLocationUpdatesAsync as jest.Mock).mock.calls.length;

        mockLocationServiceRunning.mockResolvedValue(false);
        await tick();
        expect((Location.startLocationUpdatesAsync as jest.Mock).mock.calls.length).toBeGreaterThan(
          armedOnce
        );
      });

      it('keeps watching the service when the foreground watch is refused', async () => {
        (Location.watchPositionAsync as jest.Mock).mockRejectedValueOnce(
          new Error('LocationSettingsUnsatisfiedException')
        );
        mockLocationServiceRunning.mockResolvedValue(false);
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await settleRecordingForegroundService();
        await tick();
        expect(failed()).toBe(true);
      });

      it('says nothing when it cannot tell, rather than guessing', async () => {
        mockLocationServiceRunning.mockResolvedValue(null);
        useRecordingStore.getState().startRecording('Ride', 'gps');
        await settleRecordingForegroundService();
        await tick();
        expect(failed()).toBe(false);
      });
    });
  });

  describe('backgroundedRideBackup', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 3);
      useVariant('@/features/recording/lib/storage/recordingBackup', 2);
      useVariant('expo-location', 2);
      useVariant('expo-task-manager', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: a rider leaves the app mid-ride and the process stays alive. The
     * foreground service keeps delivering fixes into the live store, but React
     * Native pauses JS timers while the host is backgrounded, so the periodic
     * backup timer never fires.
     *
     * Expected behaviour: the backup is written on the way out, and each batch
     * that arrives while the app is not in front persists the ride once an
     * interval has passed since the last write, by the fixes' own timestamps.
     */

    // Each test resets the module registry, so the runtime's own `AppState` is the
    // one the code under test reads.

    describe('the crash backup of a backgrounded ride', () => {
      afterEach(() => {
        setAppState('active');
        jest.restoreAllMocks();
      });

      it('persists a batch that reaches a live store while the app is in the background', async () => {
        const rt = liveRuntime();
        setAppState('background');

        await rt.handleBackgroundLocations(rt.fixesAt(20, 21, 22));

        expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(1);
        expect(rt.saveRecordingBackup.mock.calls[0][0].streams.time).toEqual([20, 21, 22]);
      });

      it('leaves the write to the foreground timer while the app is in front', async () => {
        const rt = liveRuntime();
        setAppState('active');

        await rt.handleBackgroundLocations(rt.fixesAt(20));

        expect(rt.saveRecordingBackup).not.toHaveBeenCalled();
      });

      it('writes at most once an interval, measured by the fixes', async () => {
        const rt = liveRuntime();
        setAppState('background');

        await rt.handleBackgroundLocations(rt.fixesAt(20));
        await rt.handleBackgroundLocations(rt.fixesAt(21));
        await rt.handleBackgroundLocations(rt.fixesAt(34));
        expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(1);

        await rt.handleBackgroundLocations(rt.fixesAt(35));
        expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(2);
        expect(rt.saveRecordingBackup.mock.calls[1][0].streams.time).toEqual([20, 21, 34, 35]);
      });
    });
  });

  describe('movingTimeThroughAPause', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 4);
      useVariant('@/features/recording/lib/storage/recordingBackup', 3);
      useVariant('expo-location', 3);
      useVariant('expo-task-manager', 2);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/recording/lib/liveActivity/bridge', 1);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: an athlete pauses a ride, waits, and resumes, while the screen, the
     * notification and the Live Activity all show the ride.
     * Expected behaviour: moving time and lap time freeze on every surface through
     * the pause and carry on from the same value on resume, and the live averages
     * and calories divide by the time spent moving, as the saved ride does.
     */

    describe('moving time through a pause', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(1_700_000_000_000);
        useRecordingStore.getState().reset();
      });

      afterEach(() => {
        useRecordingStore.getState().reset();
        jest.useRealTimers();
      });

      it('freezes the screen timer while paused and does not jump on resume', async () => {
        start();
        const { result, rerender } = await renderHook(() => useTimer());
        await advance(30_000);
        expect(result.current.movingTime).toBe(30);

        await act(() => useRecordingStore.getState().pauseRecording());
        // The screen keeps re-rendering through a pause: the metrics tick runs
        // whatever the status.
        await advance(60_000);
        await rerender({});
        expect(result.current.movingTime).toBe(30);
        expect(result.current.formattedMoving).toBe('0:30');

        await advance(240_000);
        await rerender({});
        expect(result.current.movingTime).toBe(30);

        await act(() => useRecordingStore.getState().resumeRecording());
        await rerender({});
        expect(result.current.movingTime).toBe(30);

        await advance(10_000);
        expect(result.current.movingTime).toBe(40);
      });

      it('gives the screen, the notification and the store one moving time mid-pause', async () => {
        start();
        const { result, rerender } = await renderHook(() => useTimer());
        await advance(30_000);
        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(300_000);
        await rerender({});

        const now = Date.now();
        const state = useRecordingStore.getState();
        const payload = buildRecordingNotificationPayload(state, {
          translate,
          isMetric: true,
          now,
        });
        expect(movingMsAt(state, now)).toBe(30_000);
        expect(payload?.elapsedText).toBe('Paused · 0:30');
        expect(result.current.movingTime).toBe(30);
      });

      it('counts a closed pause once and an open pause once', async () => {
        start();
        await advance(20_000);
        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(10_000);
        await act(() => useRecordingStore.getState().resumeRecording());
        await advance(20_000);
        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(15_000);
        expect(movingMsAt(useRecordingStore.getState(), Date.now())).toBe(40_000);
      });

      it('holds the finished times on a stopped ride rather than zero or a running clock', async () => {
        start();
        const { result, rerender } = await renderHook(() => useTimer());
        await advance(30_000);
        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(10_000);
        await act(() => useRecordingStore.getState().stopRecording());
        await advance(600_000);
        await rerender({});

        expect(result.current.movingTime).toBe(30);
        expect(result.current.elapsedTime).toBe(40);
      });
    });

    describe('live averages over moving time', () => {
      const NOW = 1_700_000_000_000;

      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(NOW);
        useRecordingStore.getState().reset();
      });

      afterEach(() => {
        useRecordingStore.getState().reset();
        jest.useRealTimers();
      });

      function rideWithACafeStop(extra: Record<string, unknown> = {}) {
        // 20 km in 60 min of wall clock, 20 of them at a café: 40 min moving.
        useRecordingStore.setState({
          status: 'recording',
          activityType: 'Ride',
          mode: 'gps',
          startTime: NOW - 3_600_000,
          pausedDuration: 1_200_000,
          pauseIntervals: [{ start: 1200, end: 2400 }],
          streams: {
            time: [0, 1200, 2400, 3600],
            latlng: [],
            altitude: [NaN, NaN, NaN, NaN],
            heartrate: [0, 0, 0, 0],
            power: [0, 0, 0, 0],
            cadence: [0, 0, 0, 0],
            speed: [0, 8, 0, 8],
            distance: [0, 10_000, 10_000, 20_000],
          },
          ...extra,
        });
      }

      it('divides distance by moving time, not wall clock', async () => {
        rideWithACafeStop();
        const { result } = await renderHook(() => useRecordingMetrics());
        // 20 km over 40 min is 30 km/h.
        expect(result.current.avgSpeed * 3.6).toBeCloseTo(30, 5);
      });

      it('estimates calories over moving time', async () => {
        rideWithACafeStop();
        const { result } = await renderHook(() => useRecordingMetrics());
        // No HR: 40 min x 70 kg x MET 8 for a ride.
        expect(result.current.calories).toBe(Math.round((2400 / 3600) * 70 * 8));
      });

      it('shows the same average standing in an open pause as at the last sample', async () => {
        rideWithACafeStop();
        const { result: before } = await renderHook(() => useRecordingMetrics());
        const atLastSample = before.current.avgSpeed;

        // The rider stops again right after the last sample. No sample is appended
        // while paused, so the open pause is not in the stream and must not be
        // subtracted from it.
        useRecordingStore.setState({ status: 'paused', _pauseStart: NOW });
        jest.setSystemTime(NOW + 600_000);
        const { result: after } = await renderHook(() => useRecordingMetrics());
        expect(after.current.avgSpeed).toBeCloseTo(atLastSample, 10);
      });

      it('measures lap time on the moving clock from the last sample', async () => {
        rideWithACafeStop({
          laps: [
            {
              index: 0,
              startTime: 0,
              endTime: 600,
              startIndex: 0,
              endIndex: 0,
              movingEndTime: 600,
              distance: 0,
              avgSpeed: 0,
              avgHeartrate: null,
              avgPower: null,
              avgCadence: null,
            },
          ],
        });
        const { result } = await renderHook(() => useRecordingMetrics());
        expect(result.current.lapTime).toBe(2400 - 600);
      });
    });

    describe('every surface through a real pause and resume', () => {
      const NORTH = 1 / 111_320;

      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(1_700_000_000_000);
        useRecordingStore.getState().reset();
        mockCards.length = 0;
      });

      afterEach(() => {
        finishLiveActivity();
        useRecordingStore.getState().reset();
        jest.useRealTimers();
      });

      function fix(metresNorth: number): void {
        useRecordingStore.getState().addGpsPoint({
          latitude: 47 + metresNorth * NORTH,
          longitude: 8,
          altitude: 400,
          accuracy: 5,
          speed: null,
          heading: null,
          timestamp: Date.now(),
        });
      }

      it('keeps average speed, calories and lap time level across a long stop', async () => {
        start();
        fix(0);
        await advance(600_000);
        fix(5000);
        await advance(1000);
        const { result, rerender } = await renderHook(() => useRecordingMetrics());
        const before = result.current;

        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(1_200_000);
        await act(() => useRecordingStore.getState().resumeRecording());
        await advance(1000);
        await act(() => fix(5008));
        await rerender({});

        expect(result.current.avgSpeed).toBeCloseTo(before.avgSpeed, 1);
        expect(result.current.calories - before.calories).toBeLessThanOrEqual(1);
        expect(result.current.lapTime).toBe(602);
      });

      it('shows the Live Activity the same moving time as the screen, mid-pause and after', async () => {
        start();
        const { result, rerender } = await renderHook(() => useTimer());
        await advance(45_000);
        beginLiveActivity();

        await act(() => useRecordingStore.getState().pauseRecording());
        await advance(300_000);
        await rerender({});
        refreshLiveActivity();
        expect(lastCard().frozenElapsedS).toBe(result.current.movingTime);
        expect(result.current.movingTime).toBe(45);

        await act(() => useRecordingStore.getState().resumeRecording());
        await rerender({});
        refreshLiveActivity();
        expect(lastCard().status).toBe('recording');
        expect(lastCard().frozenElapsedS).toBe(result.current.movingTime);
        expect(Math.floor((Date.now() - lastCard().timerFrom) / 1000)).toBe(
          result.current.movingTime
        );
      });
    });
  });

  describe('routeFollowerSession', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 5);
      useVariant('@/features/recording/lib/storage/recordingBackup', 4);
      useVariant('expo-location', 4);
      useVariant('expo-task-manager', 0);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: a GPS ride follows a saved route and the recording screen is closed mid-ride, as
     * when the phone is pocketed or another tab is open. Fixes keep reaching the live store.
     *
     * Expected behaviour: the session owns the follower. It is built once per route choice, every
     * fix is placed on it with no screen mounted, and it is dropped when the choice changes or the
     * ride ends.
     */

    beforeEach(() => {
      useRecordingStore.getState().reset();
      live().reset();
      sessionGuidanceCue.reset();
      mockFollow.mockReset();
      mockAdvance.mockReset();
      followers = {};
      mockFollow.mockImplementation((id: string) => (followers[id] = { id, turns: () => TURNS }));
      mockAdvance.mockImplementation((_f: unknown, lat: number) => record(Math.round(lat * 100)));
      uninstall = installRecordingSession();
    });

    afterEach(() => {
      uninstall();
      useRecordingStore.getState().reset();
    });

    describe('the route follower held by the ride session', () => {
      it('places every fix on one follower with no screen mounted', () => {
        startFollowedRide();
        fix(1);
        fix(2);
        expect(mockFollow).toHaveBeenCalledTimes(1);
        expect(mockAdvance.mock.calls.map((c) => c[1])).toEqual([1, 2]);
        expect(mockAdvance.mock.calls.every((c) => c[0] === followers.a)).toBe(true);
        expect(live().guidance).toEqual(record(200));
        expect(live().routeTurns).toEqual(TURNS);
      });

      it('clears the off-route cue when the ride rejoins the route off screen', () => {
        startFollowedRide();
        mockAdvance.mockReturnValueOnce(record(100, FfiFollowStatus.OffRoute));
        fix(1);
        expect(sessionGuidanceCue.line).not.toBeNull();
        mockAdvance.mockReturnValueOnce(record(150));
        fix(2);
        expect(sessionGuidanceCue.line).toBeNull();
      });

      it('switches follower on a new choice and drops the guidance at once', () => {
        startFollowedRide();
        fix(1);
        live().setRouteChoice('Ride', 'b');
        expect(live().guidance).toBeNull();
        fix(2);
        expect(mockFollow).toHaveBeenCalledTimes(2);
        expect(mockAdvance.mock.calls.map((c) => c[0])).toEqual([followers.a, followers.b]);
      });

      it('follows nothing for another sport, and stops when the choice is cleared', () => {
        live().setRouteChoice('Walk', 'a');
        useRecordingStore.getState().startRecording('Ride', 'gps');
        fix(1);
        expect(mockFollow).not.toHaveBeenCalled();

        live().setRouteChoice('Ride', 'a');
        fix(2);
        expect(mockAdvance).toHaveBeenCalledTimes(1);
        live().clearRouteChoice();
        expect(live().guidance).toBeNull();
        expect(live().routeTurns).toEqual([]);
        fix(3);
        expect(mockAdvance).toHaveBeenCalledTimes(1);
      });

      it('holds no guidance when the engine refuses the route', () => {
        mockFollow.mockImplementation(() => {
          throw new Error('track holds no line');
        });
        startFollowedRide();
        fix(1);
        expect(mockAdvance).not.toHaveBeenCalled();
        expect(live().guidance).toBeNull();
      });

      it('stops following when the ride ends', () => {
        startFollowedRide();
        fix(1);
        useRecordingStore.getState().reset();
        expect(live().guidance).toBeNull();
        fix(2);
        expect(mockAdvance).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('sharedClock', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 4);
      useVariant('@/features/recording/lib/storage/recordingBackup', 3);
      useVariant('expo-location', 3);
      useVariant('expo-task-manager', 2);
      useVariant('@/shared/app/useAthlete', 1);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the live screen reads the timer and the metrics together.
     * Expected behaviour: one clock drives both, so a second of recording is one
     * render, and an idle store still turns a held sensor sample stale.
     */

    describe('recording clock', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        useRecordingStore.getState().reset();
      });

      afterEach(() => {
        jest.useRealTimers();
        useRecordingStore.getState().reset();
      });

      it('turns a held sensor sample stale while idle', async () => {
        useRecordingStore.getState().setSensorSample('heartrate', 140);
        const { result } = await renderHook(() => useRecordingMetrics());
        expect(result.current.heartrate).toBe(140);

        await act(() => {
          jest.advanceTimersByTime(10_000);
        });

        expect(result.current.heartrate).toBe(0);
      });
    });
  });

  describe('staleFirstFix', () => {
    beforeAll(() => {
      useVariant('@/shared/storage', 1);
      useVariant('expo-modules-core', 1);
      useVariant('@/features/recording/lib/recordingNotification', 4);
      useVariant('@/features/recording/lib/storage/recordingBackup', 3);
      useVariant('expo-location', 3);
      useVariant('expo-task-manager', 2);
      useVariant('@/shared/app/useAthlete', 0);
      useVariant('@/features/recording/lib/liveActivity/bridge', 0);
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the location service hands over a cached fix taken before the ride began.
     * Expected behaviour: the fix is dropped, so no sample has a negative time and the
     * next real fix does not add the distance from the cached position.
     */

    describe('a fix older than the ride start', () => {
      beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(T);
        useRecordingStore.getState().reset();
        useRecordingStore.getState().startRecording('Ride', 'gps');
      });

      afterEach(() => {
        useRecordingStore.getState().reset();
        jest.useRealTimers();
      });

      it('keeps only the fix taken after the start, at distance zero', () => {
        const { addGpsPoint } = useRecordingStore.getState();
        addGpsPoint(fixStaleFirstFix(-60_000, 46.0));
        addGpsPoint(fixStaleFirstFix(1_000, 46.045));
        const { streams } = useRecordingStore.getState();
        expect(streams.time).toEqual([1]);
        expect(streams.distance[0]).toBe(0);
      });

      it('keeps a fix taken exactly at the start', () => {
        useRecordingStore.getState().addGpsPoint(fixStaleFirstFix(0, 46.0));
        expect(useRecordingStore.getState().streams.time).toEqual([0]);
      });
    });
  });
});

describe('backgroundedIndoorRide', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('expo-modules-core', 1);
    useVariant('@/features/recording/lib/recordingNotification', 5);
    useVariant('@/features/recording/lib/storage/recordingBackup', 4);
    useVariant('expo-location', 2);
    useVariant('expo-task-manager', 0);
    useVariant('@/shared/app/useAthlete', 0);
    useVariant('@/features/recording/lib/liveActivity/bridge', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/recording/lib/liveActivity/controller', 1);
    useVariant('@/features/recording/lib/backgroundLocation', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('backgroundedIndoorRide', () => {
    beforeAll(() => {
      useVariant('@/features/recording/lib/recordingNotification', 5);
      useVariant('@/features/recording/lib/storage/recordingBackup', 4);
      useVariant('expo-location', 2);
      useVariant('expo-task-manager', 0);
      useVariant('@/features/recording/lib/liveActivity/controller', 0);
      useVariant('@/features/recording/lib/backgroundLocation', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a rider on a trainer, with a heart-rate strap and a power meter
     * paired, locks the phone or switches apps mid-ride. React Native pauses JS
     * timers while the host is backgrounded, so the 1 Hz indoor tick and the
     * periodic backup both stop, while sensor notifications keep arriving.
     *
     * Expected behaviour: the ride goes to disk on the way out, a foreground
     * service keeps the process alive on Android, and each sensor notification
     * that lands a second or more after the last sample records the next one, so
     * the series carries on and the backup keeps moving.
     */

    /** Move the wall clock without firing a timer, as a backgrounded host does. */

    describe('an indoor ride out of the foreground', () => {
      let uninstall: () => void;
      let appStateListener: ((state: string) => void) | null;

      beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers({ now: STARTBackgroundedIndoorRide });
        appStateListener = null;
        jest.spyOn(AppState, 'addEventListener').mockImplementation(((
          _event: string,
          listener: (state: string) => void
        ) => {
          appStateListener = listener;
          return { remove: jest.fn() };
        }) as never);
        Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
        useRecordingStore.getState().reset();
        useRecordingLiveStore.getState().reset();
        uninstall = installRecordingSession();
      });

      afterEach(() => {
        uninstall();
        useRecordingStore.getState().reset();
        jest.useRealTimers();
        jest.restoreAllMocks();
      });

      function startIndoorRide(): void {
        useRecordingStore.getState().startRecording('VirtualRide', 'indoor');
      }

      function leaveTheApp(): void {
        Object.defineProperty(AppState, 'currentState', {
          value: 'background',
          configurable: true,
        });
        appStateListener?.('background');
      }

      it('writes the ride to disk on the way out of the foreground', async () => {
        startIndoorRide();
        jest.advanceTimersByTime(5_000);
        await settleBackgroundedIndoorRide();
        saved.mockClear();

        leaveTheApp();
        await settleBackgroundedIndoorRide();

        expect(saved).toHaveBeenCalledTimes(1);
        expect(saved.mock.calls[0][0].streams.time).toHaveLength(5);
      });

      it('asks for the indoor foreground service when the ride starts, and lets it go at the end', async () => {
        startIndoorRide();
        await settleBackgroundedIndoorRide();
        expect(startIndoorRecordingService).toHaveBeenCalledTimes(1);
        expect(stopIndoorRecordingService).not.toHaveBeenCalled();

        useRecordingStore.getState().stopRecording();
        await settleBackgroundedIndoorRide();
        expect(stopIndoorRecordingService).toHaveBeenCalled();
      });

      it('records a sample from each sensor notification a second or more after the last', async () => {
        startIndoorRide();
        jest.advanceTimersByTime(3_000);
        await settleBackgroundedIndoorRide();
        expect(useRecordingStore.getState().streams.time).toEqual([1, 2, 3]);
        leaveTheApp();
        await settleBackgroundedIndoorRide();

        // Timers are paused in the background, so only the notifications drive it.
        sensor('heartrate', 140, 3.4);
        sensor('power', 210, 4.1);
        sensor('cadence', 88, 4.6);
        sensor('heartrate', 141, 5.2);
        sensor('power', 215, 6.3);

        const { streams } = useRecordingStore.getState();
        expect(streams.time).toEqual([1, 2, 3, 4.1, 5.2, 6.3]);
        expect(streams.heartrate.slice(3)).toEqual([140, 141, 141]);
        expect(streams.power.slice(3)).toEqual([210, 210, 215]);
        expect(streams.cadence.slice(3)).toEqual([0, 88, 88]);
      });

      it('records every notification of a sensor that notifies a little under a second apart', async () => {
        startIndoorRide();
        await settleBackgroundedIndoorRide();
        leaveTheApp();
        await settleBackgroundedIndoorRide();

        for (let n = 1; n <= 10; n++) sensor('heartrate', 140 + n, n * 0.99);

        expect(useRecordingStore.getState().streams.time).toHaveLength(10);
      });

      it('records one sample per second from a sensor that notifies faster than the sample period', async () => {
        startIndoorRide();
        await settleBackgroundedIndoorRide();
        leaveTheApp();
        await settleBackgroundedIndoorRide();

        for (let n = 1; n <= 29; n++) sensor('power', 200, n * 0.1);

        expect(useRecordingStore.getState().streams.time).toHaveLength(3);
      });

      it('keeps writing the backup from the notifications once an interval has passed', async () => {
        startIndoorRide();
        jest.advanceTimersByTime(2_000);
        await settleBackgroundedIndoorRide();
        leaveTheApp();
        await settleBackgroundedIndoorRide();
        saved.mockClear();

        const intervalSeconds = BACKUP_INTERVAL_MS / 1000;
        for (let second = 3; second <= 2 + intervalSeconds; second++) {
          sensor('heartrate', 140, second);
        }
        await settleBackgroundedIndoorRide();
        expect(saved).toHaveBeenCalledTimes(1);
        expect(saved.mock.calls[0][0].streams.time.at(-1)).toBe(2 + intervalSeconds);
      });

      it('leaves the sampling to the tick while the app is in front', async () => {
        startIndoorRide();
        jest.advanceTimersByTime(1_000);
        await settleBackgroundedIndoorRide();

        sensor('heartrate', 140, 2.5);
        sensor('heartrate', 141, 3.7);

        expect(useRecordingStore.getState().streams.time).toEqual([1]);
      });

      it('records nothing from a notification while the ride is paused', async () => {
        startIndoorRide();
        jest.advanceTimersByTime(1_000);
        await settleBackgroundedIndoorRide();
        useRecordingStore.getState().pauseRecording();
        leaveTheApp();
        await settleBackgroundedIndoorRide();

        sensor('heartrate', 140, 4);

        expect(useRecordingStore.getState().streams.time).toEqual([1]);
      });

      it('takes the sampler back to the tick when the rider returns', async () => {
        startIndoorRide();
        await settleBackgroundedIndoorRide();
        leaveTheApp();
        await settleBackgroundedIndoorRide();
        sensor('heartrate', 140, 1.5);
        Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
        appStateListener?.('active');
        await settleBackgroundedIndoorRide();

        sensor('heartrate', 141, 3);

        expect(useRecordingStore.getState().streams.time).toEqual([1.5]);
      });
    });
  });
});
