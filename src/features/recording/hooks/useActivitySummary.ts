import { useMemo, useCallback } from 'react';
import { recordings } from 'veloqrs';

import type { RecordingStreams } from '@/features/recording/types';
import { calculateSpeed } from '@/shared/math';
import { pausedSecondsBetween, type PauseInterval } from '../lib/pausedTime';
import { parseManualSummary } from '../lib/parseManualSummary';
import { toFfiStreams } from '../lib/recordingFit';

export interface ActivitySummary {
  /** Moving time in seconds: the window's wall-clock span less its pauses. */
  duration: number;
  /** Wall-clock seconds the saved window spans, pauses included. */
  elapsed: number;
  distance: number;
  avgSpeed: number;
  elevationGain: number;
  avgHeartrate: number | null;
  avgPower: number | null;
  hasGps: boolean;
}

/** The distance (metres) and moving time (seconds) a trim removes. */
interface TrimDelta {
  distance: number;
  duration: number;
}

interface UseActivitySummaryArgs {
  streams: RecordingStreams;
  startTime: number | null;
  stopTime: number | null;
  pausedDuration: number;
  pauseIntervals: readonly PauseInterval[];
  trimStart: number;
  trimEnd: number;
  canTrim: boolean;
  isManual: boolean;
  /**
   * For manual entries, the duration/distance/HR values are passed in via route
   * params (as strings). These are the pre-parsed source params from
   * `useLocalSearchParams`.
   */
  params: {
    durationSeconds?: string;
    distance?: string;
    avgHr?: string;
  };
}

interface UseActivitySummary {
  summary: ActivitySummary;
  trimDelta: TrimDelta | null;
  getTrimmedStreams: () => RecordingStreams;
  /** Store index of the first sample `getTrimmedStreams` returns, so laps can be moved onto it. */
  trimStartIndex: number;
  /** Paused seconds inside the saved window, for the FIT writer's timer time. */
  pausedSecondsInWindow: number;
}

/**
 * Derives the activity summary (duration, distance, HR, elevation) and
 * the trim delta (difference vs full recording) from recorded streams. The
 * window's elevation gain and its heart rate and power averages are the
 * engine's, by the rules the saved file is written with.
 *
 * - `getTrimmedStreams()` returns sliced stream arrays for the currently
 *   selected trim window, or the original streams when trimming is not
 *   applicable.
 * - For manual entries (no GPS), duration/distance/HR come from route params
 *   and elevation is fixed at 0.
 */
