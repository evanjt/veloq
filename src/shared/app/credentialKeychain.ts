import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { readCredentialKeys } from './credentialRead';

/**
 * The keychain access group the app and its extensions share.
 *
 * It is the App Group id. iOS lists an app's App Groups among its keychain
 * access groups, so declaring the group in `with-app-groups.js` and in each
 * extension's entitlements is enough. A `keychain-access-groups` entry has to
 * carry the team prefix to fit a provisioning profile, so none is declared.
 */
export const KEYCHAIN_ACCESS_GROUP = 'group.com.veloq.app';

/** The keychain item holding the Garmin Personal key the athlete pasted. */
export const GARMIN_KEY_STORAGE_KEY = 'garmin_personal_key';

/** The keychain items of the WebDAV backup connector. */
export const WEBDAV_URL_KEY = 'veloq-webdav-url';
export const WEBDAV_USERNAME_KEY = 'veloq-webdav-username';
export const WEBDAV_PASSWORD_KEY = 'veloq-webdav-password';
/** The keychain item holding the Google Drive account the backup connector uses. */
export const GOOGLE_DRIVE_ACCOUNT_KEY = 'veloq-google-drive-account';
/** The keychain item holding an API key typed at a sign-in still in flight. */
export const PENDING_API_KEY = 'intervals_pending_api_key';
/** The keychain item holding an OAuth flow still in flight. */
export const PENDING_FLOW_KEY = 'oauth_pending_flow';

/**
 * How a credential that the app's extensions read is written.
 *
 * `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` is a real weakening against
 * `WHEN_UNLOCKED_THIS_DEVICE_ONLY`: the token stays readable from the first
 * unlock after boot until power off, rather than only while the screen is
 * unlocked. It is the trade for letting a notification extension read it,
 * since a push mostly arrives at a locked phone and `WHEN_UNLOCKED` fails an
 * extension read outright.
 */
export const SHARED_KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  accessGroup: KEYCHAIN_ACCESS_GROUP,
};

/**
 * How a secret that only the app reads is written. No access group, so iOS files
 * it in the app's own group, which no extension is given. Same accessibility as
 * the shared options, since the app reads it on the same schedule.
 */
export const APP_KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** How every release up to and including 0.4.0 wrote them. */
export const LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

/** The keychain, as the migration needs it, so it can be tested without one. */
export interface CredentialKeychainIo {
  read: (key: string, options: SecureStore.SecureStoreOptions) => Promise<string | null>;
  write: (key: string, value: string, options: SecureStore.SecureStoreOptions) => Promise<void>;
  remove: (key: string, options: SecureStore.SecureStoreOptions) => Promise<void>;
}

export interface MigratingCredentialRead {
  /** One entry per key asked for, in order. A key that would not read is null. */
  values: (string | null)[];
  /** Keys that would not read, or would not move. A key that is absent is not here. */
  failedKeys: string[];
  /** Keys this launch moved out of the old attributes. */
  migratedKeys: string[];
}

/**
 * Read under the new attributes, and for anything not there yet, read under
 * the old ones and write it across. The old copy is left in place.
 *
 * The upgrade path is the whole point: an install signed in before the access
 * group existed holds its items in the app's own group, and reading only the
 * shared group would sign every one of those athletes out. A key that throws
 * is not an absent key, so nothing is deleted on that path and the caller is
 * told which ones the keychain would not answer for.
 *
 * Removing the old copy here would be wrong twice over. A delete with no
 * access group matches every group the app holds, so it would also delete the
 * copy just written and sign the athlete out on the next launch. And deleting
 * before the write would lose the only copy if the write failed. Every later
 * launch finds the shared copy first and never consults the old one, and
 * `deleteCredential` clears both at sign-out.
 */
