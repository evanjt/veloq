import {
  addAltitude,
  EMPTY_ELEVATION_TRACK,
  elevationChange,
  type ElevationTrack,
} from './elevationChange';
import type { RecordingStreams } from '../types';

/**
 * What the live metrics need that a single sample cannot answer.
 *
 * The metrics hook used to rescan the whole altitude and heart-rate arrays on
 * every fix, so a five-hour ride at 1 Hz walked 18,000 entries three times a
 * second and the work over the ride was quadratic. These are kept per appended
 * sample instead, which is O(1) each, and the hook reads them.
 */
export interface RecordingTotals {
  /** Elevation gain over every sample so far by the engine's rule, in metres. */
  elevationGain: number;
  /** The altitude readings the gain is built from, the last one kept across gaps. */
  elevation: ElevationTrack;
  /** Sum of the heart-rate samples that carried a reading. */
  heartrateSum: number;
  /** How many of them did. */
  heartrateCount: number;
}

export const EMPTY_TOTALS: RecordingTotals = {
  elevationGain: 0,
  elevation: EMPTY_ELEVATION_TRACK,
  heartrateSum: 0,
  heartrateCount: 0,
};

/**
 * Scan a whole stream back into its totals.
 *
 * The crash restore sets the streams wholesale rather than appending them, so
 * that one path pays the scan once instead of accumulating.
 */
export function streamTotals(streams: RecordingStreams): RecordingTotals {
  let elevation = EMPTY_ELEVATION_TRACK;
  for (const altitude of streams.altitude) elevation = addAltitude(elevation, altitude);
  let heartrateSum = 0;
  let heartrateCount = 0;
  for (const hr of streams.heartrate) {
    if (hr > 0) {
      heartrateSum += hr;
      heartrateCount += 1;
    }
  }
  return {
    elevationGain: elevationChange(elevation).gain,
    elevation,
    heartrateSum,
    heartrateCount,
  };
}
/** One appended sample's contribution, the same arithmetic `streamTotals` does. */
export function accumulate(
  totals: RecordingTotals,
  altitude: number,
  heartrate: number
): RecordingTotals {
  const elevation = addAltitude(totals.elevation, altitude);
  return {
    elevationGain:
      elevation === totals.elevation ? totals.elevationGain : elevationChange(elevation).gain,
    elevation,
    heartrateSum: heartrate > 0 ? totals.heartrateSum + heartrate : totals.heartrateSum,
    heartrateCount: heartrate > 0 ? totals.heartrateCount + 1 : totals.heartrateCount,
  };
}
