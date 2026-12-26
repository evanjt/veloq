import type { FfiStepBlock } from 'veloqrs';
import type { RecordingMode, RecordingStatus, RecordingStreams } from '../types';
import { calculateSpeed } from '@/shared/math';
import type { PauseInterval } from './pausedTime';
import {
  remainingMetres,
  remainingSeconds,
  syncFollow,
  targetsNow,
  type FollowState,
  type StepTarget,
  type WorkoutFollow,
} from './planFollow';

interface ClockState {
  status: RecordingStatus;
  startTime: number | null;
  pausedDuration: number;
  _pauseStart: number | null;
  stopTime?: number | null;
}

/**
 * The distance a plan's distance steps are measured on: what GPS recorded. Indoors it is what a
 * speed sensor's samples have integrated, once they have integrated any, so a foot pod's metres
 * finish a step. Before that there is no distance to read, and a step must not finish on a number
 * that never moves.
 */
export function recordedDistance(state: {
  mode: RecordingMode | null;
  streams: RecordingStreams;
}): number | null {
  const distance = state.streams.distance[state.streams.distance.length - 1] ?? 0;
  if (state.mode === 'gps') return distance;
  if (state.mode === 'indoor' && distance > 0) return distance;
  return null;
}

/**
 * Paused milliseconds up to `now`. The store closes a pause only on resume, so
 * a surface drawn mid-pause has to add the pause it is standing in.
 */
function pausedMsAt(state: ClockState, now: number): number {
  const { status, pausedDuration, _pauseStart } = state;
  if (status !== 'paused' || !_pauseStart) return pausedDuration;
  return pausedDuration + Math.max(0, now - _pauseStart);
}

/** Moving milliseconds up to `now`, the one clock the screen, notification and Live Activity show. */
export function movingMsAt(state: ClockState, now: number): number {
  const { status, startTime } = state;
  if (!startTime || status === 'idle') return 0;
  const end = status === 'stopped' ? (state.stopTime ?? now) : now;
  return Math.max(0, end - startTime - pausedMsAt(state, end));
}

interface LiveFigures {
  /** Metres recorded by the last fix. */
  distance: number;
  /** Moving seconds on the clock, which keeps running while no fix arrives. */
  movingSeconds: number;
  /** Metres per second over the moving clock. */
  avgSpeed: number;
  /** Moving seconds since the last lap press. */
  lapTime: number;
}

/**
 * The figures the screen, the notification and the Live Activity share. Time is
 * `movingMsAt` on every surface, so a stretch with no fix counts on all of them.
 */
export function liveFigures(
  state: ClockState & {
    streams: Pick<RecordingStreams, 'distance'>;
    laps?: readonly { movingEndTime: number }[];
  },
  now: number
): LiveFigures {
  const { distance: series } = state.streams;
  const distance = series[series.length - 1] ?? 0;
  const movingSeconds = movingMsAt(state, now) / 1000;
  const lastLap = state.laps?.[state.laps.length - 1];
  return {
    distance,
    movingSeconds,
    avgSpeed: calculateSpeed(distance, movingSeconds),
    lapTime: Math.max(0, movingSeconds - (lastLap?.movingEndTime ?? 0)),
  };
}

type WorkoutClockState = ClockState & {
  workout: WorkoutFollow | null;
  mode: RecordingMode | null;
  streams: RecordingStreams;
};

/** The followed plan brought up to `now`, or the same object when nothing moved. */
export function syncedWorkout(state: WorkoutClockState, now: number): WorkoutFollow | null {
  const { workout } = state;
  if (!workout) return null;
  const follow = syncFollow(workout.follow, movingMsAt(state, now), recordedDistance(state));
  return follow === workout.follow ? workout : { ...workout, follow };
}

export interface WorkoutView {
  name: string;
  bar: readonly FfiStepBlock[];
  follow: FollowState;
  remainingSeconds: number | null;
  remainingMetres: number | null;
  /** The current step's targets as they stand now, a ramp at the point it has reached. */
  targets: StepTarget[];
}

/**
 * The followed plan as the screen shows it at `now`. Every surface reads it
 * through here, so the countdown and the step the store advances to on the
 * next sample are the same arithmetic.
 */
export function workoutAt(state: WorkoutClockState, now: number): WorkoutView | null {
  const workout = syncedWorkout(state, now);
  if (!workout) return null;
  const clock = movingMsAt(state, now);
  const distance = recordedDistance(state);
  return {
    name: workout.name,
    bar: workout.bar,
    follow: workout.follow,
    remainingSeconds: remainingSeconds(workout.follow, clock),
    remainingMetres: remainingMetres(workout.follow, distance),
    targets: targetsNow(workout.follow, clock, distance),
  };
}

function closePause(
  intervals: PauseInterval[],
  startTime: number | null,
  pauseStart: number | null,
  now: number
): PauseInterval[] {
  if (!startTime || !pauseStart) return intervals;
  return [...intervals, { start: (pauseStart - startTime) / 1000, end: (now - startTime) / 1000 }];
}

/**
 * The paused time after a pause that began at `from` ends at `now`: the total and the interval
 * list move together, so no transition updates one without the other. A `from` of null is no
 * open pause and leaves both as they were.
 */
export function withPauseClosed(
  state: { pausedDuration: number; pauseIntervals: PauseInterval[]; startTime: number | null },
  from: number | null,
  now: number
): { pausedDuration: number; pauseIntervals: PauseInterval[] } {
  return {
    pausedDuration: state.pausedDuration + (from ? now - from : 0),
    pauseIntervals: closePause(state.pauseIntervals, state.startTime, from, now),
  };
}
