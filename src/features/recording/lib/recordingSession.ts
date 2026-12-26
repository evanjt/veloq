import { AppState, type AppStateStatus } from 'react-native';
import * as Location from 'expo-location';

import { i18n } from '@/i18n';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useRecordingLiveStore } from '@/features/recording/stores/RecordingLiveStore';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { debug } from '@/shared/debug/debug';
import { readLocationGrant } from '@/shared/app/permissions/locationGrant';
import {
  backgroundLocationRunning,
  startBackgroundLocation,
  stopBackgroundLocation,
} from './backgroundLocation';
import {
  clearRecordingNotification,
  installRecordingNotificationActions,
  locationServiceRunning,
  startIndoorRecordingService,
  stopIndoorRecordingService,
  updateRecordingNotification,
} from './recordingNotification';
import { sessionGuidanceCue } from './guidanceCue';
import { readStepVibrate, stepBoundaries, vibrateIosForStep } from './stepCue';
import { followChosenRoute } from './routeFollowing';
import { getGpsWatchOptions } from './gpsConfig';
import { ingestFix } from './fixIngestion';
import { evaluateAutoPause, setAutoPauseDetector, syncAutoPauseDetector } from './manualPause';
import { writeRideBackup, writeRideBackupIfDue } from './rideBackup';
import {
  BACKUP_INTERVAL_MS,
  INDOOR_SAMPLE_MS,
  LIVE_ACTIVITY_REFRESH_MS,
  SERVICE_WATCH_MS,
} from './constants';
import {
  beginLiveActivity,
  dismissEndedLiveActivity,
  finishLiveActivity,
  installLiveActivityControls,
  reapOrphanedLiveActivities,
  refreshLiveActivity,
} from './liveActivity/controller';
import type { RecordingMode, RecordingStatus } from '../types';
import type { WorkoutFollow } from './planFollow';

/** What a session asks of the sensors: hold and connect them as it starts, let go as it ends. */
export interface SensorSessionPort {
  begin: () => void;
  end: () => void;
}

const log = debug.create('RecordingSession');

type Timer = ReturnType<typeof setInterval>;

let watch: Location.LocationSubscription | null = null;
let appStateSub: { remove: () => void } | null = null;
let appState: AppStateStatus = 'active';
let indoorTimer: Timer | null = null;
let backupTimer: Timer | null = null;
let serviceWatchTimer: Timer | null = null;
let liveActivityTimer: Timer | null = null;
let backupArmedFor: string | null = null;
let serviceStarted = false;
let indoorServiceStarted = false;
let sessionUnsubscribes: (() => void)[] = [];
let installUnsubscribe: (() => void) | null = null;
let running = false;
/** The sensors' side of a session, given at install so the recording owns no sensor code. */
let sensorPort: SensorSessionPort | null = null;
/** Bumped by every session stop, so an arming that began under an earlier session can tell. */
let sessionGeneration = 0;

function isLive(status: RecordingStatus): boolean {
  return status === 'recording' || status === 'paused';
}

function ingestWatchFix(coords: Location.LocationObjectCoords, timestamp: number): void {
  const { latitude, longitude, accuracy, heading, speed } = coords;
  useRecordingLiveStore.getState().setFix({ latitude, longitude }, accuracy, heading, speed);
  ingestFix(coords, timestamp);
}

/**
 * The arming in flight, so a second caller waits on it rather than starting a
 * second watch. `ensureLocationWatch` is called by the session and by the
 * screen's own effect on the same status change, and both await the permission
 * check before reaching the `if (watch)` guard, so both used to pass it. The
 * second subscription was never held, so nothing could remove it and a
 * foreground GPS watch ran for the life of the process.
 */
let watchStarting: Promise<void> | null = null;

/**
 * Bumped by every stop. A watch that arrives from a generation that has been
 * stopped is removed on landing rather than held: the stop had nothing to
 * remove when it ran.
 */
let watchGeneration = 0;

