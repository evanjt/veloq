import { useEffect } from 'react';

import { createAwakeClock } from './awakeClock';
import { useSyncDateRange } from './SyncDateRangeStore';
import { PICKUP_DEADLINE_MS } from './extendedFetch';

/** How often the awake budget is read; far shorter than the deadline. */
const SAMPLE_MS = 1_000;

export function usePickupDeadline(): void {
  const expirePickup = useSyncDateRange((state) => state.expirePickup);
  const phase = useSyncDateRange((state) => state.extendedFetch.phase);
  const since = useSyncDateRange((state) => state.extendedFetch.since);

  useEffect(() => {
    if (phase !== 'awaitingPickup') return undefined;
    // Awake time, so an iOS suspension does not expire a pickup that was never given its wait.
    const awake = createAwakeClock(SAMPLE_MS);
    const deadline = awake() + PICKUP_DEADLINE_MS;
    const timer = setInterval(() => {
      if (awake() >= deadline) expirePickup();
    }, SAMPLE_MS);
    return () => clearInterval(timer);
  }, [expirePickup, phase, since]);
}
