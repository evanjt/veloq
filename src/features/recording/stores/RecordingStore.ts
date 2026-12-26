import { engine, type FfiStepBlock } from 'veloqrs';
import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { haversineDistance } from '@/shared/geo/distance';
import { create } from 'zustand';

import { getMaxPlausibleSpeed } from '@/features/recording/lib/sportCategoryDetector';
import {
  pausedSecondsBetween,
  wallSecondsAtMoving,
  type PauseInterval,
} from '@/features/recording/lib/pausedTime';
import {
  readFixClock,
  stepFixClock,
  unsetFixClock,
  type FixClock,
} from '@/features/recording/lib/fixClock';
import { clockStep, type ClockLook } from '@/features/recording/lib/clockStep';
import { getRecordingMode } from '@/features/recording/lib/recordingModes';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import {
  advance,
  startFollow,
  type PlanLine,
  type WorkoutFollow,
} from '@/features/recording/lib/planFollow';
import {
  movingMsAt,
  recordedDistance,
  syncedWorkout,
  withPauseClosed,
  workoutAt,
  type WorkoutView,
} from '@/features/recording/lib/recordingClock';
import {
  freshPower,
  freshReading,
  freshValue,
  SENSOR_STALE_MS,
  type SensorSampleLite,
} from '@/features/recording/lib/sensorSamples';
import {
  accumulate,
  EMPTY_TOTALS,
  streamTotals,
  type RecordingTotals,
} from '@/features/recording/lib/recordingTotals';
import type {
  RecordingMode,
  RecordingStatus,
  RecordingStreams,
  RecordingGpsPoint,
  RecordingLap,
  ReviewDraft,
} from '../types';
import type { ActivityType } from '@/types';

// The pure helpers live in recording/lib; these names stay importable from the store path.
export { SENSOR_STALE_MS, freshValue, movingMsAt, streamTotals, workoutAt };
export type { WorkoutView };

type SensorStreamKind = 'heartrate' | 'power' | 'cadence' | 'speed';

/**
 * The speed a location fix reports, or null when it reports none. iOS gives -1
 * when Core Location has not determined a speed, typically on a cold first fix,
 * so a negative or non-finite value is absent rather than a measurement.
 */
function reportedSpeed(speed: number | null | undefined): number | null {
  return speed != null && Number.isFinite(speed) && speed >= 0 ? speed : null;
}

/** Index of the last sample that carries a position, or -1 when none does. */
function lastPositionedIndex(latlng: [number, number][]): number {
  for (let i = latlng.length - 1; i >= 0; i--) {
    if (latlng[i][0] !== 0 || latlng[i][1] !== 0) return i;
  }
  return -1;
}

const REANCHOR_AFTER = 3;

// Extends the run of refused fixes while each is a plausible move from the one
// before it, else starts a new run at this fix.
function nextRejectedRun(
  run: { latitude: number; longitude: number; elapsedSec: number }[],
  point: { latitude: number; longitude: number },
  elapsedSec: number,
  activityType: ActivityType
): { latitude: number; longitude: number; elapsedSec: number }[] {
  const fix = { latitude: point.latitude, longitude: point.longitude, elapsedSec };
  const last = run[run.length - 1];
  if (!last) return [fix];
  const dt = elapsedSec - last.elapsedSec;
  const delta = haversineDistance(last.latitude, last.longitude, fix.latitude, fix.longitude);
  return dt > 0 && delta / dt <= getMaxPlausibleSpeed(activityType) ? [...run, fix] : [fix];
}

