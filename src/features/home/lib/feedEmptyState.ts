import { FfiSourceKind, FfiSyncErrorReason, SyncState, type FfiSourceFailure } from 'veloqrs';

import type { EngineReadState } from '@/shared/native/useEngineSubscription';

/** What the feed draws in place of cards, or `none` when it has cards. */
export type FeedEmptyState =
  | 'none'
  | 'error'
  | 'engineUnavailable'
  | 'standby'
  | 'skeletons'
  | 'paused'
  | 'authExpired'
  | 'failed'
  | 'empty';

interface FeedEmptyInput {
  /** Activities the feed is holding, after any filter. */
  storedCount: number;
  /** The engine's own sync state, or undefined before the first read. */
  syncState: SyncState | undefined;
  /** Whether any connected source is running, from the library's sum. */
  running: boolean;
  /** The connected sources whose last run failed, from the library's sum. */
  failed: readonly FfiSourceFailure[];
  /** When the earliest paused source resumes, or null when none is paused. */
  retryAtMs: number | null;
  isError: boolean;
  /** Whether the activities query has yet to answer. */
  isLoading: boolean;
  /** Whether a search, a sport chip or a date range is narrowing the feed. */
  hasFilter: boolean;
  /** Whether the engine the rows came from is open, still opening, or gave up. */
  engine: EngineReadState;
}

/**
 * What an empty feed says.
 *
 * A first launch used to land on "No activities" over a summary card of zeros,
 * because the query resolves empty long before the first sync has stored
 * anything and `isLoading` is false by then. So the empty library plus a
 * running source is its own case, and it is the one a first launch is in.
 *
 * A first sync that stopped short is not an empty account either: the
 * activities are on intervals.icu and the sync did not bring them. A pause, a
 * refused login and a failure each say so, read from the library's sum of its
 * sources, which names the source that failed, and only a sync that settled clean over nothing
 * leaves the library empty.
 *
 * The filter is what separates "nothing has arrived yet" from "nothing matches
 * what you asked for": a narrowed feed with no results is the athlete's own
 * doing and a sync has nothing to say about it.
 *
 * Neither holds while the engine is not open, because its rows are then its
 * empty default and not the library. One still opening keeps the skeletons,
 * and one that gave up says so, filtered or not, since a search reads the
 * same engine.
 */
export function feedEmptyState({
  storedCount,
  syncState,
  running,
  failed,
  retryAtMs,
  isError,
  isLoading,
  hasFilter,
  engine,
}: FeedEmptyInput): FeedEmptyState {
  if (isError) return 'error';
  if (storedCount > 0) return 'none';
  if (engine === 'failed') return 'engineUnavailable';
  if (engine === 'closed') return 'skeletons';
  // The sync's own state is heard before the sum is read again when the engine
  // starts a run itself.
  if (!hasFilter && (running || syncState === SyncState.Syncing)) return 'standby';
  if (isLoading) return 'skeletons';
  if (hasFilter) return 'empty';
  const refusedLogin = failed.some(
    (f) => f.kind === FfiSourceKind.Intervals && f.reason === FfiSyncErrorReason.Unauthorized
  );
  if (syncState === SyncState.AuthExpired || refusedLogin) return 'authExpired';
  if (
    syncState === SyncState.Paused ||
    retryAtMs !== null ||
    failed.some((f) => f.reason === FfiSyncErrorReason.RateLimited)
  ) {
    return 'paused';
  }
  if (failed.length > 0) return 'failed';
  return 'empty';
}
