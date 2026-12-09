/**
 * Ask the engine for a fresh sync as part of a pull-to-refresh.
 *
 * Invalidating a query whose `queryFn` reads SQLite only re-runs the read, so
 * on its own the gesture redraws what the last sync wrote and never reaches
 * intervals.icu.
 *
 * `syncNow()` refuses while a sync holds the exclusive slot, and every caller
 * discards the answer, so the pull used to resolve over unchanged data with
 * nothing queued behind it. A refused pull is now held and run when the slot
 * frees. One is held however many times the athlete pulls: they asked for
 * current data, not for a sync each. The verdict says which refusal it was, so
 * only the kind that lifts is held. A missing credential is not waited on, and
 * neither is a hold that names its end, which the engine resumes itself.
 *
 * The pull forces the athlete profile, which a foreground sync leaves to its
 * age gate: the athlete asked for current data, and an edit they just made on
 * intervals.icu is the data they mean. A saved recording asks through here for
 * the same reason.
 *
 * A hold belongs to the account that made the pull. Sign-out and a library
 * wipe both end that account, so `cancelSyncRefresh` drops it rather than
 * letting the next athlete's first sync drag it in.
 */
import { hasStarted, isRetryableStart, FfiStartOutcome, startOutcome, sync } from 'veloqrs';

import { readAppleHealthIfEnabled } from '@/features/health/lib/appleHealthSource';

import { getEngine } from './engine';

let waiting: (() => void) | null = null;

/**
 * Drop a refresh held for a settle that no longer belongs to the athlete who
 * asked for it. Called on the same edges `useEngineSync` re-arms its own
 * launch latch on: sign-out, and the `syncReset` a wipe announces.
 */
export function cancelSyncRefresh(): void {
  waiting?.();
  waiting = null;
}

export function requestSyncRefresh(): FfiStartOutcome {
  const engine = getEngine();
  if (!engine) return FfiStartOutcome.NotReady;

  void readAppleHealthIfEnabled();
  const result = sync.syncNow(true);
  const outcome = startOutcome(result);
  if (hasStarted(result) || !isRetryableStart(result)) return outcome;
  // A hold that names its end is the governor's cooldown: the engine starts
  // the run itself when it lifts, and the status carries the time. Nothing is
  // waited on, since no run settles before then.
  if (outcome === FfiStartOutcome.Held && typeof result === 'object' && result.retryAtMs != null) {
    return outcome;
  }

  // `syncSettled` is the terminal transition, so each retry costs one sync
  // ending. A slot taken again in between waits for the next one rather than
  // spinning.
  waiting ??= engine.subscribe('syncSettled', () => {
    cancelSyncRefresh();
    requestSyncRefresh();
  });
  return outcome;
}