interface RecordingState {
  status: RecordingStatus;
  athleteId: string | null;
  activityType: ActivityType | null;
  mode: RecordingMode | null;
  /**
   * Names the ride for as long as it lasts: the phone clock as it started, which a later step of
   * the phone clock does not move. `startTime` moves with a step, so it never names the ride.
   */
  sessionId: number | null;
  startTime: number | null;
  /** The receiver's clock minus the phone's, in ms, so a fix is placed at `timestamp - fixClock.offset`. */
  fixClock: FixClock;
  stopTime: number | null;
  pausedDuration: number;
  /** Each pause as elapsed seconds since startTime, so any stream window can subtract its own. */
  pauseIntervals: PauseInterval[];
  streams: RecordingStreams;
  /** Kept per appended sample; `streamTotals` rebuilds them for a restore. */
  totals: RecordingTotals;
  laps: RecordingLap[];
  pairedEventId: number | null;
  /** The week plan line the recording started from, joined to the activity when it is saved. */
  lineId: string | null;
  /**
   * The planned workout this recording follows, frozen at the start so a
   * calendar refresh never moves it, with the progress through it on the
   * moving clock. Null for a recording with no plan.
   */
  workout: WorkoutFollow | null;
  /**
   * The library holds this session. A saved ride can still sit here behind the
   * review screen's toast, and a sign-out or sign-in never holds or reopens it.
   */
  savedToLibrary: boolean;
  /**
   * The review screen's unsaved edits of this stopped ride. They live here
   * rather than in the screen so every backup of the ride carries them, and a
   * screen that unmounts on a sign-out or a kill reopens with them.
   */
  review: ReviewDraft | null;
  /** Sample-and-hold of the latest sensor values, written by the sensors feature. */
  latestSensor: Record<SensorStreamKind, SensorSampleLite | null>;
  /**
   * Speed from the last raw location fix, written whether or not points are
   * being recorded. Auto-pause needs a signal that survives a pause, and
   * `streams.speed` stops growing the moment `addGpsPoint` starts refusing.
   */
  rawSpeed: SensorSampleLite | null;
  // Internal: previous raw fix, so speed can be derived when the OS omits it
  _lastRawFix: { latitude: number; longitude: number; timestamp: number } | null;
  // Internal: the run of consecutive fixes the teleport guard refused, kept so
  // a bad anchor can be told from bad fixes
  _rejectedFixes: { latitude: number; longitude: number; elapsedSec: number }[];
  // Internal: track pause start for duration accumulation
  _pauseStart: number | null;
  // Internal: the next fix starts a new stretch after a pause by hand, so it
  // measures nothing from the fix before the pause
  _anchorNextFix: boolean;
  // Actions
  /** `startTime` is when a manual entry began, when it is not the moment of the call. */
  startRecording: (
    type: ActivityType,
    mode: RecordingMode,
    pairedEventId?: number,
    lineId?: string,
    startTime?: number
  ) => void;
  /**
   * Follow a planned workout from here. Called once, as the recording starts,
   * with the plan frozen for the session; an empty plan follows nothing.
   */
  followWorkout: (
    plan: { name: string; lines: readonly PlanLine[]; bar?: readonly FfiStepBlock[] } | null
  ) => void;
  /** The athlete moved on to the next step of the plan. */
  advanceWorkout: () => void;
  /** `at` is when the pause began, for a pause decided from fixes taken earlier. */
  pauseRecording: (at?: number) => void;
  /**
   * `at` is when the ride moved again, for a resume decided from fixes taken earlier.
   * A resume anchors the next fix: the ground covered while paused adds no distance.
   * An automatic resume passes `continuous`, since the short distance covered before
   * it latches is ridden.
   */
  resumeRecording: (at?: number, options?: { continuous?: boolean }) => void;
  /**
   * `at` is when Finish was pressed, for a press drained after the process that took it was gone:
   * the ride ends there and keeps no sample after it.
   */
  stopRecording: (at?: number) => void;
  /**
   * Take a stopped, unsaved ride back to a paused recording. The time since the
   * stop is a pause, so the moving clock reads what it read at the stop.
   */
  reopenStoppedRecording: () => void;
  changeActivityType: (type: ActivityType) => void;
  /**
   * `batch` places the fix by the standing offset and does not read it. `clockRead` says the fix's
   * clock was already read by `placeFix`, so it is placed the same way.
   */
  addGpsPoint: (
    point: RecordingGpsPoint,
    options?: { batch?: boolean; clockRead?: boolean }
  ) => void;
  /**
   * Reads one fix against the fix clock and gives its time on the phone's clock, the one the
   * start, the pauses and the plan are on. A fix is read once, since a new offset stands only on
   * two agreeing reads and a second read of one fix would confirm itself. `accept` is false for a
   * fix that disagrees with the offset and is not yet confirmed. A batch fix is placed by the
   * standing offset, which its caller read.
   */
  placeFix: (timestamp: number, options?: { batch?: boolean }) => { at: number; accept: boolean };
  /**
   * Looks at the phone clock against the boot clock and, when the phone clock was set since the
   * last look, shifts the session's stamps by the step so every reading stays continuous.
   */
  observeClock: () => void;
  /** Reads a background batch's newest fix against the session's fix clock, ahead of its points. */
  observeFixClock: (newestFixTime: number) => void;
  setRawLocationFix: (fix: RecordingGpsPoint, placedAt?: number) => void;
  setSensorSample: (kind: SensorStreamKind, value: number) => void;
  /** Indoor mode has no GPS points; a 1 Hz tick appends aligned sensor samples instead. */
  addIndoorSample: () => void;
  /**
   * Closes a lap. With no argument it ends now. A followed step passes its boundary as moving
   * milliseconds, and the lap ends there: its wall time and stream index come from the pauses. A
   * boundary at or before the last lap's end closes nothing.
   */
  addLap: (atMovingMs?: number) => void;
  /** Mark the session saved, only while the store still holds that athlete's ride. */
  markSavedToLibrary: (athleteId: string, sessionId: number) => void;
  /** Merge an edit into the review draft, only while the ride is stopped and unsaved. */
  editReview: (edit: ReviewDraft) => void;
  reset: () => void;
  /** Veloq raised a system permission dialog during this visit to the record screen. */
  dialogRaised: boolean;
  /** An interrupted ride is held and offered on this visit. */
  interruptedHeld: boolean;
  raiseDialog: () => void;
  setInterruptedHeld: (held: boolean) => void;
  endVisit: () => void;
}