async function startForegroundWatch(): Promise<void> {
  if (watch) return;
  if (watchStarting) {
    await watchStarting;
    return;
  }
  log.log('Starting foreground location watch');
  const generation = watchGeneration;
  watchStarting = Location.watchPositionAsync(getGpsWatchOptions(), (location) => {
    ingestWatchFix(location.coords, location.timestamp);
  })
    .then((started) => {
      if (generation !== watchGeneration) {
        log.log('Dropping a location watch the session no longer wants');
        started.remove();
        return;
      }
      watch = started;
    })
    .finally(() => {
      watchStarting = null;
    });
  await watchStarting;
}

function stopForegroundWatch(): void {
  watchGeneration += 1;
  if (!watch) return;
  log.log('Stopping foreground location watch');
  watch.remove();
  watch = null;
}

/**
 * Keep re-deciding whether the service is running, for as long as the ride is.
 *
 * The one-shot check that used to decide this could only ever raise the warning:
 * a service that came up a moment after it was asked for left the athlete told
 * to pause and resume a ride that was recording fine, and nothing re-asked. It
 * is also the recovery path for a service that is genuinely refused, which
 * previously waited on an app-state transition that a foreground app never
 * makes. A state that can only be entered is not a state.
 */
function armServiceWatch(): void {
  if (serviceWatchTimer) return;
  serviceWatchTimer = setInterval(() => {
    void (async () => {
      if (!running || useRecordingStore.getState().mode !== 'gps') return;
      let live: boolean | null;
      try {
        live = await locationServiceRunning();
      } catch (e) {
        log.warn('Could not read the running services:', e);
        return;
      }
      // Null is "cannot tell", which is not a failure to report.
      if (live == null) return;
      useRecordingLiveStore.getState().setBackgroundTrackingFailed(!live);
      if (!live) {
        serviceStarted = false;
        await startForegroundService();
      }
    })();
  }, SERVICE_WATCH_MS);
}

function disarmServiceWatch(): void {
  if (!serviceWatchTimer) return;
  clearInterval(serviceWatchTimer);
  serviceWatchTimer = null;
}

/**
 * Arm the foreground service that keeps the fixes coming once the screen is
 * gone. Android 12 refuses a foreground service started by an app that is
 * already in the background, and the `AppState` change to `background` arrives
 * when the app is exactly that, so this runs for the whole session from the
 * moment recording starts rather than on the transition out.
 *
 * A refusal is not an exception. expo-location logs
 * `Foreground location task cannot be started while the app is in the
 * background!` and resolves, so the promise says nothing and taking it on trust
 * is how a ride runs its clock with no fixes at all. The task registry is asked
 * instead, and a refused start leaves `serviceStarted` false so the next
 * transition into `active` retries it.
 */
async function startForegroundService(): Promise<void> {
  if (serviceStarted) return;
  try {
    await startBackgroundLocation(backgroundNotification());
    serviceStarted = await backgroundLocationRunning();
    if (!serviceStarted) log.warn('Background location was refused, not started');
  } catch (e) {
    log.error('Failed to start background location:', e);
    serviceStarted = false;
  }
  // Told to the rider rather than logged and dropped: on screen this outranks
  // the GPS-signal warning, which a refused service is otherwise mistaken for.
  // The watch below un-tells it if the service was merely slow.
  useRecordingLiveStore.getState().setBackgroundTrackingFailed(!serviceStarted);
}

/**
 * Start the location watch if the permission is already granted. The session
 * never prompts: the recording screen owns the prompt, because a denial needs
 * a banner and an alert, and calls this again once the rider grants it.
 */
