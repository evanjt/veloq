import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';

/**
 * The keychain item holding this install's push release key.
 *
 * Every verified registration sends the key, and the worker stores only its
 * hash on the row. An unregister that carries the key proves that row without
 * an intervals.icu credential, so a sign-out that could not reach the server
 * leaves a request the next launch can still send. The key is not a
 * credential: sign-out does not delete it, and it can remove this device's
 * own row and nothing else.
 */
export const PUSH_RELEASE_KEY_STORAGE_KEY = 'veloq_push_release_key';

/** Only the app reads it, so it takes no access group. */
const RELEASE_KEY_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const RELEASE_KEY_BYTES = 32;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The key this install holds, or null when it holds none or the keychain would not answer. */
export async function readPushReleaseKey(): Promise<string | null> {
  try {
    const held = await SecureStore.getItemAsync(PUSH_RELEASE_KEY_STORAGE_KEY, RELEASE_KEY_OPTIONS);
    return held?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The key to register with: the one held, else a new one written first. Null
 * when it could not be written, and the registration then goes without one.
 */
export async function ensurePushReleaseKey(): Promise<string | null> {
  const held = await readPushReleaseKey();
  if (held) return held;
  try {
    const created = toHex(getRandomBytes(RELEASE_KEY_BYTES));
    await SecureStore.setItemAsync(PUSH_RELEASE_KEY_STORAGE_KEY, created, RELEASE_KEY_OPTIONS);
    return created;
  } catch {
    return null;
  }
}
