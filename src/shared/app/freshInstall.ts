/**
 * Whether this launch is the first of a new install.
 *
 * The iOS keychain outlives deleting the app, so a reinstall finds the session
 * and connector secrets of the install before it. The sandbox does not: the
 * app's own storage and library file are gone. A launch with a keychain and no
 * sandbox is a fresh install, and the secrets are not the new install's.
 *
 * Every doubt reads as not fresh. A read that fails, as one can before the
 * first unlock after a boot, is not an empty sandbox, and treating it as one
 * would sign a real athlete out.
 */

import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { appGroupPath } from '@/shared/native/appGroup';
import { ROUTE_DB_FILES } from '@/shared/storage/routeDbLocation';
import {
  GARMIN_KEY_STORAGE_KEY,
  GOOGLE_DRIVE_ACCOUNT_KEY,
  PENDING_API_KEY,
  PENDING_FLOW_KEY,
  WEBDAV_PASSWORD_KEY,
  WEBDAV_URL_KEY,
  WEBDAV_USERNAME_KEY,
  deleteCredential,
  secureStoreIo,
} from './credentialKeychain';

/** Written on every launch, so the next launch knows the sandbox has run before. */
export const INSTALL_MARKER_KEY = 'install_marker';

/**
 * Every keychain item a session or a connector holds, except the backup key:
 * restoring a backup after a reinstall depends on it, so it stays.
 */
export const SESSION_AND_CONNECTOR_KEYS: readonly string[] = [
  'intervals_api_key',
  'intervals_athlete_id',
  'intervals_access_token',
  'intervals_api_key_athlete_id',
  GARMIN_KEY_STORAGE_KEY,
  WEBDAV_URL_KEY,
  WEBDAV_USERNAME_KEY,
  WEBDAV_PASSWORD_KEY,
  GOOGLE_DRIVE_ACCOUNT_KEY,
  PENDING_API_KEY,
  PENDING_FLOW_KEY,
];

async function libraryFileExists(directory: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(
    `${directory.startsWith('file://') ? '' : 'file://'}${directory}${ROUTE_DB_FILES[0]}`
  );
  return info.exists;
}

/** True only when the sandbox shows no earlier run: no stored key at all, no library file. */
export async function isFreshInstall(): Promise<boolean> {
  try {
    if ((await AsyncStorage.getAllKeys()).length > 0) return false;
    const directories = [FileSystem.documentDirectory, appGroupPath()];
    for (const directory of directories) {
      if (!directory) continue;
      if (await libraryFileExists(directory)) return false;
    }
    // No Documents directory is a sandbox that cannot be read, not an empty one.
    return Boolean(FileSystem.documentDirectory);
  } catch {
    return false;
  }
}

export async function removeSessionAndConnectorSecrets(): Promise<void> {
  await Promise.all(
    SESSION_AND_CONNECTOR_KEYS.map((key) =>
      deleteCredential(secureStoreIo, key).catch(() => undefined)
    )
  );
}

export async function writeInstallMarker(): Promise<void> {
  try {
    await AsyncStorage.setItem(INSTALL_MARKER_KEY, '1');
  } catch {
    // The next launch writes it again.
  }
}

/** Run before the credentials are read: a fresh install loses the last install's secrets. */
export async function settleInstall(): Promise<void> {
  if (await isFreshInstall()) await removeSessionAndConnectorSecrets();
  await writeInstallMarker();
}
