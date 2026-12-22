/**
 * A backup picked or downloaded while nobody is signed in, kept until someone is.
 *
 * A record is checked against the signed-in athlete, so the engine places none
 * before a sign-in. An older file is read and converted when it is picked, and
 * a record zip must open as a zip archive, which refuses an unreadable one
 * before anything is kept. The result waits in
 * the documents directory, where no cache purge reaches it. The first
 * signed-in launch restores it through the record path and says what came
 * back. One is held at a time: a later pick replaces it.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import { debug } from '@/shared/debug/debug';
import { plainPath } from '@/shared/native/plainPath';
import { markPlatformRecordAnswered } from './autobackup/autoBackup';
import {
  convertLegacyBackupToRecord,
  convertLegacyDatabaseFile,
  importWaitsForSignIn,
  restoreBackup,
  restoreRecordBackup,
} from './backup/backup';
import { engineErrorTag } from '@/shared/native/engineError';
import { inform } from '@/shared/ui/dialog';
import { documentFolder, ensureExcludedFolder } from '@/shared/storage/athleteDataFolders';
import { showRestoreNotice, type RestoreReport } from './backup/restoreNotice';
import { RESTORE_REFUSAL_KEYS, RestoreRefusedError, restoreRefusal } from './backup/restoreRefusal';
import {
  HEAD_BYTES,
  backupExtension,
  hasMagic,
  type BackupExtension,
} from './backup/backupFileKind';

const log = debug.create('HeldImport');

/** How long a launch's screen transition is given before the key sheet is opened a second time. */
const KEY_SHEET_RETRY_MS = 750;

/** The held `.veloq` file, kept as picked, since its conversion is cheap and repeatable. */
const HELD_LEGACY_JSON = 'veloq-held-import.veloq';
/** The record zip held as it came, or the one a held `.veloqdb` file converted to. */
const HELD_RECORD_ZIP = 'veloq-held-import.zip';
/** A sealed record held as it came, its bytes unread until the engine opens it. */
const HELD_SEALED_RECORD = 'veloq-held-import.sealed';
/** Which destination a held backup was downloaded from, so what sits beside it can be offered. */
const HELD_ORIGIN = 'veloq-held-import.from.json';

/** The destination entry a backup was downloaded from. A picked file has none. */
interface HeldOrigin {
  carrierId: string;
  entryId: string;
}

function heldUri(name: string): string | null {
  return documentFolder('held-import/')?.concat(name) ?? null;
}

async function exists(uri: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(uri);
  return info.exists;
}

/**
 * Delete the held import, if any. Demo entry and the library wipe call it too,
 * since a held backup restores into whoever signs in next.
 */
export async function discardHeldImport(): Promise<void> {
  for (const name of [HELD_LEGACY_JSON, HELD_RECORD_ZIP, HELD_SEALED_RECORD, HELD_ORIGIN]) {
    const uri = heldUri(name);
    if (uri) await FileSystem.deleteAsync(uri, { idempotent: true });
    // Where an earlier build held it, loose in Documents and in the device backup.
    const docs = FileSystem.documentDirectory;
    if (docs) await FileSystem.deleteAsync(`${docs}${name}`, { idempotent: true });
  }
}

/** Whether a file of this name is held for sign-in rather than refused while signed out. */
export function isHeldWhileSignedOut(fileName: string): boolean {
  return backupExtension(fileName) !== null;
}

/**
 * Refuse a record that does not open as its own kind, since only the engine
 * can read further. A zip must start as a zip archive and a sealed file with
 * its VQSEALED magic, so a file renamed to the other's name is refused here.
 */
async function requireRecordMagic(fileUri: string, extension: BackupExtension): Promise<void> {
  const head = await FileSystem.readAsStringAsync(fileUri, {
    encoding: FileSystem.EncodingType.Base64,
    position: 0,
    length: HEAD_BYTES,
  });
  if (!hasMagic(head, extension)) throw new Error('Invalid backup file format');
}

/**
 * Hold a picked or downloaded backup for the first signed-in launch. The
 * source is copied, never moved, so the caller still deletes its own file.
 * Resolves false, keeping nothing, while the engine is open or for any other
 * file, which the caller imports as usual. Rejects, keeping nothing, for a
 * file that cannot be read or converted.
 */
