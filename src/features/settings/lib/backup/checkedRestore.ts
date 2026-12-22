/**
 * The one order every restore follows: obtain the file, have the engine check
 * it the way the restore would, then ask, and restore only on that answer. A
 * file the check refuses is refused before any question, and the question
 * says what the backup holds, since consent to a replacement needs to know
 * what replaces what.
 */

import type { TFunction } from 'i18next';
import * as FileSystem from 'expo-file-system/legacy';

import { formatDateTime } from '@/shared/format/format';
import { restoreCopyUri } from '@/shared/storage/cacheFiles';
import { confirmAction } from '@/shared/ui/dialog';
import {
  SignInRequiredError,
  checkLegacyBackup,
  checkRecordBackup,
  convertLegacyDatabaseFile,
  importWaitsForSignIn,
  restoreBackup,
  restoreRecordBackup,
  type RestoreAge,
  type RestoreCheck,
} from './backup';
import { RestoreRefusedError } from './restoreRefusal';
import type { RestoreReport } from './restoreNotice';
import { HEAD_BYTES, backupExtension, headFitsName, isSealedBackupName } from './backupFileKind';

/** What a restore placed and what it gave up on. */
interface CheckedRestoreOutcome extends RestoreReport {
  unplaced: number;
}

/** A checked backup, restored only when `restore` is called. `release` deletes any copy it made. */
interface CheckedBackup {
  check: RestoreCheck;
  restore: () => Promise<CheckedRestoreOutcome>;
  release: () => Promise<void>;
}

let convertedSequence = 0;

/**
 * Refuse a file whose name says sealed and whose content is not, before the
 * engine reads it. The name is what the row shows as encrypted, so a plain file
 * under it is never restored as though it were.
 */
async function requireNameFitsContent(fileUri: string, fileName: string): Promise<void> {
  if (!isSealedBackupName(fileName)) return;
  const head = await FileSystem.readAsStringAsync(fileUri, {
    encoding: FileSystem.EncodingType.Base64,
    position: 0,
    length: HEAD_BYTES,
  });
  if (!headFitsName(fileName, head)) throw new RestoreRefusedError('failed');
}

/**
 * Check the backup at `fileUri` as its restore would, writing nothing. The
 * kind is told by name: a record, plain or sealed, an older `.veloq` file, or
 * an older database file, which is converted to a record zip first. Rejects
 * with the refusal the restore would give.
 */
export async function checkBackupFile(
  fileUri: string,
  fileName: string,
  age: RestoreAge = {}
): Promise<CheckedBackup> {
  if (importWaitsForSignIn()) throw new SignInRequiredError();
  const info = await FileSystem.getInfoAsync(fileUri);
  if (!info.exists || info.size === 0) throw new RestoreRefusedError('missing');

  const extension = backupExtension(fileName);
  if (extension === '.zip' || extension === '.sealed') {
    await requireNameFitsContent(fileUri, fileName);
    return {
      check: await checkRecordBackup(fileUri, age),
      restore: () => restoreRecordBackup(fileUri, age),
      release: async () => {},
    };
  }

  if (fileName.endsWith('.veloq')) {
    const json = await FileSystem.readAsStringAsync(fileUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    return {
      check: await checkLegacyBackup(json),
      restore: async () => {
        const restored = await restoreBackup(json);
        if ('refusal' in restored) throw new RestoreRefusedError(restored.refusal);
        return { ...restored.drops, unplaced: restored.unplacedCount };
      },
      release: async () => {},
    };
  }

  const recordUri = await restoreCopyUri(`restore-legacy-${Date.now()}-${++convertedSequence}.zip`);
  const release = () => FileSystem.deleteAsync(recordUri, { idempotent: true }).catch(() => {});
  try {
    await convertLegacyDatabaseFile(fileUri, recordUri);
    return {
      check: await checkRecordBackup(recordUri, age),
      restore: () => restoreRecordBackup(recordUri, age),
      release,
    };
  } catch (error) {
    await release();
    throw error;
  }
}

/**
 * Ask before a backup replaces stored settings and names, saying what it
 * holds. `check` is null for a backup held for sign-in, which the engine
 * cannot read until then. `plainFromDestination` says the record is not
 * encrypted and was listed by a destination, where anyone with access to the
 * place could have changed it, so the question says so.
 */
export function confirmRestore(
  check: RestoreCheck | null,
  t: TFunction,
  plainFromDestination = false
): Promise<boolean> {
  const described = [
    ...(plainFromDestination ? [t('backup.checkedPlainFromDestination')] : []),
    ...(check
      ? [
          check.writtenAt
            ? t('backup.checkedWritten', { date: formatDateTime(check.writtenAt) })
            : t('backup.checkedUndated'),
          t(check.namesAccount ? 'backup.checkedAccount' : 'backup.checkedNoAccount'),
          t('backup.checkedNames', { value: check.names }),
          t('backup.checkedSettings', { value: check.settings }),
          t('backup.checkedDecisions', { value: check.decisions }),
        ]
      : []),
  ];
  const lines = described.length ? [...described, ''] : [];
  return new Promise((resolve) => {
    confirmAction({
      title: t('backup.importBackup'),
      message: [...lines, t('backup.legacyImportMessage')].join('\n'),
      confirmLabel: t('backup.replaceSettings'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

/**
 * Check the backup at `fileUri`, ask, and restore it on the athlete's word.
 * Resolves `declined` when they decline, and rejects with the check's or the
 * restore's refusal. The caller still owns and deletes the file. `fromDestination`
 * says a destination listed the file, so a plain record is asked about as such.
 */
export async function restoreCheckedFile(
  fileUri: string,
  fileName: string,
  t: TFunction,
  age: RestoreAge = {},
  fromDestination = false
): Promise<CheckedRestoreOutcome | 'declined'> {
  const checked = await checkBackupFile(fileUri, fileName, age);
  try {
    const plainFromDestination = fromDestination && !checked.check.sealed;
    if (!(await confirmRestore(checked.check, t, plainFromDestination))) return 'declined';
    return await checked.restore();
  } finally {
    await checked.release();
  }
}