export async function ensureLocationWatch(): Promise<boolean> {
  if (!running) return false;
  if (useRecordingStore.getState().mode !== 'gps') return false;
  const generation = sessionGeneration;
  const stale = (): boolean => !running || generation !== sessionGeneration;
  // An approximate grant still starts the watch: the screen says why its fixes
  // are dropped, and an upgrade mid-ride needs the watch already running.
  if (!(await readLocationGrant()).granted) return false;
  // The ride may have ended while the check was out; a stop had nothing to
  // remove then, so the late arrival starts nothing.
  if (stale()) return false;
  // The screen's own watch first. It is what the rider sees, it costs
  // milliseconds, and verifying the service can take seconds on the path where
  // it was refused, which is no reason to hold up the first fix.
  // A refused watch does not stop the service. With the switch off the watch
  // raises the system dialog, and declining it rejects the watch; the service
  // is what keeps a pocketed ride recording.
  if (appState === 'active') {
    try {
      await startForegroundWatch();
    } catch (e) {
      log.warn('Foreground location watch was refused, the service carries on:', e);
    }
  }
  if (stale()) return false;
  await startForegroundService();
  if (stale()) return false;
  armServiceWatch();
  return true;
}

function backgroundNotification() {
  return {
    notificationTitle: i18n.t('recording.backgroundNotificationTitle', 'Recording activity'),
    notificationBody: i18n.t(
      'recording.backgroundNotificationBody',
      'Veloq is tracking your location'
    ),
  };
}

async function handleAppStateChange(next: AppStateStatus): Promise<void> {
  const previous = appState;
  appState = next;
  if (!running) return;
  // The backup timer stops with the screen, so the ride goes to disk on the way
  // out, and the background batches or sensor notifications carry it from there.
  if (previous === 'active' && next.match(/inactive|background/)) writeBackup();
  const { mode } = useRecordingStore.getState();
  if (mode === 'indoor') {
    // A start refused at launch is retried from the foreground, the only state
    // Android lets a foreground service start from.
    if (next === 'active' && !indoorServiceStarted) startIndoorService();
    if (previous === 'active' && next !== 'active') updateRecordingNotification();
    return;
  }
  if (mode !== 'gps') return;

  if (previous === 'active' && next.match(/inactive|background/)) {
    // The service is already running, so leaving only drops the watch that
    // needs a screen. Starting it here is what Android refuses.
    log.log('App backgrounded, the foreground service keeps the fixes coming');
    stopForegroundWatch();
    updateRecordingNotification();
  } else if (previous.match(/inactive|background/) && next === 'active') {
    log.log('App foregrounded, resuming the foreground watch');
    await ensureLocationWatch();
  }
}

function writeBackup(): void {
  void writeRideBackup();
}

/**
 * Crash-recovery backups. Written on every status transition and on each lap,
 * plus periodically while recording, so a kill loses at most one interval
 * while the writes land. A failed write is counted on the live store, which
 * the screen shows, because from then on a kill loses everything since the
 * last write that landed.
 * JS timers pause in the background, where each location batch or, indoors,
 * each sensor notification writes instead.
 * The stopped-state backup is written by the stop handler; clearing happens
 * only on discard or once the recording is safely persisted.
 */
function armBackups(status: RecordingStatus, laps: number): void {
  // Zustand notifies a listener added during a notification, so the session's
  // own subscription sees the transition that started it. Arming is keyed so
  // that costs nothing rather than a duplicate write.
  const key = `${status}:${laps}`;
  if (key === backupArmedFor) return;
  backupArmedFor = key;
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
  if (!isLive(status)) return;
  writeBackup();
  if (status !== 'recording') return;
  backupTimer = setInterval(writeBackup, BACKUP_INTERVAL_MS);
}

/**
 * Keep an indoor ride's process alive out of the foreground. Android freezes a
 * backgrounded app with no foreground service, sensor connections and all, so
 * the service is asked for while the screen still holds the foreground. Where
 * there is no such service, iOS, the Bluetooth background mode does the same.
 */
function startIndoorService(): void {
  const { sessionId, startTime } = useRecordingStore.getState();
  indoorServiceStarted = startIndoorRecordingService(sessionId ?? startTime ?? undefined);
  if (indoorServiceStarted) updateRecordingNotification();
}

/**
 * Record an indoor sample from a sensor notification while the tick is paused.
 * React Native stops JS timers in the background, and sensor notifications are
 * what still arrives. The ride is divided into sample periods and the first
 * notification in each period records its sample, so a sensor that notifies
 * slightly under a period apart still records every notification, and one that
 * notifies faster records once per period. The backup is written once an
 * interval of them has passed. In front the tick owns the sampling, so the two never interleave.
 */
