/**
 * Veloq's own folder in the athlete's iCloud Drive, on iPhone.
 *
 * The container is `iCloud.com.veloq.app`, reached through the Documents
 * scope so the backups show in the Files app under Veloq. A run writes one
 * `veloq-<timestamp>.zip` (or `.sealed`) per run under `/Veloq`, and only when
 * the backup holds the metadata record alone: it takes no ride pack and no
 * wellness object, so it has no `putObject`. It keeps the newest copies by the
 * retention rule. Archives and packs an earlier build left stay where they are
 * and are still listed and read, so a delete and reinstall finds them.
 *
 * The switch `__backup_icloud_enabled` is on unless the athlete turned it off.
 *
 * The module is loaded only on iOS, since Android has no native half for it.
 */

import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { errorMessage } from '@/shared/format/errorMessage';
import { createAwakeClock } from '@/shared/app/awakeClock';

import { safeGetTime } from '@/shared/format/format';
import {
  backupFileName,
  backupMimeType,
  backupNameTimestamp,
  isLegacyDatabaseName,
} from './backupName';
import { BackupTransferError, missingObjectFailure } from './errors';
import { prunable, type KeyIdOf } from './retention';
import { readBackupScopes, type BackupScopes } from '../backupScopes';
import {
  backupEntryFromSidecar,
  sidecarName,
  withSidecar,
  type BackupCarrier,
  type BackupEntry,
  type BackupObject,
} from './types';
import { fileUri, plainPath } from '@/shared/native/plainPath';
import { settings } from 'veloqrs';
import { writeSettingNow } from '@/shared/storage/settingsStorage';
import { debug } from '@/shared/debug/debug';

const log = debug.create('IcloudBackend');

/** The switch for writing to iCloud, on unless the athlete turned it off. */
export const SETTING_ICLOUD_ENABLED = '__backup_icloud_enabled';

/** Whether a backup with these scopes holds the metadata record alone. */
function isMetadataOnly(scopes: BackupScopes): boolean {
  return !scopes.activity && !scopes.wellness;
}

/** Whether the athlete's iCloud Drive switch is on: it is, until turned off. */
export function isIcloudSwitchOn(): boolean {
  try {
    return settings.getSetting(SETTING_ICLOUD_ENABLED) !== '0';
  } catch {
    return true;
  }
}

/** Turn the writing of backups to iCloud Drive on or off. */
export function setIcloudSwitch(on: boolean): boolean {
  return writeSettingNow(SETTING_ICLOUD_ENABLED, on ? '1' : '0');
}

/** Set once the app data scope has been read for snapshots an older build left. */
const SETTING_ICLOUD_APP_DATA_CHECKED = '__backup_icloud_app_data_checked';

/** The container the config plugin entitles the app to. */
export const ICLOUD_CONTAINER = 'iCloud.com.veloq.app';

const REMOTE_DIR = '/Veloq';

/**
 * How long a listing waits for iCloud to answer. Straight after a launch, and
 * on a fresh install above all, the account can read as absent for a moment
 * before the container is ready.
 */
const CLOUD_WAIT_MS = 2000;
const CLOUD_POLL_MS = 250;

type CloudStorageModule = typeof import('react-native-cloud-storage');

let scopeConfigured = false;

/** The cloud storage module pinned to the Documents scope, or null off iOS. */
function cloudStorage(): {
  cs: CloudStorageModule['CloudStorage'];
  scope: CloudStorageModule['CloudStorageScope']['Documents'];
} | null {
  if (Platform.OS !== 'ios') return null;
  try {
    const mod = require('react-native-cloud-storage') as CloudStorageModule;
    const scope = mod.CloudStorageScope.Documents;
    if (!scopeConfigured) {
      // The provider defaults to app_data, which hides backups from the Files app.
      mod.CloudStorage.setProviderOptions({ scope });
      scopeConfigured = true;
    }
    return { cs: mod.CloudStorage, scope };
  } catch {
    return null;
  }
}

/** A scope of the cloud storage module by name, read from the module so it loads only on iOS. */
function scopeOf(name: 'AppData'): CloudStorageModule['CloudStorageScope']['AppData'] {
  const mod = require('react-native-cloud-storage') as CloudStorageModule;
  return mod.CloudStorageScope[name];
}

function remotePath(name: string): string {
  return `${REMOTE_DIR}/${name}`;
}

/** A failure reading the container. */
function cloudFailure(operation: string, cause: unknown): BackupTransferError {
  if (cause instanceof BackupTransferError) return cause;
  const detail = errorMessage(cause);
  return new BackupTransferError(operation, 'server', `${operation} failed: ${detail}`);
}

async function attempt<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw cloudFailure(operation, error);
  }
}

/** Whether this iPhone has an iCloud account Veloq can write to now. */
async function isIcloudReachable(): Promise<boolean> {
  const api = cloudStorage();
  if (!api) return false;
  try {
    return await api.cs.isCloudAvailable();
  } catch {
    return false;
  }
}

