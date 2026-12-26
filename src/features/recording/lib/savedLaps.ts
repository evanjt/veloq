import type { FfiLoggedStep } from 'veloqrs';
import type { RecordingLap, RecordingStreams } from '../types';
import { pausedSecondsBetween, type PauseInterval } from './pausedTime';
import { ffiStepTarget, type StepSpan } from './planFollow';

/**
 * Store laps moved onto the saved window: the same time origin, distance
 * origin and sample indices as the saved streams. `streams` are the saved
 * streams, already rebased to zero, `timeBase` is the store time of their
 * first sample and `trimStartIndex` its store index. A lap outside the window
 * is dropped and one crossing its edge is clipped to it.
 */
export function rebaseLaps(
  laps: RecordingLap[],
  streams: RecordingStreams,
  timeBase: number,
  trimStartIndex: number,
  pauseIntervals: readonly PauseInterval[]
): RecordingLap[] {
  const end = timeBase + (streams.time.at(-1) ?? 0);
  const movingAt = (time: number) =>
    Math.max(0, time - timeBase - pausedSecondsBetween(pauseIntervals, timeBase, time));
  const saved: RecordingLap[] = [];
  for (const lap of laps) {
    const startTime = Math.max(timeBase, lap.startTime);
    const endTime = Math.min(end, lap.endTime);
    if (endTime <= startTime) continue;
    saved.push({
      index: saved.length,
      startTime: startTime - timeBase,
      endTime: endTime - timeBase,
      startIndex: Math.max(0, lap.startIndex - trimStartIndex),
      endIndex: Math.min(streams.time.length - 1, lap.endIndex - trimStartIndex),
      movingEndTime: movingAt(endTime),
    });
  }
  return saved;
}

/**
 * The laps of a saved ride, closed: the laps the athlete pressed, then one
 * more from the last press to the end of the ride when time remains after it,
 * or the one lap over the whole ride when none was pressed. The FIT writer
 * takes laps that cover the ride, so every saved file goes through here.
 * `pausedSeconds` is the pause inside the saved window, which the closing
 * lap's moving time leaves out.
 */
export function withClosingLap(
  streams: RecordingStreams,
  laps: readonly RecordingLap[],
  pausedSeconds: number
): RecordingLap[] {
  const closed = [...laps];
  const elapsed = streams.time.at(-1) ?? 0;
  const last = closed.at(-1);
  if (!last || last.endTime < elapsed) {
    closed.push({
      index: closed.length,
      startTime: last?.endTime ?? 0,
      endTime: elapsed,
      startIndex: last ? last.endIndex + 1 : 0,
      endIndex: streams.time.length - 1,
      movingEndTime: Math.max(0, elapsed - Math.max(0, pausedSeconds)),
    });
  }
  return closed;
}

/**
 * Elapsed seconds since the start at which the moving clock read `movingSeconds`: the moving
 * time plus every pause that began before that moment. A moment on a pause's first instant is
 * before it.
 */
function elapsedAtMoving(intervals: readonly PauseInterval[], movingSeconds: number): number {
  let elapsed = movingSeconds;
  for (const { start, end } of [...intervals].sort((a, b) => a.start - b.start)) {
    if (start >= elapsed) break;
    elapsed += Math.max(0, end - start);
  }
  return elapsed;
}

/**
 * The followed steps moved onto the saved window, as laps are: seconds from the window's first
 * sample. Step times are on the moving clock in milliseconds, so the pauses are given back first.
 * The step under way closes at the window's end, a step never begun keeps no times, and a step the
 * trim cut away whole is dropped. `timeBase` is the store time of the window's first sample.
 */
export function rebaseSteps(
  spans: readonly StepSpan[],
  streams: RecordingStreams,
  timeBase: number,
  pauseIntervals: readonly PauseInterval[]
): FfiLoggedStep[] {
  const end = streams.time.at(-1) ?? 0;
  const saved: FfiLoggedStep[] = [];
  for (const { line, startedAt, endedAt } of spans) {
    const planned = {
      text: line.text,
      rest: line.kind === 'rest',
      ...(line.durationSeconds != null ? { plannedSeconds: line.durationSeconds } : {}),
      ...(line.distanceMetres != null ? { plannedMetres: line.distanceMetres } : {}),
      targets: (line.targets ?? []).map(ffiStepTarget),
    };
    if (startedAt == null) {
      saved.push(planned);
      continue;
    }
    const at = (ms: number) => elapsedAtMoving(pauseIntervals, ms / 1000) - timeBase;
    const from = at(startedAt);
    const to = endedAt == null ? end : at(endedAt);
    // Ended before the window opens or began once it had closed: the trim took it whole.
    if (to <= 0 || from >= end) continue;
    saved.push({ ...planned, startSeconds: Math.max(0, from), endSeconds: Math.min(end, to) });
  }
  return saved;
}