function sampleFromSensor(): void {
  if (appState !== 'background') return;
  const { mode, status, startTime, streams, addIndoorSample } = useRecordingStore.getState();
  if (mode !== 'indoor' || status !== 'recording' || startTime == null) return;
  const now = Date.now();
  const last = streams.time[streams.time.length - 1];
  const cell = (ms: number): number => Math.floor(ms / INDOOR_SAMPLE_MS);
  if (last !== undefined && cell(now - startTime) <= cell(last * 1000)) return;
  addIndoorSample();
  void writeRideBackupIfDue(now);
}

/**
 * Follow the app in and out of the foreground. A cold start from a widget, a
 * tile, a shortcut or Siri runs this before Android has resumed the activity,
 * and on a release build that is fast enough to matter. Assuming `active` here
 * left the transition into it looking like no transition at all, so nothing
 * retried the service Android had just refused and nothing started the watch.
 * Only `inactive` and `background` mean not-foreground, the same test
 * `handleAppStateChange` applies. `unknown` is a state React Native reports
 * before it has decided, and treating it as backgrounded would hold the watch
 * off a session that is perfectly in front.
 */
function followAppState(): void {
  const current = AppState.currentState;
  appState = current === 'inactive' || current === 'background' ? current : 'active';
  appStateSub = AppState.addEventListener('change', (next) => {
    void handleAppStateChange(next);
  });
}

function startSampling(mode: RecordingMode | null): void {
  if (mode !== 'indoor' && mode !== 'gps') return;
  followAppState();

  if (mode === 'indoor') {
    indoorTimer = setInterval(
      () => useRecordingStore.getState().addIndoorSample(),
      INDOOR_SAMPLE_MS
    );
    startIndoorService();
    return;
  }

  void ensureLocationWatch().catch((e) => log.error('Failed to start location watch:', e));
}

function stopSampling(): void {
  if (indoorTimer) {
    clearInterval(indoorTimer);
    indoorTimer = null;
  }
  if (indoorServiceStarted) {
    indoorServiceStarted = false;
    stopIndoorRecordingService();
  }
  disarmServiceWatch();
  serviceStarted = false;
  appStateSub?.remove();
  appStateSub = null;
  stopForegroundWatch();
  useRecordingLiveStore.getState().setBackgroundTrackingFailed(false);
  stopBackgroundLocation().catch((e) => log.error('Failed to stop background location:', e));
}

/**
 * A followed step that ends closes a lap at its own boundary, whether or not the athlete wants the
 * buzz. An update that crossed steps asks for one vibration, not one each. A restore or a resume
 * moves no step through here, since the subscription starts after the state is read.
 */
function closeStepLaps(workout: WorkoutFollow | null, previous: WorkoutFollow | null): void {
  if (!workout || !previous) return;
  const boundaries = stepBoundaries(previous.follow, workout.follow);
  if (boundaries.length === 0) return;
  const store = useRecordingStore.getState();
  for (const at of boundaries) store.addLap(at);
  if (!readStepVibrate()) return;
  sessionGuidanceCue.requestVibration();
  updateRecordingNotification();
  void vibrateIosForStep(AppState.currentState === 'active');
}