/** Both clocks at the last look; never persisted, so a restored ride takes a new one. */
let lastClockLook: ClockLook | null = null;

function bootMs(): number | null {
  try {
    const boot = engine.bootElapsedMs();
    return Number.isFinite(boot) ? boot : null;
  } catch {
    return null;
  }
}

/** A pause or resume at `at`, held between `floor` and the present; now when `at` is absent. */
function clampStamp(at: number | undefined, floor: number): number {
  const now = Date.now();
  if (at === undefined) return now;
  return Math.min(now, Math.max(floor, at));
}

/** The streams, totals and laps cut to the samples taken up to `cut` elapsed seconds. */
function endedAtPress(
  state: { streams: RecordingStreams; laps: RecordingLap[] },
  cut: number
): { streams?: RecordingStreams; totals?: RecordingTotals; laps?: RecordingLap[] } {
  const { streams, laps } = state;
  const kept = streams.time.filter((t) => t <= cut).length;
  const lapsKept = laps.filter((lap) => lap.startTime < cut || lap.startTime === 0);
  const lapsChanged = lapsKept.length !== laps.length || laps.some((lap) => lap.endTime > cut);
  const out: { streams?: RecordingStreams; totals?: RecordingTotals; laps?: RecordingLap[] } = {};
  if (kept < streams.time.length) {
    const cutStreams = Object.fromEntries(
      Object.entries(streams).map(([key, column]) => [key, (column as number[]).slice(0, kept)])
    ) as unknown as RecordingStreams;
    out.streams = cutStreams;
    out.totals = streamTotals(cutStreams);
  }
  if (lapsChanged) {
    out.laps = lapsKept.map((lap) => ({
      ...lap,
      endTime: Math.min(lap.endTime, cut),
      endIndex: Math.min(lap.endIndex, kept - 1),
    }));
  }
  return out;
}

function keptOnReopen(review: ReviewDraft | null): ReviewDraft | null {
  if (!review) return null;
  const kept: ReviewDraft = {
    ...(review.name !== undefined ? { name: review.name } : {}),
    ...(review.notes !== undefined ? { notes: review.notes } : {}),
    ...(review.planAnswer !== undefined ? { planAnswer: review.planAnswer } : {}),
  };
  return Object.keys(kept).length > 0 ? kept : null;
}

/**
 * Streams the store may append to in place, so every start and reset takes its own arrays: a
 * spread of one shared literal would hand them all the same ones.
 */
function freshStreams(): RecordingStreams {
  return {
    time: [],
    latlng: [],
    altitude: [],
    heartrate: [],
    power: [],
    cadence: [],
    speed: [],
    distance: [],
  };
}

