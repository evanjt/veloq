import type { FfiStepBlock } from 'veloqrs';
import type { RecordingMode, RecordingStatus, RecordingStreams } from '../types';
import type { PauseInterval } from './pausedTime';
import {
  remainingMetres,
  remainingSeconds,
  syncFollow,
  type FollowState,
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
 * The distance a plan's distance steps are measured on: what GPS recorded, and
 * none indoors, where nothing records distance and a step must not finish on a
 * number that never moves.
 */
export function recordedDistance(state: {
  mode: RecordingMode | null;
  streams: RecordingStreams;
}): number | null {
  if (state.mode !== 'gps') return null;
  return state.streams.distance[state.streams.distance.length - 1] ?? 0;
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
  };
}

export function closePause(
  intervals: PauseInterval[],
  startTime: number | null,
  pauseStart: number | null,
  now: number
): PauseInterval[] {
  if (!startTime || !pauseStart) return intervals;
  return [...intervals, { start: (pauseStart - startTime) / 1000, end: (now - startTime) / 1000 }];
}
