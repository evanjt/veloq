import type { RecordingLap, RecordingStreams } from '../types';
import { pausedSecondsBetween, type PauseInterval } from './pausedTime';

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
