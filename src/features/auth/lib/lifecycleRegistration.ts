import { lifecycle } from '@/shared/app/lifecycleSteps';

import { clearPendingApiKey } from './pendingSignIn';

/** The auth feature's part of sign-out and the library wipe. */
export function registerAuthLifecycle(): void {
  const { session, wipe } = lifecycle;
  // A key held for a sign-in still in flight goes with the session it was for.
  session.clearPendingSignIn.register('auth-pending-key', () => clearPendingApiKey());
  wipe.parallel.register('auth-pending-key', () => clearPendingApiKey());
}