export async function readCredentialsWithMigration(
  io: CredentialKeychainIo,
  keys: readonly string[]
): Promise<MigratingCredentialRead> {
  const { values, failedKeys } = await readCredentialKeys(
    (key) => io.read(key, SHARED_KEYCHAIN_OPTIONS),
    keys
  );
  const migratedKeys: string[] = [];

  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (values[i] !== null || failedKeys.includes(key)) continue;

    let legacy: string | null;
    try {
      legacy = await io.read(key, LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS);
    } catch {
      failedKeys.push(key);
      continue;
    }
    if (legacy === null) continue;

    // The legacy value is what the athlete signed in with, so it is used for
    // this session whether or not the move lands. The move is retried on the
    // next launch, which reads the legacy item again.
    values[i] = legacy;
    try {
      await io.write(key, legacy, SHARED_KEYCHAIN_OPTIONS);
    } catch {
      failedKeys.push(key);
      continue;
    }
    migratedKeys.push(key);
  }

  return { values, failedKeys, migratedKeys };
}

/**
 * Delete a credential from both the shared group and the old attributes.
 *
 * A sign-out that cleared only the new copy would leave the old one for the
 * next launch to read and migrate, which signs the athlete straight back in.
 */
export async function deleteCredential(io: CredentialKeychainIo, key: string): Promise<void> {
  await Promise.all([
    io.remove(key, SHARED_KEYCHAIN_OPTIONS),
    io.remove(key, LEGACY_CREDENTIAL_KEYCHAIN_OPTIONS),
  ]);
}

/** One keychain item that only the app reads, as the owner of its reads and writes. */
export interface AppKeychainVault {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  remove(): Promise<void>;
}

/**
 * The owner of an item only the app reads, kept in the app's own group.
 *
 * A build that wrote the item under the shared options left it where the
 * extensions can search, so a read asks the shared group by name first. A value
 * found there moves: it is written into the app's group, the shared copy is
 * deleted, and the app copy is checked and rewritten from memory when the delete
 * left none. The value is written before anything is deleted, so a failure at any
 * step leaves a copy, and an error propagates so the next launch moves it again.
 *
 * Android has no access groups, so there is one entry: read, write and remove
 * are one call each and nothing is moved or deleted after a write.
 *
 * A read with no access group matches every group the app holds, and the order
 * it answers in is not promised, so no read here relies on it while a shared copy
 * may still exist. A write removes the shared copy after it lands, so a newer
 * value is never shadowed by an older one left beside it. `remove` takes no group,
 * which clears both copies at sign-out.
 */
export function appKeychainVault(io: CredentialKeychainIo, key: string): AppKeychainVault {
  return {
    async read() {
      if (Platform.OS !== 'ios') return io.read(key, APP_KEYCHAIN_OPTIONS);

      const shared = await io.read(key, SHARED_KEYCHAIN_OPTIONS);
      if (shared === null) return io.read(key, APP_KEYCHAIN_OPTIONS);

      await io.write(key, shared, APP_KEYCHAIN_OPTIONS);
      await io.remove(key, SHARED_KEYCHAIN_OPTIONS);
      if ((await io.read(key, APP_KEYCHAIN_OPTIONS)) === null) {
        await io.write(key, shared, APP_KEYCHAIN_OPTIONS);
      }
      return shared;
    },
    async write(value) {
      await io.write(key, value, APP_KEYCHAIN_OPTIONS);
      // Only iOS has access groups. Elsewhere a delete by key removes the one entry,
      // which is the value just written.
      if (Platform.OS !== 'ios') return;
      await io.remove(key, SHARED_KEYCHAIN_OPTIONS);
    },
    remove: () => io.remove(key, APP_KEYCHAIN_OPTIONS),
  };
}

/** The keychain itself, for everything but a test. */
export const secureStoreIo: CredentialKeychainIo = {
  read: (key, options) => SecureStore.getItemAsync(key, options),
  write: (key, value, options) => SecureStore.setItemAsync(key, value, options),
  remove: (key, options) => SecureStore.deleteItemAsync(key, options),
};
