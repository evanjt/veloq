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
import { stagedImportName } from '@/shared/native/collectionImport';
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
import { postPanelNotice } from './notifications/panelNotice';
import { documentFolder, ensureExcludedFolder } from '@/shared/storage/athleteDataFolders';
import { NOTICE_LONG_MS, showNotice } from '@/shared/ui/Notice';
import { showRestoreNotice, type RestoreReport } from './backup/restoreNotice';
import {
  NotRecordError,
  RESTORE_REFUSAL_KEYS,
  RestoreRefusedError,
  restoreRefusal,
} from './backup/restoreRefusal';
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
/**
 * The file name the held backup came with, which usually carries the day it was written and says
 * whether it was a database copy.
 */
const HELD_NAME = 'veloq-held-import.name';
/** Present once a launch has asked for the held backup's key, so later launches do not ask. */
const HELD_ASKED = 'veloq-held-import.asked';

/** The destination entry a backup was downloaded from. A picked file has none. */
interface HeldOrigin {
  carrierId: string;
  entryId: string;
  /** Whether no backup the destination listed was later, as read when it was downloaded. */
  newest?: boolean;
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
  for (const name of [
    HELD_LEGACY_JSON,
    HELD_RECORD_ZIP,
    HELD_SEALED_RECORD,
    HELD_ORIGIN,
    HELD_NAME,
    HELD_ASKED,
  ]) {
    const uri = heldUri(name);
    if (uri) await FileSystem.deleteAsync(uri, { idempotent: true });
    // Where an earlier build held it, loose in Documents and in the device backup.
    const docs = FileSystem.documentDirectory;
    if (docs) await FileSystem.deleteAsync(`${docs}${name}`, { idempotent: true });
  }
  notifyHeldImportChanged();
}

const heldImportListeners = new Set<() => void>();

/**
 * Hear every move of the held file: marked as waiting for its key, answered, or discarded. A card
 * that shows it reads the state again on each, so it never outlives a discard made elsewhere.
 */
export function onHeldImportChanged(listener: () => void): () => void {
  heldImportListeners.add(listener);
  return () => {
    heldImportListeners.delete(listener);
  };
}

