/**
 * The indicator the running sync earns now, for every surface that shows it:
 * the ring on the jobs mark and the sync notice read the same answer.
 */

import { useEffect, useState } from 'react';
import { SyncState } from 'veloqrs';

import { useSyncStatus } from '@/shared/native/useSyncStatus';
import {
  SYNC_NOTICE_THRESHOLD_MS,
  SYNC_PILL_GRACE_MS,
  syncIndicator,
  type SyncIndicator,
} from './syncPillVisible';

/** The running times at which a sync's indicator can change, in order. */
const BOUNDARIES = [SYNC_PILL_GRACE_MS, SYNC_NOTICE_THRESHOLD_MS] as const;

/**
 * How long a stretch of work has run, rounded down to the last boundary it
 * passed. One timer per boundary starts with `active`, so a stretch that ends
 * sooner wakes nothing, and the next stretch starts again from zero.
 */
function useRunningPast(active: boolean): number {
  const [passed, setPassed] = useState(0);

  useEffect(() => {
    if (!active) return undefined;
    const timers = BOUNDARIES.map((at) => setTimeout(() => setPassed(at), at));
    return () => {
      timers.forEach(clearTimeout);
      setPassed(0);
    };
  }, [active]);

  return active ? passed : 0;
}

export function useSyncIndicator(): SyncIndicator {
  const status = useSyncStatus();
  const runningMs = useRunningPast(status?.state === SyncState.Syncing);
  return syncIndicator(status, runningMs);
}