export function useActivitySummary({
  streams,
  startTime,
  stopTime,
  pausedDuration,
  pauseIntervals,
  trimStart,
  trimEnd,
  canTrim,
  isManual,
  params,
}: UseActivitySummaryArgs): UseActivitySummary {
  // Get trimmed streams for upload
  const trimStartIndex = canTrim ? trimStart : 0;
  const getTrimmedStreams = useCallback(() => {
    if (!canTrim) return streams;
    return {
      latlng: streams.latlng.slice(trimStartIndex, trimEnd + 1),
      altitude: streams.altitude.slice(trimStartIndex, trimEnd + 1),
      distance: streams.distance.slice(trimStartIndex, trimEnd + 1),
      heartrate: streams.heartrate.slice(trimStartIndex, trimEnd + 1),
      power: streams.power.slice(trimStartIndex, trimEnd + 1),
      cadence: streams.cadence.slice(trimStartIndex, trimEnd + 1),
      speed: streams.speed.slice(trimStartIndex, trimEnd + 1),
      time: streams.time.slice(trimStartIndex, trimEnd + 1),
    };
  }, [canTrim, streams, trimStartIndex, trimEnd]);

  // The engine's handle on these streams, built once per recording. A trim
  // handle moves once a frame, and each window's gain and averages are then one
  // engine read that carries only the window's ends.
  const engineWindow = useMemo(
    () => (isManual ? undefined : recordings.recordingWindow(toFfiStreams(streams))),
    [isManual, streams]
  );

  // The inclusive point range actually being saved. Empty streams give an
  // empty range rather than a negative one, so every reader below can index.
  const savedWindow = useMemo<[number, number]>(() => {
    const last = streams.time.length - 1;
    if (last < 0) return [0, -1];
    const from = canTrim ? Math.max(0, Math.min(trimStart, last)) : 0;
    const to = Math.max(from, Math.min(canTrim ? trimEnd : last, last));
    return [from, to];
  }, [streams, canTrim, trimStart, trimEnd]);

  // Compute summary stats (with optional trimming)
  const summary = useMemo<ActivitySummary>(() => {
    if (isManual) {
      // Route params are free-form strings; a non-numeric value must not save as NaN.
      const manual = parseManualSummary(params);
      return {
        ...manual,
        elapsed: manual.duration,
        elevationGain: 0,
        avgPower: null as number | null,
        hasGps: false,
      };
    }

    const [from, to] = savedWindow;

    const startDist = canTrim ? (streams.distance[trimStart] ?? 0) : 0;
    const endDist = canTrim
      ? (streams.distance[trimEnd] ?? 0)
      : (streams.distance[streams.distance.length - 1] ?? 0);
    const totalDistance = endDist - startDist;

    // Stream time values are seconds; startTime/stopTime are milliseconds. Stream
    // times run on wall clock, so a window measured from them still holds its pauses.
    const windowed = canTrim && to - from >= 1;
    const wallMs = startTime ? (stopTime ?? Date.now()) - startTime : 0;
    const elapsed = startTime
      ? windowed
        ? Math.max(0, streams.time[to] - streams.time[from])
        : wallMs / 1000
      : 0;
    const moving = startTime
      ? windowed
        ? Math.max(
            0,
            elapsed - pausedSecondsBetween(pauseIntervals, streams.time[from], streams.time[to])
          )
        : (wallMs - pausedDuration) / 1000
      : 0;

    const figures =
      engineWindow && to >= from
        ? recordings.recordingWindowSummary(engineWindow, from, to)
        : undefined;

    const points = Math.min(to, streams.latlng.length - 1) - from + 1;

    return {
      duration: moving,
      elapsed,
      distance: totalDistance,
      avgSpeed: calculateSpeed(totalDistance, moving),
      elevationGain: figures?.elevationGain ?? 0,
      avgHeartrate: figures?.avgHeartrate ?? null,
      avgPower: figures?.avgPower ?? null,
      hasGps: points > 0,
    };
  }, [
    isManual,
    params,
    streams,
    startTime,
    stopTime,
    pausedDuration,
    pauseIntervals,
    canTrim,
    trimStart,
    trimEnd,
    engineWindow,
    savedWindow,
  ]);

  // Compute trim delta when trimming is active
  const trimDelta = useMemo<TrimDelta | null>(() => {
    if (!canTrim || (trimStart === 0 && trimEnd === streams.time.length - 1)) return null;

    const fullDist =
      (streams.distance[streams.distance.length - 1] ?? 0) - (streams.distance[0] ?? 0);
    const fullElapsed =
      startTime && streams.time.length >= 2
        ? Math.max(
            0,
            streams.time[streams.time.length - 1] -
              streams.time[0] -
              pausedSecondsBetween(
                pauseIntervals,
                streams.time[0],
                streams.time[streams.time.length - 1]
              )
          )
        : 0;

    const distRemoved = Math.max(0, fullDist - summary.distance);
    const durationRemoved = Math.max(0, fullElapsed - summary.duration);

    if (distRemoved === 0 && durationRemoved === 0) return null;
    return { distance: distRemoved, duration: durationRemoved };
  }, [canTrim, trimStart, trimEnd, streams, startTime, pauseIntervals, summary]);

  // Pauses inside the window actually saved, whether trimmed or whole.
  const pausedSecondsInWindow = useMemo(() => {
    if (isManual) return 0;
    const [from, to] = savedWindow;
    if (to - from < 1) return pausedDuration / 1000;
    return pausedSecondsBetween(pauseIntervals, streams.time[from], streams.time[to]);
  }, [isManual, savedWindow, streams, pauseIntervals, pausedDuration]);

  return { summary, trimDelta, getTrimmedStreams, trimStartIndex, pausedSecondsInWindow };
}
