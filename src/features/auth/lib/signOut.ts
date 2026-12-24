import type { QueryClient } from '@tanstack/react-query';

import {
  dropEngineCredential,
  pushCredentialsToEngine,
  useAuthStore,
} from '@/shared/app/AuthStore';
import { setLoginEntrySection } from '@/shared/app/loginEntrySection';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';

/** The state a session end resets alongside its credentials. */
export interface SessionEndDeps {
  queryClient: QueryClient;
  resetSyncDateRange: () => void;
  resetUploadPermission: () => void;
}

/**
 * Where a session end stopped. `wipe`: the library wipe failed and the athlete
 * is still signed in, though some of the library may already be gone.
 * `signOut`: a plain sign-out failed and the library is untouched.
 * `signOutAfterWipe`: the wipe finished and the sign-out after it failed, so
 * the library is gone.
 */
export type SessionEndStage = 'wipe' | 'signOut' | 'signOutAfterWipe';

export class SessionEndError extends Error {
  readonly stage: SessionEndStage;
  readonly reason: unknown;

  constructor(stage: SessionEndStage, reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = 'SessionEndError';
    this.stage = stage;
    this.reason = reason;
  }
}

/**
 * Ends the session. Plain (`clearAll` false) keeps the cached activities, GPS
 * and sections, so signing in again to the same account is instant; `clearAll`
 * takes those too. Only the credentials are cleared last: the root layout
 * reads the signed-out state and navigates to the login screen then.
 *
 * A failure is raised as a `SessionEndError` naming the stage it stopped at.
 */
export async function endSession(deps: SessionEndDeps, clearAll: boolean): Promise<void> {
  const store = useAuthStore.getState();
  // A wipe takes the whole library, so it always ends the session.
  await tearDown(deps, clearAll, clearAll ? store.clearCredentials : store.signOut);
}

/**
 * Ends the session at the login screen whatever the library holds, for the
 * switch to an API key sign-in, which needs the login screen.
 */
async function endSessionAtLogin(deps: SessionEndDeps): Promise<void> {
  await tearDown(deps, false, () => useAuthStore.getState().clearCredentials());
}

async function tearDown(
  deps: SessionEndDeps,
  clearAll: boolean,
  finish: () => Promise<void>
): Promise<void> {
  // Cancel in-flight queries first to prevent re-fetches during teardown.
  await deps.queryClient.cancelQueries();
  if (clearAll) {
    // The engine refuses to start a sync without a credential, so a sync
    // cannot begin on the library while it is being wiped.
    dropEngineCredential();
    try {
      await clearAccountData(deps.queryClient);
    } catch (error) {
      pushCredentialsToEngine();
      throw new SessionEndError('wipe', error);
    }
  } else {
    await clearAuthOnly(deps.queryClient);
  }
  // Recordings stay on device and keep their place in the queue. The hold at
  // the next sign-in keeps one athlete's rides out of another's account.
  deps.resetUploadPermission();
  try {
    await finish();
  } catch (error) {
    throw new SessionEndError(clearAll ? 'signOutAfterWipe' : 'signOut', error);
  }
  // The range resets once the athlete is gone: while still signed in, a
  // changed range starts a window sync.
  deps.resetSyncDateRange();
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
    await endSessionAtLogin(deps);
  } catch (error) {
    setLoginEntrySection(null);
    throw error;
  }
}
