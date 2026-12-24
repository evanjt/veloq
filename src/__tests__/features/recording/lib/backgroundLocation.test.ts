import * as Location from 'expo-location';
import { backgroundLocationRunning } from '@/features/recording/lib/backgroundLocation';
import type { RecordingBackup } from '@/features/recording/types';
import { pinModules } from '@/__tests__/__shared__/pinnedModules';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-location', [
    () => ({
      ...jest.requireActual('expo-location'),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
      startLocationUpdatesAsync: jest.fn(async () => undefined),
      stopLocationUpdatesAsync: jest.fn(async () => undefined),
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
    }),
    () => ({
      ...mockActualLocation,
      Accuracy: { BestForNavigation: 6 },
      ActivityType: { Fitness: 3 },
      getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
      startLocationUpdatesAsync: jest.fn(),
      hasStartedLocationUpdatesAsync: jest.fn(async () => true),
      stopLocationUpdatesAsync: jest.fn(),
    }),
  ])
);

jest.mock('expo-task-manager', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-task-manager', [
    () => ({
      ...jest.requireActual('expo-task-manager'),
      defineTask: jest.fn(),
      isTaskRegisteredAsync: jest.fn(async () => true),
    }),
    () => ({
      ...mockActualTaskManager,
      defineTask: jest.fn(),
      isTaskRegisteredAsync: jest.fn(async () => false),
    }),
  ])
);

jest.mock('@/features/recording/lib/recordingNotification', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/recordingNotification',
    [
      () => ({
        nameRecordingChannel: jest.fn(),
        locationServiceRunning: (...a: unknown[]) => mockLocationServiceRunning(...a),
        updateRecordingNotification: jest.fn(),
        clearRecordingNotification: jest.fn(),
        installRecordingNotificationActions: jest.fn(() => jest.fn()),
      }),
      () => jest.requireActual('@/features/recording/lib/recordingNotification'),
    ]
  )
);

jest.mock('@/features/recording/lib/storage/recordingBackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingBackup',
    [
      () => jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
      () => ({
        ...jest.requireActual('@/features/recording/lib/storage/recordingBackup'),
        loadRecordingBackup: jest.fn(),
        saveRecordingBackup: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/recording/lib/recordingOwner', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/recordingOwner',
    [
      () => jest.requireActual('@/features/recording/lib/recordingOwner'),
      () => {
        const owner = () =>
          jest.requireActual('@/shared/app/AuthStore').useAuthStore.getState().athleteId ??
          mockLibraryId;
        return { recordingOwnerId: owner, resolveRecordingOwner: async () => owner() };
      },
    ]
  )
);

const mockLocationServiceRunning = jest.fn();

const registrySays = Location.hasStartedLocationUpdatesAsync as jest.Mock;

let mockLibraryId: string | null = null;

const mockActualLocation = jest.requireActual('expo-location');

const mockActualTaskManager = jest.requireActual('expo-task-manager');

const START_TIME = 1_700_000_000_000;

function freshRuntime() {
  jest.resetModules();
  const { useRecordingStore } = require('@/features/recording/stores/RecordingStore');
  const { useAuthStore } = require('@/shared/app/AuthStore');
  const { useRecordingLiveStore } = require('@/features/recording/stores/RecordingLiveStore');
  const { handleBackgroundLocations } = require('@/features/recording/lib/backgroundLocation');
  const { loadRecordingBackup, saveRecordingBackup } =
    require('@/features/recording/lib/storage/recordingBackup') as {
      loadRecordingBackup: jest.Mock;
      saveRecordingBackup: jest.Mock;
    };
  useRecordingStore.getState().reset();
  useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, isLoading: false });
  return {
    useRecordingStore,
    useAuthStore,
    useRecordingLiveStore,
    handleBackgroundLocations,
    loadRecordingBackup,
    saveRecordingBackup,
  };
}

function backupAt(status: RecordingBackup['status'], savedAtSeconds: number): RecordingBackup {
  return {
    athleteId: 'i1',
    activityType: 'Ride',
    mode: 'gps',
    status,
    sessionId: START_TIME,
    startTime: START_TIME,
    stopTime: status === 'stopped' ? START_TIME + savedAtSeconds * 1000 : null,
    pausedDuration: 0,
    pauseIntervals: [],
    streams: {
      time: [0],
      latlng: [[47.5, 8.5]],
      altitude: [400],
      heartrate: [0],
      power: [0],
      cadence: [0],
      speed: [0],
      distance: [0],
    },
    laps: [],
    pairedEventId: null,
    savedAt: START_TIME + savedAtSeconds * 1000,
  };
}

