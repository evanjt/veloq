import { recordings, type FfiRecordingLap, type FfiRecordingStreams } from 'veloqrs';
import { present } from 'veloqrs/src/delegates/optional';

import { withClosingLap } from './savedLaps';
import type { RecordingLap, RecordingStreams } from '../types';
import type { ActivityType } from '@/types';

/**
 * A recording's streams as the engine takes them. A fix that is missing from
 * the store crosses as NaN, which the engine reads as no fix.
 */
export function toFfiStreams(streams: RecordingStreams): FfiRecordingStreams {
  return {
    time: streams.time,
    latitude: streams.time.map((_, i) => streams.latlng[i]?.[0] ?? NaN),
    longitude: streams.time.map((_, i) => streams.latlng[i]?.[1] ?? NaN),
    altitude: streams.altitude ?? [],
    heartrate: streams.heartrate ?? [],
    power: (streams.power ?? []).map((watts) => watts ?? undefined),
    cadence: streams.cadence ?? [],
    speed: (streams.speed ?? []).map((v) => (Number.isFinite(v) ? v : NaN)),
    distance: streams.distance ?? [],
  };
}

/**
 * A lap's bounds as the FIT writer takes them. The writer summarises each lap
 * from the samples it spans, so a lap with no sample crosses with no last one.
 */
function toFfiLap(lap: RecordingLap): FfiRecordingLap {
  return present({
    startTime: lap.startTime,
    endTime: lap.endTime,
    movingEndTime: lap.movingEndTime,
    startIndex: Math.max(0, lap.startIndex),
    endIndex: lap.endIndex >= Math.max(0, lap.startIndex) ? lap.endIndex : undefined,
  });
}

/**
 * The FIT file of a recording, written by the engine. `laps` are the laps the
 * athlete pressed, on the saved window's clock and indices; the closing lap is
 * added here, from the last press to the end of the ride.
 */
export function writeRecordingFit(params: {
  activityType: ActivityType;
  startTime: Date;
  streams: RecordingStreams;
  laps: readonly RecordingLap[];
  /** Total paused seconds, which the timer time leaves out. */
  pausedTimeSeconds?: number;
}): ArrayBuffer {
  const pausedTimeSeconds = params.pausedTimeSeconds ?? 0;
  return recordings.writeRecordingFit({
    activityType: params.activityType,
    startUnixMillis: params.startTime.getTime(),
    pausedSeconds: pausedTimeSeconds,
    streams: toFfiStreams(params.streams),
    laps: withClosingLap(params.streams, params.laps, pausedTimeSeconds).map(toFfiLap),
  });
}