function startSession(): void {
  if (running) return;
  running = true;
  const { status, mode, laps } = useRecordingStore.getState();
  log.log(`Starting recording session (${mode})`);

  // A ride restored mid auto-pause keeps it, so the detector can resume it.
  const live = useRecordingLiveStore.getState();
  live.setAutoPaused(status === 'paused' && live.autoPaused);
  syncAutoPauseDetector();

  sessionUnsubscribes.push(
    useRecordingPreferences.subscribe(syncAutoPauseDetector),
    useRecordingStore.subscribe((state, previous) => {
      // Raw fixes arrive from the foreground watch and from the background
      // task, so auto-pause reads the store rather than either callback.
      if (state.activityType !== previous.activityType) syncAutoPauseDetector();
      if (state.rawSpeed !== previous.rawSpeed) evaluateAutoPause();
      if (state.latestSensor !== previous.latestSensor) sampleFromSensor();
      if (state.status !== previous.status || state.laps.length !== previous.laps.length) {
        armBackups(state.status, state.laps.length);
        // Pausing swaps the button and stops the clock, so the notification is
        // wrong the moment either changes rather than at the next fix.
        updateRecordingNotification();
      }
      if (state.workout !== previous.workout) closeStepLaps(state.workout, previous.workout);
      // A pause has to reach the card now. Waiting out the tick leaves a lock
      // screen counting up through a stop the rider has already made.
      if (state.status !== previous.status) refreshLiveActivity();
      // A sport changed mid-ride moves the source of samples with it.
      if (state.mode !== previous.mode && state.status === previous.status) {
        stopSampling();
        startSampling(state.mode);
      }
    }),
    // The followed route's off-route line reaches the screen-off surfaces on the state
    // change only: the notification re-posts with the line (and, once, the vibration) and the
    // card takes the same line.
    useRecordingLiveStore.subscribe((state, previous) => {
      if (state.guidance === previous.guidance) return;
      if (!sessionGuidanceCue.observe(state.guidance).changed) return;
      updateRecordingNotification();
      refreshLiveActivity();
    }),
    installRecordingNotificationActions(),
    followChosenRoute()
  );

  armBackups(status, laps.length);
  beginLiveActivity();
  liveActivityTimer = setInterval(refreshLiveActivity, LIVE_ACTIVITY_REFRESH_MS);

  startSampling(mode);
  sensorPort?.begin();
}

function stopSession(): void {
  if (!running) return;
  running = false;
  sessionGeneration += 1;
  log.log('Stopping recording session');

  for (const unsubscribe of sessionUnsubscribes) unsubscribe();
  sessionUnsubscribes = [];
  sessionGuidanceCue.reset();
  setAutoPauseDetector(null);

  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
  if (liveActivityTimer) {
    clearInterval(liveActivityTimer);
    liveActivityTimer = null;
  }
  stopSampling();
  finishLiveActivity();
  backupArmedFor = null;
  clearRecordingNotification();
  useRecordingLiveStore.getState().reset();
  sensorPort?.end();
}

/**
 * Tie the recording session to the store rather than to the recording screen.
 * `startRecording` starts the watch, the indoor tick and the backups;
 * `stopRecording` and `reset` end them. The screen is only a viewer, so a tab
 * tap mid-ride no longer stops the GPS while the clock keeps running.
 */
export function installRecordingSession(sensors?: SensorSessionPort): () => void {
  if (installUnsubscribe) return installUnsubscribe;
  sensorPort = sensors ?? null;

  const react = (status: RecordingStatus): void => {
    if (isLive(status) && useRecordingStore.getState().mode !== 'manual') startSession();
    else stopSession();
  };

  const unsubscribe = useRecordingStore.subscribe((state, previous) => {
    if (state.status !== previous.status || state.mode !== previous.mode) react(state.status);
    // A stopped ride leaves its card up, asking to be saved. Saving or discarding
    // answers it, and both settle the store back to idle.
    if (previous.status === 'stopped' && state.status === 'idle') dismissEndedLiveActivity();
  });
  const stopListening = installLiveActivityControls();

  installUnsubscribe = () => {
    unsubscribe();
    stopListening();
    installUnsubscribe = null;
    stopSession();
    sensorPort = null;
  };

  // A card outlives the process that made it, so a terminated app leaves one
  // counting on the lock screen. Reap before the restored status can start a
  // session, or the orphan and the new card sit side by side.
  reapOrphanedLiveActivities();

  // The Android notification outlives it the same way, and for a worse reason:
  // re-posting it took ownership from the foreground service, so a force-stop
  // leaves it on screen with live-looking buttons and no ride, indefinitely.
  // `stopSession` cannot reach it, that path is what an abnormal end skips. A
  // ride restored still live keeps it and re-adopts it below.
  const restored = useRecordingStore.getState().status;
  if (!isLive(restored)) clearRecordingNotification();
  react(restored);
  return installUnsubscribe;
}