function locationsFrom(seconds: number[], metresNorth: number[]) {
  return seconds.map((second, index) => ({
    coords: {
      latitude: 47.5 + metresNorth[index] / 111_320,
      longitude: 8.5,
      altitude: 400,
      accuracy: 5,
      speed: null,
      heading: null,
    },
    timestamp: START_TIME + second * 1000,
  }));
}

afterAll(settleVariants);

describe('backgroundLocation', () => {
  beforeAll(() => {
    useVariant('expo-location', 0);
    useVariant('expo-task-manager', 0);
    useVariant('@/features/recording/lib/recordingNotification', 0);
    useVariant('@/features/recording/lib/storage/recordingBackup', 0);
    useVariant('@/features/recording/lib/recordingOwner', 0);
  });

  /**
   * Scenario: the recording screen's request for the location foreground service
   * is refused, on a device carrying leftovers from a previous ride.
   *
   * Expected behaviour: the check is Android's own list of this app's running
   * services, which a leftover cannot get into. Two cheaper answers were measured
   * on a device and both said the service was running when it was not: the task
   * registry, because an abnormally ended ride leaves the task registered across a
   * process restart, and the service's notification, because `manager.notify`
   * takes ownership of the id so the re-post outlives the service and the process
   * both. The registry stays only as the fallback for where the module is absent,
   * which is iOS, where nothing refuses the service in the first place.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    registrySays.mockResolvedValue(true);
  });

  describe('what counts as proof that the foreground service started', () => {
    it('does not take a stale registration for a running service', async () => {
      // The exact shape of the failure: task registered from a previous run and
      // this start refused, so the registry says yes and the service list says no.
      registrySays.mockResolvedValue(true);
      mockLocationServiceRunning.mockResolvedValue(false);
      await expect(backgroundLocationRunning()).resolves.toBe(false);
    });

    it('accepts a service Android lists as running', async () => {
      mockLocationServiceRunning.mockResolvedValue(true);
      await expect(backgroundLocationRunning()).resolves.toBe(true);
    });

    it('does not let the registry overrule the service list either way', async () => {
      registrySays.mockResolvedValue(false);
      mockLocationServiceRunning.mockResolvedValue(true);
      await expect(backgroundLocationRunning()).resolves.toBe(true);
    });

    it('counts a throw as not running rather than as running', async () => {
      mockLocationServiceRunning.mockRejectedValue(new Error('no'));
      registrySays.mockRejectedValue(new Error('no'));
      await expect(backgroundLocationRunning()).resolves.toBe(false);
    });
  });
});

describe('backgroundLocationRestore', () => {
  beforeAll(() => {
    useVariant('expo-location', 1);
    useVariant('expo-task-manager', 1);
    useVariant('@/features/recording/lib/recordingNotification', 1);
    useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    useVariant('@/features/recording/lib/recordingOwner', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: Android kills the app mid-ride while the foreground service keeps
   * the location request alive, and the next batch is delivered by loading the
   * bundle headlessly.
   *
   * Expected behaviour: the handler cannot read the session from memory, because
   * the runtime is fresh and the store is idle. It rehydrates from the crash
   * backup, appends the batch, and persists it itself, so the notification and
   * the recording say the same thing.
   */

  // The real modules behind the mocks are read once, not again for every fresh runtime.

  // Third-party modules hold none of the state a headless wake-up starts without,
  // so they load once for the file while every source module reloads per case.

  beforeAll(() => {
    pinModules(['react', 'react-native', 'zustand', 'expo-secure-store']);
    pinModules(['i18next', 'react-i18next']);
    const theme = jest.requireActual('@/theme');
    jest.doMock('@/theme', () => theme);
    const i18n = jest.requireActual('@/i18n');
    jest.doMock('@/i18n', () => i18n);
  });

  // Each test is its own JS runtime, the way a headless wake-up is. Module state
  // that survived between tests would hide the very flag the fix turns on.

  describe('background location in a headless runtime', () => {
    beforeEach(() => jest.clearAllMocks());

    it('restores the session from the backup and appends the batch', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

      await rt.handleBackgroundLocations(locationsFrom([70, 80], [100, 200]));

      const state = rt.useRecordingStore.getState();
      expect(state.status).toBe('recording');
      expect(state.startTime).toBe(START_TIME);
      expect(state.streams.time).toEqual([0, 70, 80]);
      expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(1);
    });

    it('appends a second batch without restoring again', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

      await rt.handleBackgroundLocations(locationsFrom([70], [100]));
      await rt.handleBackgroundLocations(locationsFrom([90], [300]));

      expect(rt.loadRecordingBackup).toHaveBeenCalledTimes(1);
      expect(rt.useRecordingStore.getState().streams.time).toEqual([0, 70, 90]);
      expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(2);
    });

    it('keeps holding the restored ride after the phone clock is set', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));
      await rt.handleBackgroundLocations(locationsFrom([70], [100]));

      // A step of the phone clock moves the ride's start and leaves the ride the same.
      rt.useRecordingStore.setState({ startTime: START_TIME + 5_000 });
      await rt.handleBackgroundLocations(locationsFrom([90], [300]));

      expect(rt.loadRecordingBackup).toHaveBeenCalledTimes(1);
      expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(2);
    });

    it('drops the batch when there is no backup', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(null);

      await rt.handleBackgroundLocations(locationsFrom([70], [100]));

      expect(rt.useRecordingStore.getState().status).toBe('idle');
      expect(rt.useRecordingStore.getState().streams.time).toHaveLength(0);
      expect(rt.saveRecordingBackup).not.toHaveBeenCalled();
    });

    it('restores a ride of a files library, which has a library id and no athlete', async () => {
      mockLibraryId = 'lib-9';
      const rt = freshRuntime();
      rt.useAuthStore.setState({ athleteId: null, isAuthenticated: true });
      rt.loadRecordingBackup.mockResolvedValue({
        ...backupAt('recording', 60),
        athleteId: 'lib-9',
      });
      await rt.handleBackgroundLocations(locationsFrom([70], [100]));
      expect(rt.useRecordingStore.getState().status).toBe('recording');
      mockLibraryId = null;
    });

    it('does not restore another athlete or an ownerless backup', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue({ ...backupAt('recording', 60), athleteId: 'i2' });
      await rt.handleBackgroundLocations(locationsFrom([70], [100]));
      expect(rt.useRecordingStore.getState().status).toBe('idle');

      const signedOut = freshRuntime();
      signedOut.useAuthStore.setState({ athleteId: null, isAuthenticated: false });
      signedOut.loadRecordingBackup.mockResolvedValue({
        ...backupAt('recording', 60),
        athleteId: undefined,
      });
      await signedOut.handleBackgroundLocations(locationsFrom([70], [100]));
      expect(signedOut.useRecordingStore.getState().status).toBe('idle');
    });

    it('does not resurrect a session the rider already stopped', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('stopped', 60));

      await rt.handleBackgroundLocations(locationsFrom([70], [100]));

      expect(rt.useRecordingStore.getState().status).toBe('idle');
      expect(rt.saveRecordingBackup).not.toHaveBeenCalled();
    });

    it('restores a paused session and reopens its pause at the last save', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('paused', 60));

      await rt.handleBackgroundLocations(locationsFrom([70, 80], [100, 200]));

      const state = rt.useRecordingStore.getState();
      expect(state.status).toBe('paused');
      // A paused session drops the points but keeps the raw fixes, so auto-pause
      // can still see the rider set off again.
      expect(state.streams.time).toEqual([0]);
      expect(state._pauseStart).toBe(START_TIME + 60_000);
      expect(state.rawSpeed?.value).toBeCloseTo(10, 1);
    });

    it('leaves a live in-memory session in the foreground alone', async () => {
      const rt = freshRuntime();
      // In the foreground the session's own timer writes the backup.
      Object.defineProperty(require('react-native').AppState, 'currentState', {
        value: 'active',
        configurable: true,
      });
      const now = jest.spyOn(Date, 'now').mockReturnValue(START_TIME);
      rt.useRecordingStore.getState().startRecording('Ride', 'gps');
      now.mockRestore();

      await rt.handleBackgroundLocations(locationsFrom([70], [100]));

      expect(rt.loadRecordingBackup).not.toHaveBeenCalled();
      expect(rt.saveRecordingBackup).not.toHaveBeenCalled();
      expect(rt.useRecordingStore.getState().streams.time).toHaveLength(1);
    });

    it('records a fix whose altitude iOS marked invalid as missing', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));
      const batch = locationsFrom([70, 80], [100, 200]);
      Object.assign(batch[0].coords, { altitude: 0, altitudeAccuracy: -1 });

      await rt.handleBackgroundLocations(batch);

      expect(rt.useRecordingStore.getState().streams.altitude).toEqual([400, NaN, 400]);
    });

    it.each(['recording', 'paused'] as const)(
      'never persists an empty or restarted %s ride while restoring it',
      async (status) => {
        const rt = freshRuntime();
        // The headless bundle installs the session like any launch, so its
        // listener sees every state the restore passes through.
        const { installRecordingSession } = require('@/features/recording/lib/recordingSession');
        const uninstall = installRecordingSession();
        const backup = backupAt(status, 60);
        rt.loadRecordingBackup.mockResolvedValue(backup);

        await rt.handleBackgroundLocations(locationsFrom([70], [100]));
        for (let i = 0; i < 10; i++) await Promise.resolve();

        expect(rt.saveRecordingBackup).toHaveBeenCalled();
        for (const [written] of rt.saveRecordingBackup.mock.calls) {
          expect(written.startTime).toBe(START_TIME);
          expect(written.streams.time.slice(0, 1)).toEqual([0]);
        }
        const { streamTotals } = require('@/features/recording/stores/RecordingStore');
        const state = rt.useRecordingStore.getState();
        expect(state.totals).toEqual(streamTotals(state.streams));
        uninstall();
      }
    );

    it('ignores an empty batch', async () => {
      const rt = freshRuntime();
      rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

      await rt.handleBackgroundLocations([]);

      expect(rt.loadRecordingBackup).not.toHaveBeenCalled();
      expect(rt.useRecordingStore.getState().status).toBe('idle');
    });

    describe('ending a ride outside a live session', () => {
      it('unregisters the location task when the notification stops a restored ride', async () => {
        const rt = freshRuntime();
        const TaskManager = require('expo-task-manager');
        const Location = require('expo-location');
        TaskManager.isTaskRegisteredAsync.mockResolvedValue(true);
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));
        await rt.handleBackgroundLocations(locationsFrom([70], [100]));
        expect(rt.useRecordingStore.getState().status).toBe('recording');

        const {
          applyRecordingNotificationAction,
        } = require('@/features/recording/lib/recordingNotification');
        await applyRecordingNotificationAction('stop');

        expect(rt.useRecordingStore.getState().status).toBe('stopped');
        expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(expect.any(String));
      });

      it('unregisters the location task when a stopped ride is discarded from review', async () => {
        const rt = freshRuntime();
        const TaskManager = require('expo-task-manager');
        const Location = require('expo-location');
        TaskManager.isTaskRegisteredAsync.mockResolvedValue(true);
        rt.useRecordingStore.getState().startRecording('Ride', 'gps');
        rt.useRecordingStore.getState().stopRecording();
        const startTime = rt.useRecordingStore.getState().startTime;

        const { discardReviewedRecording } = require('@/features/recording/lib/discardReview');
        expect(discardReviewedRecording(startTime)).toBe(true);
        for (let i = 0; i < 10; i++) await Promise.resolve();

        expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(expect.any(String));
      });

      it('leaves the task alone when the notification stop finds no ride', async () => {
        const rt = freshRuntime();
        const TaskManager = require('expo-task-manager');
        const Location = require('expo-location');
        TaskManager.isTaskRegisteredAsync.mockResolvedValue(true);
        rt.loadRecordingBackup.mockResolvedValue(null);

        const {
          applyRecordingNotificationAction,
        } = require('@/features/recording/lib/recordingNotification');
        await applyRecordingNotificationAction('stop');

        expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
      });
    });

    describe('after the restored ride has ended', () => {
      // Set on the runtime's own module, after `freshRuntime` has reset the registry.
      // With the app in the background, a batch persists itself on the throttle.
      function appInBackground() {
        const { AppState } = require('react-native');
        Object.defineProperty(AppState, 'currentState', {
          value: 'background',
          configurable: true,
        });
      }

      // Fixes a second, stamped from a ride's own start rather than the restored one's.
      function fixesFrom(rideStart: number, seconds: number[]) {
        return seconds.map((second) => ({
          coords: {
            latitude: 47.5,
            longitude: 8.5,
            altitude: 400,
            accuracy: 5,
            speed: 0,
            heading: null,
          },
          timestamp: rideStart + second * 1000,
        }));
      }

      it('throttles the backup of a ride started after the restored one', async () => {
        const rt = freshRuntime();
        appInBackground();
        // A write that did not land does not start the throttle, so the save has to succeed.
        rt.saveRecordingBackup.mockResolvedValue(true);
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));
        await rt.handleBackgroundLocations(locationsFrom([70], [100]));

        rt.useRecordingStore.getState().reset();
        rt.useRecordingStore.getState().startRecording('Ride', 'gps');
        const rideStart = rt.useRecordingStore.getState().startTime as number;
        rt.saveRecordingBackup.mockClear();

        await rt.handleBackgroundLocations(fixesFrom(rideStart, [1]));
        await rt.handleBackgroundLocations(fixesFrom(rideStart, [2]));

        expect(rt.saveRecordingBackup).toHaveBeenCalledTimes(1);
      });

      it('drops the headless auto-pause detector with the restored ride', async () => {
        const rt = freshRuntime();
        const { autoPauseDetector } = require('@/features/recording/lib/manualPause');
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));
        await rt.handleBackgroundLocations(locationsFrom([70], [100]));
        expect(autoPauseDetector()).not.toBeNull();

        rt.useRecordingStore.getState().reset();
        rt.useRecordingStore.getState().startRecording('Ride', 'gps');
        const rideStart = rt.useRecordingStore.getState().startTime as number;
        await rt.handleBackgroundLocations(fixesFrom(rideStart, [1]));

        expect(autoPauseDetector()).toBeNull();
      });
    });

    describe('auto-pause across a headless restore', () => {
      // One fix a second at a steady speed, the way the service batches them.
      function batchAt(fromSecond: number, count: number, metresPerSecond: number) {
        return Array.from({ length: count }, (_, i) => ({
          coords: {
            latitude: 47.5 + ((fromSecond + i) * metresPerSecond) / 111_320,
            longitude: 8.5,
            altitude: 400,
            accuracy: 5,
            speed: metresPerSecond,
            heading: null,
          },
          timestamp: START_TIME + (fromSecond + i) * 1000,
        }));
      }

      function withSession(installed: boolean): () => void {
        if (!installed) return () => undefined;
        const { installRecordingSession } = require('@/features/recording/lib/recordingSession');
        return installRecordingSession();
      }

      it.each([false, true])(
        'resumes a ride restored while auto-paused once the rider sets off (session installed: %s)',
        async (installed) => {
          const rt = freshRuntime();
          const uninstall = withSession(installed);
          rt.loadRecordingBackup.mockResolvedValue({ ...backupAt('paused', 60), autoPaused: true });

          await rt.handleBackgroundLocations(batchAt(70, 3, 8));

          const state = rt.useRecordingStore.getState();
          expect(state.status).toBe('recording');
          expect(state.streams.time).toEqual([0, 70, 71, 72]);
          uninstall();
        }
      );

      it.each([false, true])(
        'keeps a ride the rider paused by hand paused when they move (session installed: %s)',
        async (installed) => {
          const rt = freshRuntime();
          const uninstall = withSession(installed);
          rt.loadRecordingBackup.mockResolvedValue(backupAt('paused', 60));

          await rt.handleBackgroundLocations(batchAt(70, 3, 8));

          const state = rt.useRecordingStore.getState();
          expect(state.status).toBe('paused');
          expect(state.streams.time).toEqual([0]);
          uninstall();
        }
      );

      it.each([false, true])(
        'restores an auto-paused ride as paused by hand when auto-pause is off (session installed: %s)',
        async (installed) => {
          const rt = freshRuntime();
          const AsyncStorage = require('@react-native-async-storage/async-storage');
          await AsyncStorage.setItem(
            'veloq-recording-preferences',
            JSON.stringify({ autoPauseEnabled: false })
          );
          const uninstall = withSession(installed);
          rt.loadRecordingBackup.mockResolvedValue({ ...backupAt('paused', 60), autoPaused: true });

          await rt.handleBackgroundLocations(batchAt(70, 3, 8));

          expect(rt.useRecordingLiveStore.getState().autoPaused).toBe(false);
          expect(rt.useRecordingStore.getState().status).toBe('paused');
          uninstall();
        }
      );

      it('auto-pauses a restored ride that stops, and saves why it is paused', async () => {
        const rt = freshRuntime();
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

        await rt.handleBackgroundLocations([...batchAt(68, 2, 8), ...batchAt(70, 8, 0)]);

        expect(rt.useRecordingStore.getState().status).toBe('paused');
        const saved = rt.saveRecordingBackup.mock.calls.at(-1)?.[0];
        expect(saved.status).toBe('paused');
        expect(saved.autoPaused).toBe(true);

        await rt.handleBackgroundLocations(batchAt(78, 2, 8));
        expect(rt.useRecordingStore.getState().status).toBe('recording');
        expect(rt.saveRecordingBackup.mock.calls.at(-1)?.[0].autoPaused).toBeUndefined();
      });

      it('does not auto-pause a restored ride when the rider turned auto-pause off', async () => {
        const rt = freshRuntime();
        const AsyncStorage = require('@react-native-async-storage/async-storage');
        await AsyncStorage.setItem(
          'veloq-recording-preferences',
          JSON.stringify({ autoPauseEnabled: false })
        );
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

        await rt.handleBackgroundLocations(batchAt(70, 8, 0));

        expect(rt.useRecordingStore.getState().status).toBe('recording');
        await AsyncStorage.removeItem('veloq-recording-preferences');
      });

      it('auto-pauses a ride restored by batches that arrive together', async () => {
        const rt = freshRuntime();
        rt.loadRecordingBackup.mockResolvedValue(backupAt('recording', 60));

        await Promise.all([
          rt.handleBackgroundLocations(batchAt(70, 2, 8)),
          rt.handleBackgroundLocations(batchAt(72, 2, 8)),
        ]);
        expect(rt.loadRecordingBackup).toHaveBeenCalledTimes(1);

        await rt.handleBackgroundLocations(batchAt(74, 8, 0));

        expect(rt.useRecordingStore.getState().status).toBe('paused');
      });
    });
  });
});

