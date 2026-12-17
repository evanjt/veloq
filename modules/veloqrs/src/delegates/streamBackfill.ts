/**
 * Stream backfill delegates.
 *
 * The retention window used to default to ninety days, so on an existing
 * install most of the library downloaded only the three series the track needs
 * and its cadence, heart rate, power and temperature were never asked for.
 * Widening the default fixed the next sync and nothing already stored. This
 * pass goes back for them, and unlike the elevation backfill nothing starts it
 * at launch: it is tens of megabytes on the athlete's own connection, so the
 * settings screen offers it and the athlete decides.
 */

import {
  stopStreamBackfill as ffiStopStreamBackfill,
  consentStreamBackfill as ffiConsentStreamBackfill,
  type StreamBackfillProgress,
  FfiStartOutcome,
  FfiStreamBackfillPhase,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';

/**
 * Live and terminal states the pass reports. `stopped` is the athlete's own
 * stop, `partial` is the connection going away, and both mean the same thing
 * for the queue: the rows the pass did not reach are unchanged.
 * `awaiting_consent` is the engine holding a queue past the large-download
 * threshold until the athlete answers. `deferred` is the automatic start
 * waiting for the elevation backfill or the detector cutover to finish first.
 * `waiting` is the request budget or intervals.icu holding the rest, and the
 * progress carries when it resumes.
 */

export type StreamBackfillPhase =
  | 'idle'
  | 'fetching'
  | 'complete'
  | 'partial'
  | 'stopped'
  | 'failed'
  | 'awaiting_consent'
  | 'deferred'
  | 'waiting';

export const STREAM_PHASE_NAMES: Record<FfiStreamBackfillPhase, StreamBackfillPhase> = {
  [FfiStreamBackfillPhase.Idle]: 'idle',
  [FfiStreamBackfillPhase.Fetching]: 'fetching',
  [FfiStreamBackfillPhase.Complete]: 'complete',
  [FfiStreamBackfillPhase.Partial]: 'partial',
  [FfiStreamBackfillPhase.Stopped]: 'stopped',
  [FfiStreamBackfillPhase.Failed]: 'failed',
  [FfiStreamBackfillPhase.AwaitingConsent]: 'awaiting_consent',
  [FfiStreamBackfillPhase.Deferred]: 'deferred',
  [FfiStreamBackfillPhase.Waiting]: 'waiting',
};

export type { StreamBackfillProgress };

/**
 * Record the athlete's yes to a large automatic download and start the pass.
 * Later automatic starts skip the ask.
 */
export function consentStreamBackfill(host: DelegateHost): FfiStartOutcome {
  if (!host.ready) return FfiStartOutcome.NotReady;
  try {
    return host.timed('consentStreamBackfill', () => ffiConsentStreamBackfill());
  } catch (e) {
    console.error('[Engine] consentStreamBackfill threw:', e);
    return FfiStartOutcome.Failed;
  }
}

/**
 * Ask the pass in flight to stop. It ends at its next batch boundary, so what
 * is already stored stays stored and nothing is half written. Stopping a pass
 * held for the athlete's answer is the no.
 */
export function stopStreamBackfill(host: DelegateHost): void {
  if (!host.ready) return;
  try {
    host.timed('stopStreamBackfill', () => ffiStopStreamBackfill());
  } catch (e) {
    console.error('[Engine] stopStreamBackfill threw:', e);
  }
}
