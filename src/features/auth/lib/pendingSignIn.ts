import {
  PENDING_API_KEY,
  appKeychainVault,
  secureStoreIo,
} from '@/shared/app/credentialKeychain';

/** Read and written by the app alone, so it is kept in the app's own keychain group. */
const pendingKey = appKeychainVault(secureStoreIo, PENDING_API_KEY);

/**
 * A key typed while the radio was down, waiting for the real check.
 *
 * It is not the credential the app syncs with: it sits under a key of its own
 * so nothing that reads a session can mistake it for one, and it is held in
 * the keychain rather than in plain storage because it is an API key whichever
 * side of the check it is on.
 */

/** What a sign-in attempt should do with what the athlete typed. */
export type SignInPlan = 'validate' | 'queue' | 'empty';

/**
 * Nothing is accepted on trust: a queued key is held, not signed in, and the
 * validation and the athlete-identity check run in full when the radio is
 * back. So the only thing the network state decides is when to ask, not
 * whether to.
 */
export function signInPlan(isOnline: boolean, apiKey: string): SignInPlan {
  if (!apiKey.trim()) return 'empty';
  return isOnline ? 'validate' : 'queue';
}

export async function savePendingApiKey(apiKey: string): Promise<void> {
  await pendingKey.write(apiKey.trim());
}

export async function readPendingApiKey(): Promise<string | null> {
  try {
    return await pendingKey.read();
  } catch {
    return null;
  }
}

export async function clearPendingApiKey(): Promise<void> {
  try {
    await pendingKey.remove();
  } catch {
    // Best effort: a key that will not delete is re-checked on the next edge
    // and dropped then.
  }
}