describe('backgroundLocationRestore with the engine closed', () => {
  beforeAll(() => {
    useVariant('expo-location', 1);
    useVariant('expo-task-manager', 1);
    useVariant('@/features/recording/lib/recordingNotification', 1);
    useVariant('@/features/recording/lib/storage/recordingBackup', 1);
    useVariant('@/features/recording/lib/recordingOwner', 0);
    pinModules(['react', 'react-native', 'zustand', 'expo-secure-store']);
    pinModules(['i18next', 'react-i18next']);
    const theme = jest.requireActual('@/theme');
    jest.doMock('@/theme', () => theme);
    const i18n = jest.requireActual('@/i18n');
    jest.doMock('@/i18n', () => i18n);
  });

  /**
   * Scenario: the process was killed mid-ride and a batch loads the bundle
   * headlessly. No layout renders, so the engine is closed and the library id
   * is only in its mirror.
   *
   * Expected behaviour: the backup is read under the mirrored library id and
   * the ride is restored with the batch appended.
   */
  it('restores the ride of the mirrored library id', async () => {
    const rt = freshRuntime();
    await require('@react-native-async-storage/async-storage').setItem(
      'cached_library_id',
      'lib-9'
    );
    rt.useAuthStore.setState({ athleteId: null, authMethod: 'files', isAuthenticated: true });
    rt.loadRecordingBackup.mockImplementation(async (owner?: string | null) =>
      owner === 'lib-9' ? { ...backupAt('recording', 60), athleteId: 'lib-9' } : null
    );

    await rt.handleBackgroundLocations(locationsFrom([70, 80], [100, 200]));

    const state = rt.useRecordingStore.getState();
    expect(state.status).toBe('recording');
    expect(state.streams.time).toEqual([0, 70, 80]);
  });

  it('restores nothing when no library id is mirrored', async () => {
    const rt = freshRuntime();
    await require('@react-native-async-storage/async-storage').removeItem('cached_library_id');
    rt.useAuthStore.setState({ athleteId: null, authMethod: 'files', isAuthenticated: true });
    rt.loadRecordingBackup.mockResolvedValue({ ...backupAt('recording', 60), athleteId: 'lib-9' });

    await rt.handleBackgroundLocations(locationsFrom([70], [100]));

    expect(rt.useRecordingStore.getState().status).toBe('idle');
  });
});