/** Whether iCloud answers within the wait a listing allows. */
async function waitForCloud(): Promise<boolean> {
  const awake = createAwakeClock(CLOUD_POLL_MS);
  const deadline = awake() + CLOUD_WAIT_MS;
  for (;;) {
    if (await isIcloudReachable()) return true;
    if (awake() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, CLOUD_POLL_MS));
  }
}

/** Whether a restore can offer iCloud on this device at all. */
export function isIcloudSupported(): boolean {
  return Platform.OS === 'ios';
}

/**
 * Copy a file out of the container. After a reinstall a file is listed before
 * it is on the phone, so it is fetched first.
 */
async function copyOut(operation: string, name: string, destPath: string): Promise<void> {
  const api = cloudStorage();
  if (!api) throw new Error('iCloud is not available on this device');
  const { cs, scope } = api;
  const from = remotePath(name);
  try {
    await attempt(operation, () => cs.triggerSync(from));
    // The copy refuses to overwrite, so clear what a failed restore left behind.
    await FileSystem.deleteAsync(fileUri(destPath), { idempotent: true });
    // The scope is passed so the call copies the file rather than only fetching it.
    await attempt(operation, () => cs.downloadFile(from, plainPath(destPath), scope));
  } catch (error) {
    if (await containerLacks(cs, name)) throw missingObjectFailure(operation, name);
    throw error;
  }
}

/**
 * Whether the container's listing does not hold the name. A listing that cannot be read answers
 * no, so the original failure stands.
 */
async function containerLacks(
  cs: CloudStorageModule['CloudStorage'],
  name: string
): Promise<boolean> {
  try {
    if (!(await cs.exists(REMOTE_DIR))) return true;
    return !(await cs.readdir(REMOTE_DIR)).includes(name);
  } catch {
    return false;
  }
}

/** The sidecar beside a record, or null when unreadable: a label is not worth a failed listing. */
async function readSidecar(
  cs: CloudStorageModule['CloudStorage'],
  name: string
): Promise<BackupEntry | null> {
  try {
    return backupEntryFromSidecar(JSON.parse(await cs.readFile(remotePath(sidecarName(name)))));
  } catch {
    return null;
  }
}

/**
 * Delete a record and its sidecar. The sidecar goes first: a record with none
 * still lists by its name, so a failure between the two leaves one the next
 * run removes.
 */
async function removeRecord(
  operation: string,
  api: NonNullable<ReturnType<typeof cloudStorage>>,
  name: string
): Promise<void> {
  const sidecar = remotePath(sidecarName(name));
  if (await api.cs.exists(sidecar).catch(() => false)) {
    await attempt(operation, () => api.cs.unlink(sidecar, api.scope));
  }
  await attempt(operation, () => api.cs.unlink(remotePath(name), api.scope));
}