function notifyHeldImportChanged(): void {
  heldImportListeners.forEach((listener) => listener());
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
  // A recordings zip has no record to restore, so it is refused here rather than held.
  if (extension === '.zip' && stagedImportName(fileUri, fileName)) throw new NotRecordError();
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
    const nameUri = heldUri(HELD_NAME);
    if (nameUri) {
      await FileSystem.writeAsStringAsync(nameUri, fileName, {
        encoding: FileSystem.EncodingType.UTF8,
      });
    }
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
  sealedUri: string,
  silent: boolean,
  newest: boolean | undefined
): Promise<RestoreReport | null> {
  if (await exists(jsonUri)) {
    const json = await FileSystem.readAsStringAsync(jsonUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const result = await restoreBackup(json);
    if ('refusal' in result) throw new RestoreRefusedError(result.refusal);
    return result.drops;
  }
  if (await exists(zipUri)) return restoreRecordBackup(zipUri, { silent, newest });
  if (await exists(sealedUri)) return restoreRecordBackup(sealedUri, { silent, newest });
  return null;
}

/** Whether a restore's failure repeats for this file, so retrying it would only fail again. */
function refusesAgain(error: unknown): boolean {
  const refusal = restoreRefusal(error);
  return (
    refusal === 'differentAccount' ||
    refusal === 'missing' ||
    error instanceof NotRecordError ||
    engineErrorTag(error) === 'ParseError'
  );
}

/** Whether the held backup is a database copy, which the name it was held under says. */
async function heldIsDatabaseCopy(): Promise<boolean> {
  const nameUri = heldUri(HELD_NAME);
  if (!nameUri || !(await exists(nameUri))) return false;
  const name = await FileSystem.readAsStringAsync(nameUri, {
    encoding: FileSystem.EncodingType.UTF8,
  });
  return backupExtension(name) === '.veloqdb';
}

/** Whether the held backup was the newest at its destination, undefined for a file with none. */
async function heldNewest(): Promise<boolean | undefined> {
  const originUri = heldUri(HELD_ORIGIN);
  if (!originUri || !(await exists(originUri))) return undefined;
  try {
    const stored = await FileSystem.readAsStringAsync(originUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const { newest } = JSON.parse(stored) as HeldOrigin;
    return typeof newest === 'boolean' ? newest : undefined;
  } catch {
    // empty-on-error: an origin that does not parse proves nothing about the destination.
    return undefined;
  }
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

/** Record that the key was asked for, so no later launch asks, and leave the file waiting. */
async function waitForKey(askedUri: string | null): Promise<boolean> {
  if (askedUri) {
    await FileSystem.writeAsStringAsync(askedUri, '1', { encoding: FileSystem.EncodingType.UTF8 });
  }
  return true;
}

/** Whether a held backup is waiting for its recovery key, to be entered or discarded. */
export async function heldImportAwaitsKey(): Promise<boolean> {
  const askedUri = heldUri(HELD_ASKED);
  const sealedUri = heldUri(HELD_SEALED_RECORD);
  return Boolean(askedUri && sealedUri && (await exists(askedUri)) && (await exists(sealedUri)));
}

/** What names a held backup that waits for its key: its written day and where it came from. */
export interface WaitingHeldImport {
  /** Local date, `YYYY-MM-DD`, read from the file name, or null when the name has none. */
  day: string | null;
  /** The destination it was downloaded from, or null for a file the athlete picked. */
  carrierId: string | null;
}

/** The held backup waiting for its recovery key, or null when none waits. */
export async function heldImportWaiting(): Promise<WaitingHeldImport | null> {
  if (!(await heldImportAwaitsKey())) return null;
  const read = async (name: string): Promise<string | null> => {
    const uri = heldUri(name);
    if (!uri || !(await exists(uri))) return null;
    return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
  };
  const fileName = await read(HELD_NAME).catch(() => null);
  const day = fileName?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  let carrierId: string | null = null;
  try {
    const stored = await read(HELD_ORIGIN);
    carrierId = stored ? ((JSON.parse(stored) as HeldOrigin).carrierId ?? null) : null;
  } catch {
    // empty-on-error: an origin that does not parse names no destination.
  }
  return { day, carrierId };
}

/**
 * Restore the waiting held backup now, asking for its recovery key. Only the athlete's tap
 * calls it. A cancelled sheet leaves the backup waiting.
 */
export async function enterKeyForHeldImport(t: TFunction): Promise<boolean> {
  const askedUri = heldUri(HELD_ASKED);
  if (askedUri) await FileSystem.deleteAsync(askedUri, { idempotent: true });
  // The athlete tapped this and watched the sheet open, so a cancel is their answer and is not
  // asked about again.
  return applyHeldImport(t, { retrySheet: false, inApp: true });
}

async function applyHeld(t: TFunction, retrySheet: boolean, inApp: boolean): Promise<boolean> {
  if (importWaitsForSignIn()) return false;
  const jsonUri = heldUri(HELD_LEGACY_JSON);
  const zipUri = heldUri(HELD_RECORD_ZIP);
  const sealedUri = heldUri(HELD_SEALED_RECORD);
  if (!jsonUri || !zipUri || !sealedUri) return false;

  // The first launch after the pick asks for the key, since the athlete chose this file moments
  // before and is waiting for it. Every later launch and every automatic path only uses a key
  // already held, and leaves the file waiting for the athlete to enter the key or discard it.
  const askedUri = heldUri(HELD_ASKED);
  const silent = askedUri ? await exists(askedUri) : true;
  const newest = await heldNewest();
  let drops: RestoreReport | null;
  try {
    try {
      drops = await restoreHeld(jsonUri, zipUri, sealedUri, silent, newest);
    } catch (error) {
      if (restoreRefusal(error) !== 'recoveryKeyNeeded') throw error;
      if (silent || !retrySheet) return waitForKey(askedUri);
      // The recovery key sheet opens over whatever the launch is still showing, and a
      // launch straight out of sign-in can be mid-transition, so the sheet closes unanswered.
      // The file is asked about once more after the transition, never given up on first.
      await new Promise<void>((resolve) => setTimeout(resolve, KEY_SHEET_RETRY_MS));
      drops = await restoreHeld(jsonUri, zipUri, sealedUri, false, newest);
    }
  } catch (error) {
    // A record the restore refused for what it holds is refused again on every
    // try, so it has had its one restore. A write failure, a closed engine or
    // an unknown failure says nothing about the file, so it is kept and the
    // offer stays open for the next launch.
    log.warn('Held import not restored:', error instanceof Error ? error.message : error);
    if (!silent && restoreRefusal(error) === 'recoveryKeyNeeded') return waitForKey(askedUri);
    if (refusesAgain(error)) {
      await discardHeldImport().catch(() => {});
      markPlatformRecordAnswered();
    }
    const reason = t(RESTORE_REFUSAL_KEYS[restoreRefusal(error)]);
    if (inApp) {
      // The athlete is looking at the app, and a panel notice is dropped without the
      // notification permission, so the refusal is told where they are.
      showNotice({ message: reason, duration: NOTICE_LONG_MS });
    } else {
      void postPanelNotice({
        id: 'held-import-not-restored',
        title: t('backup.notRestoredTitle'),
        body: reason,
      });
    }
    return true;
  }
  if (drops === null) return false;
  // A sealed record with no origin was picked, so it came alone. Read before the discard.
  const originUri = heldUri(HELD_ORIGIN);
  const alone = (await exists(sealedUri)) && !(originUri && (await exists(originUri)));
  const databaseCopy = await heldIsDatabaseCopy();
  await offerBesideHeld(sealedUri).catch((error) => log.warn('Held import not offered:', error));
  await discardHeldImport().catch((error) => log.warn('Held import not deleted:', error));
  // The athlete chose this backup, which answers the one restore a first
  // signed-in launch offers.
  markPlatformRecordAnswered();
  showRestoreNotice({ ...drops, databaseCopy }, t, { alone });
  return true;
}

let applying: Promise<boolean> | null = null;

/**
 * Restore the held import once the engine is open, and say what came back.
 * Resolves true when one was held, whether it was placed or refused, and false
 * when none is or the engine is still closed, which keeps it for a later launch.
 */
export function applyHeldImport(
  t: TFunction,
  { retrySheet = true, inApp = false }: { retrySheet?: boolean; inApp?: boolean } = {}
): Promise<boolean> {
  applying ??= applyHeld(t, retrySheet, inApp).finally(() => {
    applying = null;
    notifyHeldImportChanged();
  });
  return applying;
}
