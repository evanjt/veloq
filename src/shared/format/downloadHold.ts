import { FfiHoldCause } from 'veloqrs';

/** The copy for a download hold, naming whoever asked for the wait. The install's own share is what remains. */
export function holdKey(
  cause: FfiHoldCause
): 'backgroundJobs.heldByUpstream' | 'backgroundJobs.heldForPool' | 'backgroundJobs.heldByBudget' {
  switch (cause) {
    case FfiHoldCause.Upstream:
      return 'backgroundJobs.heldByUpstream';
    case FfiHoldCause.Pool:
      return 'backgroundJobs.heldForPool';
    default:
      return 'backgroundJobs.heldByBudget';
  }
}