export const icloudBackend: BackupCarrier = {
  id: 'icloud',
  name: 'iCloud Drive',
  // The write lands in the phone's copy of the container, and iCloud uploads
  // it when it can, so a run needs no radio for it.
  isRemote: false,

  takes: isMetadataOnly,

  /** The account is reachable, the switch is not off and the chosen scopes are the record alone. */
  async isAvailable(): Promise<boolean> {
    if (settings.getSetting(SETTING_ICLOUD_ENABLED) === '0') return false;
    if (!isMetadataOnly(readBackupScopes())) return false;
    return isIcloudReachable();
  },

  /** The switch is on and the account is reachable, whatever the chosen scopes. */
  async isSetUp(): Promise<boolean> {
    if (settings.getSetting(SETTING_ICLOUD_ENABLED) === '0') return false;
    return isIcloudReachable();
  },

  /**
   * The zips in `/Veloq`, newest first, whether or not each is on the phone
   * yet, so a restore after a reinstall finds them. Off iOS there is nothing
   * to list.
   */
  async listBackups(): Promise<BackupEntry[]> {
    const api = cloudStorage();
    if (!api) return [];
    const { cs } = api;
    const operation = 'List backups';
    if (!(await waitForCloud())) {
      throw new BackupTransferError(
        operation,
        'icloud_unavailable',
        `${operation} failed: iCloud is not available on this iPhone`
      );
    }
    if (!(await attempt(operation, () => cs.exists(REMOTE_DIR)))) return [];
    const names = await attempt(operation, () => cs.readdir(REMOTE_DIR));
    const entries: BackupEntry[] = [];
    const held = new Set(names);
    for (const name of names) {
      const timestamp = backupNameTimestamp(name);
      if (!timestamp) continue;
      let sizeBytes = 0;
      try {
        sizeBytes = (await cs.stat(remotePath(name))).size;
      } catch {
        // The size is only a label, so a file iCloud has not described yet still lists.
      }
      const listed: BackupEntry = {
        id: name,
        timestamp,
        sizeBytes,
        appVersion: '',
        sealed: name.endsWith('.sealed'),
      };
      const sidecar = held.has(sidecarName(name)) ? await readSidecar(cs, name) : null;
      entries.push(withSidecar(listed, sidecar));
    }
    entries.sort((a, b) => safeGetTime(new Date(b.timestamp)) - safeGetTime(new Date(a.timestamp)));
    return entries;
  },

  async upload(localPath: string, metadata: Omit<BackupEntry, 'id'>): Promise<string> {
    const api = cloudStorage();
    if (!api) throw new Error('iCloud is not available on this device');
    const { cs } = api;
    const operation = 'Upload backup';
    const name = backupFileName(metadata.timestamp, metadata.sealed);
    if (!(await attempt(operation, () => cs.exists(REMOTE_DIR)))) {
      await attempt(operation, () => cs.mkdir(REMOTE_DIR));
    }
    // A native copy keeps the zip out of the JS heap.
    await attempt(operation, () =>
      cs.uploadFile(remotePath(name), plainPath(localPath), {
        mimeType: backupMimeType(metadata.sealed),
      })
    );
    // The record is whole without it, so a sidecar the container refuses leaves only the label out.
    try {
      const entry: BackupEntry = { ...metadata, id: name };
      await cs.writeFile(remotePath(sidecarName(name)), JSON.stringify(entry, null, 2));
    } catch (error) {
      log.warn(`Writing the sidecar of ${name} failed:`, errorMessage(error));
    }
    return name;
  },

  /** Delete the zips the retention rule drops, once `writtenId` is listed. */
  async prune(writtenId: string, keyIdOf?: KeyIdOf): Promise<void> {
    const api = cloudStorage();
    if (!api) return;
    const doomed = await prunable(await icloudBackend.listBackups(), writtenId, keyIdOf);
    for (const name of doomed) await removeRecord('Delete old backups', api, name);
  },

  /** Delete one record file from the Documents scope. */
  async deleteBackup(backupId: string): Promise<void> {
    const api = cloudStorage();
    if (!api) return;
    await removeRecord('Delete backup', api, backupId);
  },

  /**
   * An older build kept whole-database snapshots and their sidecars in the
   * module's default app data scope, which `listBackups` does not read. Only
   * those in `own` whose sidecar names this athlete are deleted: a snapshot
   * this install did not write or restore stays. One with no readable sidecar
   * cannot be shown to be this library's and stays too. The scope is read
   * once: the switch is set when the listing has been read to its end.
   */
  async removeOlderBuildCopies(athleteId: string, own: readonly string[]): Promise<void> {
    if (own.length === 0) return;
    if (settings.getSetting(SETTING_ICLOUD_APP_DATA_CHECKED) === '1') return;
    const api = cloudStorage();
    if (!api) return;
    const { cs } = api;
    const appData = scopeOf('AppData');
    if (!(await waitForCloud())) return;
    const operation = 'Delete older backups';
    if (!(await attempt(operation, () => cs.exists(REMOTE_DIR, appData)))) {
      writeSettingNow(SETTING_ICLOUD_APP_DATA_CHECKED, '1');
      return;
    }
    const names = await attempt(operation, () => cs.readdir(REMOTE_DIR, appData));
    for (const name of names.filter((name) => isLegacyDatabaseName(name) && own.includes(name))) {
      const path = remotePath(name);
      try {
        const sidecar = backupEntryFromSidecar(
          JSON.parse(await cs.readFile(`${path}.meta.json`, { scope: appData }))
        );
        if (sidecar?.athleteId !== athleteId) continue;
        await cs.unlink(`${path}.meta.json`, appData);
        await cs.unlink(path, appData);
      } catch (error) {
        log.warn(`Deleting older backup ${name} failed:`, errorMessage(error));
      }
    }
    writeSettingNow(SETTING_ICLOUD_APP_DATA_CHECKED, '1');
  },

  async download(backupId: string, destPath: string): Promise<void> {
    await copyOut('Download backup', backupId, destPath);
  },

  async listObjects(prefix: string): Promise<BackupObject[]> {
    const api = cloudStorage();
    if (!api) return [];
    const { cs } = api;
    const operation = 'List backup objects';
    if (!(await waitForCloud())) {
      throw new BackupTransferError(
        operation,
        'icloud_unavailable',
        `${operation} failed: iCloud is not available on this iPhone`
      );
    }
    if (!(await attempt(operation, () => cs.exists(REMOTE_DIR)))) return [];
    const names = await attempt(operation, () => cs.readdir(REMOTE_DIR));
    const objects: BackupObject[] = [];
    for (const name of names.filter((n) => n.startsWith(prefix))) {
      const { size } = await attempt(operation, () => cs.stat(remotePath(name)));
      objects.push({ name, sizeBytes: size });
    }
    return objects;
  },

  async fetchObject(name: string, destPath: string): Promise<void> {
    await copyOut('Download backup object', name, destPath);
  },
};
