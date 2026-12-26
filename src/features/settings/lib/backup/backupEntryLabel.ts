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
const SETTING_INSTALL_ID = '__install_id';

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

/** The name and install id the records and entries this phone writes carry. */
export function thisWriter(): { deviceName: string | null; installId: string | null } {
  return { deviceName: thisDeviceName(), installId: thisInstallId() };
}

/** Which phone wrote a backup: this one, another by name, or none named. */
export type BackupWriterAnswer = { thisPhone: true } | { thisPhone: false; name: string } | null;

/**
 * Which phone wrote a backup, for the list and the restore question alike. Two
 * phones of one model give one name, so only a matching install id says this
 * phone. A name matching this phone's under another id gains the id's start to
 * tell the two apart, and a name with no id is given as it is.
 */
export function backupWriter(
  deviceName: string | null | undefined,
  installId: string | null | undefined,
  thisDevice: string | null,
  thisInstall: string | null
): BackupWriterAnswer {
  if (installId && thisInstall && installId === thisInstall) return { thisPhone: true };
  if (!deviceName) return null;
  if (installId && deviceName === thisDevice) {
    return { thisPhone: false, name: `${deviceName} · #${installId.slice(0, 4)}` };
  }
  return { thisPhone: false, name: deviceName };
}

function entryDeviceText(
  entry: BackupEntry,
  t: TFunction,
  thisDevice: string | null,
  thisInstall: string | null
): string | null {
  const writer = backupWriter(entry.deviceName, entry.installId, thisDevice, thisInstall);
  if (!writer) return null;
  return writer.thisPhone ? t('backup.entryThisPhone') : writer.name;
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
