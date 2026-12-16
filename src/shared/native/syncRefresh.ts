/**
 * Ask the engine to pull the library's sources as part of a pull-to-refresh.
 *
 * Invalidating a query whose `queryFn` reads SQLite only re-runs the read, so
 * on its own the gesture redraws what the last sync wrote and never reaches a
 * source.
 *
 * The intervals.icu sync refuses while a run holds the exclusive slot. A refused
 * pull is held and asked again when the slot frees. One is held however many
 * times the athlete pulls: they asked for current data, not for a sync each. The
 * verdict says which refusal it was, so only the kind that lifts is held. A
 * missing credential is not waited on, and neither is a hold that names its end,
 * which the engine resumes itself.
 *
 * The refresh trigger forces the athlete profile, which a foreground sync leaves
 * to its age gate: an edit the athlete just made on intervals.icu is the data
 * they mean. A saved recording asks through here for the same reason.
 *
 * A hold belongs to the account that made the pull. Sign-out and a library
 * wipe both end that account, so `cancelSyncRefresh` drops it rather than
 * letting the next athlete's first sync drag it in.
 */
import {
  FfiPullTrigger,
  FfiSourceKind,
  FfiStartOutcome,
  isRetryableStart,
  startOutcome,
  type FfiStartResult,
} from 'veloqrs';

import { getEngine } from './engine';
import { pullSources } from './pullSources';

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

/**
 * Whether a refused start is one a settled sync lifts. A hold that names its
 * end is the governor's cooldown: the engine starts the run itself when it
 * lifts, and no run settles before then.
 */
function liftsOnSettle(start: FfiStartResult): boolean {
  if (!isRetryableStart(start)) return false;
  return !(startOutcome(start) === FfiStartOutcome.Held && start.retryAtMs != null);
}

/**
 * Pull every connected source for a refresh. Answers whether one of them
 * refused because the athlete has to sign in to it, the one refusal the athlete
 * can act on; the status pills show the rest.
 */
export function requestSyncRefresh({ askForRoutes = false } = {}): boolean {
  const pulled = pullSources(FfiPullTrigger.Refresh, { askForRoutes });
  if (!pulled) return false;

  const intervals = pulled.refused.find((refused) => refused.kind === FfiSourceKind.Intervals);
  if (intervals && liftsOnSettle(intervals.start)) {
    // `syncSettled` is the terminal transition, so each retry costs one sync
    // ending. A slot taken again in between waits for the next one rather than
    // spinning.
    waiting ??=
      getEngine()?.subscribe('syncSettled', () => {
        cancelSyncRefresh();
        requestSyncRefresh();
      }) ?? null;
  }
  return pulled.refused.some(
    (refused) => startOutcome(refused.start) === FfiStartOutcome.NotConfigured
  );
}
