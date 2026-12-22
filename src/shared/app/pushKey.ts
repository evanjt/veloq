import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';

import { toHex } from '@/shared/format/hex';
import { KEYCHAIN_ACCESS_GROUP } from './credentialKeychain';

/**
 * The keychain item holding the key this install's activity pushes are
 * sealed under.
 *
 * Registration sends it to the push worker, which seals each activity push
 * for this device with it, so the delivery companies see that a message was
 * sent and not whose or which activity. The Android push service, the iPhone
 * notification extension and the app's own task all read it to open one. It
 * is not a credential: sign-out leaves it, as it leaves the release key.
 */
export const PUSH_KEY_STORAGE_KEY = 'veloq_push_key';

/**
 * Readable after the first unlock and in the shared group, because the
 * iPhone extension reads it from its own process while the phone is locked.
 * The release key's options carry no group and cannot be reused here.
 */
export const PUSH_KEY_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  accessGroup: KEYCHAIN_ACCESS_GROUP,
};

const PUSH_KEY_BYTES = 32;

/** The key this install holds, or null when it holds none or the keychain would not answer. */
export async function readPushKey(): Promise<string | null> {
  try {
    const held = await SecureStore.getItemAsync(PUSH_KEY_STORAGE_KEY, PUSH_KEY_OPTIONS);
    return held?.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The key to register with, and whether it was written just now: the one
 * held, else a new one written first. Null when it could not be written, and
 * the registration then goes without one.
 */
export async function ensurePushKey(): Promise<{ key: string; created: boolean } | null> {
  const held = await readPushKey();
  if (held) return { key: held, created: false };
  try {
    const created = toHex(getRandomBytes(PUSH_KEY_BYTES));
    await SecureStore.setItemAsync(PUSH_KEY_STORAGE_KEY, created, PUSH_KEY_OPTIONS);
    return { key: created, created: true };
  } catch {
    return null;
  }
}
