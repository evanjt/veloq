/**
 * Every background-job figure the routes screens follow, in one read.
 *
 * Four timers polled four standalone exports on the one screen, each taking
 * the engine lock on its own interval, and the elevation count was read from
 * three files on three schedules. This is the poller consolidation, not a
 * screen read: nothing it carries is drawn as content, and it is refreshed by
 * a tick rather than by an announcement, because progress deliberately has no
 * observer event.
 */

import { getRoutesStatusData as ffiGetRoutesStatusData } from '../generated/veloqrs';
import type { DelegateHost } from './host';
import {
  ELEVATION_PHASE_NAMES,
  type ElevationBackfillPhase,
  type ElevationBackfillProgress,
} from './elevation';
import {
  STREAM_PHASE_NAMES,
  type StreamBackfillPhase,
  type StreamBackfillProgress,
} from './streamBackfill';
import { CUTOVER_PHASE_NAMES, type CutoverPhase } from './cutover';
import { DETECTION_STATUS_NAMES, type DetectionStatus } from './detection';
import type { SectionDetectionProgress } from '../conversions';

export interface RoutesStatus {
  /** The running detection, or null when no run holds the slot. */
  detection: SectionDetectionProgress | null;
  /** How the last finished detect ended: idle, complete or error. */
  detectionOutcome: DetectionStatus;
  stream: Omit<StreamBackfillProgress, 'phase'> & { phase: StreamBackfillPhase };
  /** Activities with no stored series, on the elevation count's terms. */
  streamRemaining: number | null;
  /** Bytes those activities' series would download, null on the same terms. */
  streamRemainingBytes: number | null;
  elevation: Omit<ElevationBackfillProgress, 'phase'> & { phase: ElevationBackfillPhase };
  /**
   * Stored tracks still owed a fetch. Null while a pass is running, which
   * reports its own progress, and null when the engine cannot answer, which
   * must never read as a finished backfill.
   */
  elevationRemaining: number | null;
  elevationPaused: boolean;
  /** `run` is the running cutover's id, for `cancelRun`, or null between runs. */
  cutover: { phase: CutoverPhase; running: boolean; run: number | null };
  /** The retired map's ground pairs are being worked out on a thread of their own. */
  retiredPairsRunning: boolean;
  /** Tiles processed and tiles in the sweep, `[0, 0]` when none runs. */
}

/**
 * Read every figure at once. Null is the engine not being open, and a failed
 * read throws, which each caller reads its own way: a count is not a zero and a
 * phase is not idle.
 */
export function getRoutesStatusData(host: DelegateHost): RoutesStatus | null {
  if (!host.ready) return null;
  const status = host.timed('getRoutesStatusData', () => ffiGetRoutesStatusData());
  return {
    detection: status.detection ?? null,
    detectionOutcome: DETECTION_STATUS_NAMES[status.detectionOutcome],
    stream: {
      ...status.stream,
      phase: STREAM_PHASE_NAMES[status.stream.phase],
    },
    streamRemaining: status.streamRemaining ?? null,
    streamRemainingBytes: status.streamRemainingBytes ?? null,
    elevation: {
      ...status.elevation,
      phase: ELEVATION_PHASE_NAMES[status.elevation.phase],
    },
    elevationRemaining: status.elevationRemaining ?? null,
    elevationPaused: status.elevationPaused,
    cutover: {
      phase: CUTOVER_PHASE_NAMES[status.cutover.phase],
      running: status.cutover.running,
      run: status.cutover.run ?? null,
    },
    retiredPairsRunning: status.retiredPairsRunning,
  };
}
