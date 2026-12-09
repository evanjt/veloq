import type { QueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/shared/app/AuthStore';
import { setLoginEntrySection } from '@/shared/app/loginEntrySection';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';

/** The state a session end resets alongside its credentials. */
export interface SessionEndDeps {
  queryClient: QueryClient;
  resetSyncDateRange: () => void;
  resetUploadPermission: () => void;
}

/**
 * Ends the session. Plain (`clearAll` false) keeps the cached activities, GPS
 * and sections, so signing in again to the same account is instant; `clearAll`
 * takes those too. Only the credentials are cleared last: the root layout
 * reads the signed-out state and navigates to the login screen then.
 */
export async function endSession(deps: SessionEndDeps, clearAll: boolean): Promise<void> {
  // Cancel in-flight queries first to prevent re-fetches during teardown.
  await deps.queryClient.cancelQueries();
  if (clearAll) await clearAccountData(deps.queryClient);
  else await clearAuthOnly(deps.queryClient);
  // Recordings stay on device and keep their place in the queue. The hold at
  // the next sign-in keeps one athlete's rides out of another's account.
  deps.resetSyncDateRange();
  deps.resetUploadPermission();
  await useAuthStore.getState().clearCredentials();
}

/**
 * Signs out keeping the library, so the athlete can sign in with an API key
 * instead. The login screen is only reachable signed out, so the switch is a
 * plain sign-out with the API key form opened on arrival. A failed sign-out
 * leaves the session as it was and opens nothing.
 */
export async function switchToApiKeySignIn(deps: SessionEndDeps): Promise<void> {
  setLoginEntrySection('apiKey');
  try {
    await endSession(deps, false);
  } catch (error) {
    setLoginEntrySection(null);
    throw error;
  }
}
