/**
 * What a backup entry says about itself before a restore replaces the library
 * with it: when it was made, to the minute, its size, the version that wrote
 * it, the device that wrote it, and its activity count when the entry records one. Two backups made on
 * one day read apart.
 */

import Constants from 'expo-constants';
import { getRandomBytes } from 'expo-crypto';
import type { TFunction } from 'i18next';
import { settings } from 'veloqrs';

import { formatDateTime, formatFileSize } from '@/shared/format/format';
import { toHex } from '@/shared/format/hex';
import { writeSettingNow } from '@/shared/storage/settingsStorage';

import type { BackupEntry } from '../autobackup/backends';
import { backupExtension } from './backupFileKind';

interface BackupEntryParts {
  /** The date and time the backup was made, or that it was not recorded. */
  when: string;
  /** Size, version and activity count, the parts the entry knows, joined. */
  details: string;
}

/**
 * The name this device gives itself in a backup it writes, read from the
 * platform. Null when the platform gives none.
 */
export function thisDeviceName(): string | null {
  return Constants.deviceName?.trim() || null;
}

/** The engine setting that holds this install's id. A `__` key stays out of every backup, so a restore never hands one phone another's id. */
export const SETTING_INSTALL_ID = '__install_id';

const INSTALL_ID_BYTES = 6;

/**
 * An id for this install, made on first use and kept on the device. Two phones
 * of one model give one name, so the name alone cannot say which wrote an entry.
 * Null when the engine cannot hold one.
 */
export function thisInstallId(): string | null {
  try {
    const held = settings.getSetting(SETTING_INSTALL_ID);
    if (held) return held;
    const made = toHex(getRandomBytes(INSTALL_ID_BYTES));
    return writeSettingNow(SETTING_INSTALL_ID, made) ? made : null;
  } catch {
    return null;
  }
}

/** How an entry names the phone that wrote it: this one, or its name, told apart by its id when another phone shares it. */
function entryDeviceText(
  entry: BackupEntry,
  t: TFunction,
  thisDevice: string | null,
  thisInstall: string | null
): string | null {
  const name = entry.deviceName;
  if (!name) return null;
  if (entry.installId && thisInstall) {
    if (entry.installId === thisInstall) return t('backup.entryThisPhone');
    return name === thisDevice ? `${name} · #${entry.installId.slice(0, 4)}` : name;
  }
  return name === thisDevice ? t('backup.entryThisPhone') : name;
}

export function backupEntryParts(
  entry: BackupEntry,
  t: TFunction,
  thisDevice: string | null = thisDeviceName(),
  thisInstall: string | null = thisInstallId()
): BackupEntryParts {
  const details: string[] = [];
  const device = entryDeviceText(entry, t, thisDevice, thisInstall);
  if (device) details.push(device);
  if (entry.sizeBytes > 0) details.push(formatFileSize(entry.sizeBytes));
  if (entry.appVersion) details.push(t('backup.entryAppVersion', { version: entry.appVersion }));
  if (entry.activityCount != null) {
    details.push(t('backup.entryActivities', { count: entry.activityCount }));
  }
  const when = entry.timestamp ? formatDateTime(entry.timestamp) : t('backup.entryDateNotRecorded');
  return { when, details: details.join(' · ') };
}

export function backupEntryLabel(
  entry: BackupEntry,
  t: TFunction,
  thisDevice: string | null = thisDeviceName(),
  thisInstall: string | null = thisInstallId()
): string {
  const { when, details } = backupEntryParts(entry, t, thisDevice, thisInstall);
  return details ? `${when} · ${details}` : when;
}

/**
 * Whether an entry is a whole-database snapshot an older build wrote that is not
 * shown to be this library's: no athlete id. The clean-up after a sign-in deletes
 * only snapshots that name the signed-in athlete, so this one stays, and the
 * athlete is offered its deletion.
 */
export function isUnattributedSnapshot(entry: BackupEntry): boolean {
  return backupExtension(entry.id) === '.veloqdb' && !entry.athleteId;
}