/** Every data field of a store holding no ride, the one place the idle state is written. */
function idleState() {
  return {
    status: 'idle' as RecordingStatus,
    athleteId: null,
    activityType: null,
    mode: null,
    sessionId: null,
    startTime: null,
    fixClock: unsetFixClock,
    stopTime: null,
    pausedDuration: 0,
    pauseIntervals: [],
    streams: freshStreams(),
    totals: { ...EMPTY_TOTALS },
    laps: [],
    pairedEventId: null,
    lineId: null,
    workout: null,
    savedToLibrary: false,
    review: null,
    latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    rawSpeed: null,
    _lastRawFix: null,
    _rejectedFixes: [],
    _pauseStart: null,
    _anchorNextFix: false,
  };
}

export const useRecordingStore = create<RecordingState>((set, get) => ({
  ...idleState(),

  // Visit flags sit outside idleState: a reset or a start must not clear them mid-visit.
  dialogRaised: false,
  interruptedHeld: false,
  raiseDialog: () => set({ dialogRaised: true }),
  setInterruptedHeld: (interruptedHeld) => set({ interruptedHeld }),
  endVisit: () => set({ dialogRaised: false }),

  startRecording: (type, mode, pairedEventId, lineId, startTime) => {
    lastClockLook = null;
    const now = Date.now();
    set({
      ...idleState(),
      status: 'recording',
      athleteId: recordingOwnerId(),
      activityType: type,
      mode,
      // The session keeps the moment of the call, so a manual entry stays one session.
      sessionId: now,
      startTime: startTime ?? now,
      fixClock: unsetFixClock,
      pairedEventId: pairedEventId ?? null,
      lineId: lineId ?? null,
    });
    get().observeClock();
  },

  observeClock: () => {
    const { status, startTime, _pauseStart, latestSensor } = get();
    if (status !== 'recording' && status !== 'paused') return;
    const boot = bootMs();
    if (boot === null) return;
    const look = { phone: Date.now(), boot };
    const step = clockStep(lastClockLook, look);
    lastClockLook = look;
    if (step === 0) return;
    const shifted = (sample: SensorSampleLite | null) =>
      sample ? { ...sample, at: sample.at + step } : null;
    set({
      startTime: startTime === null ? null : startTime + step,
      _pauseStart: _pauseStart === null ? null : _pauseStart + step,
      latestSensor: {
        heartrate: shifted(latestSensor.heartrate),
        power: shifted(latestSensor.power),
        cadence: shifted(latestSensor.cadence),
        speed: shifted(latestSensor.speed),
      },
      // The fix clock is the receiver's minus the phone's. The offset is kept and the step noted,
      // and the next fixes say whether they follow the receiver, which did not move.
      fixClock: stepFixClock(get().fixClock, step),
    });
  },

  followWorkout: (plan) => {
    const state = get();
    if (state.status !== 'recording' && state.status !== 'paused') return;
    if (!plan || plan.lines.length === 0) {
      set({ workout: null });
      return;
    }
    const follow = startFollow(plan.lines, movingMsAt(state, Date.now()), recordedDistance(state));
    set({ workout: { name: plan.name, bar: plan.bar ?? [], follow } });
  },

  advanceWorkout: () => {
    const state = get();
    if (state.status !== 'recording' && state.status !== 'paused') return;
    const now = Date.now();
    const workout = syncedWorkout(state, now);
    if (!workout) return;
    const follow = advance(workout.follow, movingMsAt(state, now), recordedDistance(state));
    set({ workout: { ...workout, follow } });
  },

  pauseRecording: (at) => {
    get().observeClock();
    const { status, startTime, pauseIntervals } = get();
    if (status !== 'recording') return;
    // A pause never opens before the ride started or the last pause closed,
    // nor after the moment it is taken.
    const lastEnd = pauseIntervals.at(-1)?.end;
    const floor =
      startTime && lastEnd !== undefined ? startTime + lastEnd * 1000 : (startTime ?? -Infinity);
    set({ status: 'paused', _pauseStart: clampStamp(at, floor) });
  },

  resumeRecording: (at, options) => {
    get().observeClock();
    const state = get();
    const { status, _pauseStart } = state;
    if (status !== 'paused') return;
    const now = clampStamp(at, _pauseStart ?? -Infinity);
    set({
      status: 'recording',
      ...withPauseClosed(state, _pauseStart, now),
      _pauseStart: null,
      // A stretch already marked as new, by a restore or an earlier resume with no fix since, stays
      // marked when a continuous resume follows it.
      _anchorNextFix: state._anchorNextFix || !options?.continuous,
    });
  },

  stopRecording: (at) => {
    get().observeClock();
    const state = get();
    const { status, _pauseStart, startTime } = state;
    if (status !== 'recording' && status !== 'paused') return;
    const stopAt = clampStamp(at, startTime ?? 0);
    const openPause = status === 'paused' && _pauseStart !== null && _pauseStart <= stopAt;
    set({
      status: 'stopped',
      stopTime: stopAt,
      ...withPauseClosed(state, openPause ? _pauseStart : null, stopAt),
      _pauseStart: null,
      ...(startTime && at !== undefined ? endedAtPress(state, (stopAt - startTime) / 1000) : {}),
    });
  },

  reopenStoppedRecording: () => {
    lastClockLook = null;
    const state = get();
    const { status, savedToLibrary, stopTime, review } = state;
    if (status !== 'stopped' || savedToLibrary || !stopTime) return;
    const now = Date.now();
    set({
      // The name and notes describe the ride and stay. The trim and the sport
      // were chosen against the ride as it stopped, which the resumed ride outgrows.
      review: keptOnReopen(review),
      status: 'paused',
      stopTime: null,
      ...withPauseClosed(state, stopTime, now),
      _pauseStart: now,
    });
  },

  // Idle is every moment before a start, including a one-tap entry waiting on
  // its Start button. A finished recording is `stopped`, not idle, so the
  // guard that used to sit here never protected one: it only refused the sport
  // change the athlete most needs, the one that fixes a wrong tap.
  //
  // Once started, the recording mode follows the sport across gps and indoor so
  // the session's location watch or indoor sampler matches it. Samples already
  // recorded are kept. A sport entered by hand changes the sport only: manual is
  // a form, not a live capture, and switching to it would end the capture.
  changeActivityType: (type) => {
    const mode = getRecordingMode(type);
    if (get().status === 'idle' || mode === 'manual') {
      set({ activityType: type });
      return;
    }
    set({ activityType: type, mode });
  },

  observeFixClock: (newestFixTime) => {
    get().observeClock();
    if (get().status === 'idle') return;
    const reading = readFixClock(get().fixClock, newestFixTime, Date.now(), { batch: true });
    set({ fixClock: reading.clock });
  },

  placeFix: (timestamp, options) => {
    get().observeClock();
    const { status } = get();
    if (!options?.batch && (status === 'recording' || status === 'paused')) {
      const reading = readFixClock(get().fixClock, timestamp, Date.now());
      set({ fixClock: reading.clock });
      return { at: timestamp - reading.clock.offset, accept: reading.accept };
    }
    return { at: timestamp - get().fixClock.offset, accept: true };
  },

  addGpsPoint: (point, options) => {
    get().observeClock();
    const { status, startTime, streams, activityType, _anchorNextFix } = get();
    if (status !== 'recording' || !startTime) return;

    // The fix is read on the phone's clock from here on: the rules below compare it with the
    // start and the last sample, which are the phone's.
    if (!options?.batch && !options?.clockRead) {
      const reading = readFixClock(get().fixClock, point.timestamp, Date.now());
      set({ fixClock: reading.clock });
      if (!reading.accept) return;
    }
    const fixTime = point.timestamp - get().fixClock.offset;

    // A fix timestamped before the ride began is a cached position from earlier
    // (or elsewhere); recording it would give a negative time and a jump to the
    // first real fix.
    if (fixTime < startTime) return;

    const elapsedSec = (fixTime - startTime) / 1000;
    // Drop duplicate / out-of-order points. Foreground watcher and background
    // task can both deliver around a bg->fg transition; only accept points
    // strictly newer than the last, so distance and pace stay monotonic.
    const lastTime = streams.time[streams.time.length - 1];
    if (lastTime !== undefined && elapsedSec <= lastTime) return;

    // Samples taken indoors carry no position. Pad them with the FIT no-position
    // sentinel so this fix lands at its own index in the time-aligned streams.
    while (streams.latlng.length < streams.time.length) streams.latlng.push([0, 0]);
    const prevIndex = lastPositionedIndex(streams.latlng);
    // The first fix after a pause by hand starts a new stretch: the ground
    // covered while paused is not ridden, and its implied speed is not a speed.
    const prevLatlng = prevIndex >= 0 && !_anchorNextFix ? streams.latlng[prevIndex] : undefined;
    const prevDist = streams.distance[streams.distance.length - 1] ?? 0;

    let dist = prevDist;
    let speed = 0;
    if (prevLatlng) {
      const delta = haversineDistance(
        prevLatlng[0],
        prevLatlng[1],
        point.latitude,
        point.longitude
      );
      // dt runs from the same fix the delta does, so an indoor stretch between
      // them cannot shrink the interval and inflate the implied speed.
      const dt = elapsedSec - (streams.time[prevIndex] ?? 0);
      // The receiver's speed is its own velocity measurement, so a position
      // error does not move it: it is stored when reported. The position-derived
      // speed judges the jump below and is stored only when none is reported.
      const derived = dt > 0 ? delta / dt : null;
      speed = reportedSpeed(point.speed) ?? derived ?? 0;
      // Teleport guard: a jump implying an implausible speed for this sport is
      // GPS noise (multipath, cold-fix snap), not movement. Drop the point so
      // distance and pace are not poisoned.
      if (activityType && derived !== null && derived > getMaxPlausibleSpeed(activityType)) {
        // Fixes that agree with each other but not with the anchor mean the
        // anchor was the outlier (a cold-fix snap). Re-anchor on the third and
        // add no distance across the jump, as for a gap.
        const run = nextRejectedRun(get()._rejectedFixes, point, elapsedSec, activityType);
        if (run.length < REANCHOR_AFTER) {
          set({ _rejectedFixes: run });
          return;
        }
        speed = reportedSpeed(point.speed) ?? 0;
      } else {
        dist = prevDist + delta;
      }
    } else {
      speed = reportedSpeed(point.speed) ?? 0;
    }

    // Mutate the stream arrays in place to keep per-point cost O(1). A fresh
    // top-level `streams` object is still emitted so Zustand notifies
    // subscribers and downstream useMemo deps recompute; effects keyed on
    // `streams.x.length` fire because the length changes. Rebuilding all
    // arrays on every point was O(n) per call, O(n^2) per session.
    const { latestSensor, totals } = get();
    const nowMs = Date.now();
    const altitude = point.altitude ?? NaN;
    const heartrate = freshValue(latestSensor.heartrate, nowMs);
    streams.time.push(elapsedSec);
    streams.latlng.push([point.latitude, point.longitude]);
    streams.altitude.push(altitude);
    streams.speed.push(speed);
    streams.distance.push(dist);
    // Sensor streams stay index-aligned with time[] - sample-and-hold the
    // latest value per point, 0 (FIT no-data) when absent or stale.
    streams.heartrate.push(heartrate);
    streams.power.push(freshPower(latestSensor.power, nowMs));
    streams.cadence.push(freshValue(latestSensor.cadence, nowMs));
    set({
      streams: { ...streams },
      _rejectedFixes: [],
      _anchorNextFix: false,
      totals: accumulate(totals, altitude, heartrate),
      // Each fix moves the plan on at its own time, so a distance step ends on
      // the fix that covered it, in the foreground or in a background batch.
      workout: syncedWorkout(get(), fixTime),
    });
  },

  // `placedAt` is the fix's time on the phone's clock, which the stop timer and the pause stamps
  // share. The interval between two fixes is read from the receiver's own times.
  setRawLocationFix: (fix, placedAt = fix.timestamp) => {
    const { _lastRawFix } = get();
    let speed = reportedSpeed(fix.speed);
    if (speed == null && _lastRawFix) {
      const dt = (fix.timestamp - _lastRawFix.timestamp) / 1000;
      if (dt <= 0) return;
      speed =
        haversineDistance(
          _lastRawFix.latitude,
          _lastRawFix.longitude,
          fix.latitude,
          fix.longitude
        ) / dt;
    }
    set({
      _lastRawFix: {
        latitude: fix.latitude,
        longitude: fix.longitude,
        timestamp: fix.timestamp,
      },
      rawSpeed: speed == null ? get().rawSpeed : { value: Math.max(speed, 0), at: placedAt },
    });
  },

  setSensorSample: (kind, value) => {
    get().observeClock();
    if (!Number.isFinite(value) || value < 0) return;
    if (kind === 'speed' && get().mode !== 'indoor') return;
    set((state) => ({
      latestSensor: { ...state.latestSensor, [kind]: { value, at: Date.now() } },
    }));
  },

  addIndoorSample: () => {
    get().observeClock();
    const { status, startTime, streams, latestSensor } = get();
    if (status !== 'recording' || !startTime) return;

    const nowMs = Date.now();
    const elapsedSec = (nowMs - startTime) / 1000;
    const lastTime = streams.time[streams.time.length - 1];
    if (lastTime !== undefined && elapsedSec <= lastTime) return;

    // No position for indoor samples - latlng stays shorter and the FIT
    // writer emits invalid-position sentinels for the missing indices.
    const heartrate = freshValue(latestSensor.heartrate, nowMs);
    streams.time.push(elapsedSec);
    streams.altitude.push(NaN);
    // A missing or stale speed is no reading (NaN), not 0 m/s. Distance
    // integrates the fresh speed over the time since the previous sample.
    const speed = freshReading(latestSensor.speed, nowMs);
    const prevDistance = streams.distance[streams.distance.length - 1] ?? 0;
    // Distance integrates over moving time only: the wall-clock gap less the pauses in it. A
    // crash restore's gap is recorded as a pause, so it is covered too. A stretch with no sample
    // at all is capped at the stale limit, since no speed was read across it.
    const from = lastTime ?? elapsedSec;
    const paused = pausedSecondsBetween(get().pauseIntervals, from, elapsedSec);
    const moving = lastTime === undefined ? 0 : elapsedSec - lastTime - paused;
    const dt = Math.min(Math.max(0, moving), SENSOR_STALE_MS / 1000);
    streams.speed.push(speed ?? NaN);
    streams.distance.push(prevDistance + (speed === null ? 0 : speed * dt));
    streams.heartrate.push(heartrate);
    streams.power.push(freshPower(latestSensor.power, nowMs));
    streams.cadence.push(freshValue(latestSensor.cadence, nowMs));
    set({
      streams: { ...streams },
      totals: accumulate(get().totals, NaN, heartrate),
      workout: syncedWorkout(get(), nowMs),
    });
  },

  addLap: (atMovingMs) => {
    get().observeClock();
    const { status, startTime, pausedDuration, streams, laps, pauseIntervals } = get();
    if (!startTime) return;
    if (
      atMovingMs === undefined ? status !== 'recording' : status === 'idle' || status === 'stopped'
    )
      return;

    // Laps carry two clocks. startTime/endTime are wall clock so they index the
    // streams and the FIT lap timestamps; movingEndTime is the moving clock the
    // timer and the lap duration are measured on. Mixing them made lap distance
    // and average speed roughly double after any pause.
    const lastLap = laps[laps.length - 1];
    let elapsed: number;
    let movingElapsed: number;
    let endIndex: number;
    if (atMovingMs === undefined) {
      const now = Date.now();
      elapsed = (now - startTime) / 1000;
      movingElapsed = (now - startTime - pausedDuration) / 1000;
      endIndex = streams.time.length - 1;
    } else {
      movingElapsed = atMovingMs / 1000;
      if (movingElapsed <= (lastLap?.movingEndTime ?? 0)) return;
      elapsed = wallSecondsAtMoving(movingElapsed, pauseIntervals);
      endIndex = streams.time.length - 1;
      while (endIndex >= 0 && (streams.time[endIndex] ?? 0) > elapsed) endIndex -= 1;
      endIndex = Math.max(endIndex, lastLap ? lastLap.endIndex : -1);
    }
    const lap: RecordingLap = {
      index: laps.length,
      startTime: lastLap ? lastLap.endTime : 0,
      endTime: elapsed,
      startIndex: lastLap ? lastLap.endIndex + 1 : 0,
      endIndex,
      movingEndTime: movingElapsed,
    };

    set({ laps: [...laps, lap] });
  },

  editReview: (edit) => {
    const { status, savedToLibrary, review } = get();
    if (status !== 'stopped' || savedToLibrary) return;
    set({ review: { ...review, ...edit } });
  },

  markSavedToLibrary: (athleteId, sessionId) => {
    const { athleteId: owner, sessionId: session, status } = get();
    if (status === 'idle' || owner !== athleteId || session !== sessionId) return;
    set({ savedToLibrary: true });
  },

  reset: () => {
    lastClockLook = null;
    set(idleState());
    // The ride a missing-scope warning was waved through for has ended, saved
    // or discarded, and the next ride is warned or uploaded on its own terms.
    useUploadPermissionStore.getState().clearWithoutScope();
  },
}));