export async function holdImportWhileSignedOut(
  fileUri: string,
  fileName: string,
  origin?: HeldOrigin
): Promise<boolean> {
  if (!importWaitsForSignIn() || !isHeldWhileSignedOut(fileName)) return false;
  const extension = backupExtension(fileName);
  const legacyJson = extension === '.veloq';
  const jsonUri = heldUri(HELD_LEGACY_JSON);
  const zipUri = heldUri(HELD_RECORD_ZIP);
  const sealedUri = heldUri(HELD_SEALED_RECORD);
  if (!jsonUri || !zipUri || !sealedUri) {
    throw new Error('No documents directory to keep the backup in');
  }
  await ensureExcludedFolder('held-import/');

  if (legacyJson) {
    const json = await FileSystem.readAsStringAsync(fileUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    convertLegacyBackupToRecord(json);
    await discardHeldImport();
    await FileSystem.writeAsStringAsync(jsonUri, json, { encoding: FileSystem.EncodingType.UTF8 });
    return true;
  }

  // A sealed record is kept as it came, under its own name; a database is converted to a zip.
  const sealed = extension === '.sealed';
  const recordUri = await restoreCopyUri(`hold-record-${Date.now()}${sealed ? '.sealed' : '.zip'}`);
  try {
    if (extension === '.zip' || sealed) {
      await requireRecordMagic(fileUri, extension);
      await FileSystem.copyAsync({ from: fileUri, to: recordUri });
    } else {
      await convertLegacyDatabaseFile(fileUri, recordUri);
    }
    await discardHeldImport();
    await FileSystem.moveAsync({ from: recordUri, to: sealed ? sealedUri : zipUri });
    const originUri = heldUri(HELD_ORIGIN);
    // Packs open with a sealed record's key, so only a sealed one has anything beside it.
    if (sealed && origin && originUri) {
      await FileSystem.writeAsStringAsync(originUri, JSON.stringify(origin), {
        encoding: FileSystem.EncodingType.UTF8,
      });
    }
  } finally {
    await FileSystem.deleteAsync(recordUri, { idempotent: true }).catch(() => {});
  }
  return true;
}

/**
 * What a held import's restore gave up on, or null when nothing is held. Rejects with the
 * restore's refusal.
 */
async function restoreHeld(
  jsonUri: string,
  zipUri: string,
  sealedUri: string
): Promise<RestoreReport | null> {
  if (await exists(jsonUri)) {
    const json = await FileSystem.readAsStringAsync(jsonUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const result = await restoreBackup(json);
    if ('refusal' in result) throw new RestoreRefusedError(result.refusal);
    return result.drops;
  }
  if (await exists(zipUri)) return restoreRecordBackup(zipUri);
  if (await exists(sealedUri)) return restoreRecordBackup(sealedUri);
  return null;
}

/** Whether a restore's failure repeats for this file, so retrying it would only fail again. */
function refusesAgain(error: unknown): boolean {
  const refusal = restoreRefusal(error);
  return (
    refusal === 'differentAccount' ||
    refusal === 'missing' ||
    engineErrorTag(error) === 'ParseError'
  );
}

/** Offer what the held sealed record's destination keeps beside it, once it is restored. */
async function offerBesideHeld(sealedUri: string): Promise<void> {
  const originUri = heldUri(HELD_ORIGIN);
  if (!originUri || !(await exists(originUri)) || !(await exists(sealedUri))) return;
  const stored = await FileSystem.readAsStringAsync(originUri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  let origin: HeldOrigin;
  try {
    origin = JSON.parse(stored) as HeldOrigin;
  } catch {
    // empty-on-error: an origin that does not parse names no destination to ask.
    return;
  }
  // Required here: the destinations and the key opener reach native modules.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { backupCarriers } = require('./autobackup/backends/carriers');
  const { icloudBackend } = require('./autobackup/backends/icloudBackend');
  const { offerBesideRestoredRecord } = require('./backup/offerBesideRecord');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const carrier = [...backupCarriers, icloudBackend].find(
    (c: { id: string }) => c.id === origin.carrierId
  );
  if (!carrier) return;
  await offerBesideRestoredRecord({
    carrier,
    entryId: origin.entryId,
    recordPath: plainPath(sealedUri),
  });
}

async function applyHeld(t: TFunction): Promise<boolean> {
  if (importWaitsForSignIn()) return false;
  const jsonUri = heldUri(HELD_LEGACY_JSON);
  const zipUri = heldUri(HELD_RECORD_ZIP);
  const sealedUri = heldUri(HELD_SEALED_RECORD);
  if (!jsonUri || !zipUri || !sealedUri) return false;

  let drops: RestoreReport | null;
  try {
    try {
      drops = await restoreHeld(jsonUri, zipUri, sealedUri);
    } catch (error) {
      // The recovery key sheet opens over whatever the launch is still showing, and a
      // launch straight out of sign-in can be mid-transition, so the sheet closes unanswered.
      // The file is asked about once more after the transition, never given up on first.
      if (restoreRefusal(error) !== 'recoveryKeyNeeded') throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, KEY_SHEET_RETRY_MS));
      drops = await restoreHeld(jsonUri, zipUri, sealedUri);
    }
  } catch (error) {
    // A record the restore refused for what it holds is refused again on every
    // try, so it has had its one restore. A write failure, a closed engine or
    // an unknown failure says nothing about the file, so it is kept and the
    // offer stays open for the next launch.
    log.warn('Held import not restored:', error instanceof Error ? error.message : error);
    if (refusesAgain(error)) {
      await discardHeldImport().catch(() => {});
      markPlatformRecordAnswered();
    }
    inform({
      title: t('backup.notRestoredTitle'),
      message: t(RESTORE_REFUSAL_KEYS[restoreRefusal(error)]),
    });
    return true;
  }
  if (drops === null) return false;
  // A sealed record with no origin was picked, so it came alone. Read before the discard.
  const originUri = heldUri(HELD_ORIGIN);
  const alone = (await exists(sealedUri)) && !(originUri && (await exists(originUri)));
  await offerBesideHeld(sealedUri).catch((error) => log.warn('Held import not offered:', error));
  await discardHeldImport().catch((error) => log.warn('Held import not deleted:', error));
  // The athlete chose this backup, which answers the one restore a first
  // signed-in launch offers.
  markPlatformRecordAnswered();
  showRestoreNotice(drops, t, { alone });
  return true;
}

let applying: Promise<boolean> | null = null;

/**
 * Restore the held import once the engine is open, and say what came back.
 * Resolves true when one was held, whether it was placed or refused, and false
 * when none is or the engine is still closed, which keeps it for a later launch.
 */
export function applyHeldImport(t: TFunction): Promise<boolean> {
  applying ??= applyHeld(t).finally(() => {
    applying = null;
  });
  return applying;
}
