/**
 * Why a restore did not go in, as a word a screen words in the athlete's language.
 *
 * A restore fails in the engine, the legacy converter, the file system or this
 * side's own checks, and each throws its own English. Every surface that tells
 * the athlete reads the refusal from here, so no thrown message reaches an
 * alert or the backup row.
 */

import { engineErrorMessage, engineErrorTag } from '@/shared/native/engineError';

export type RestoreRefusal =
  | 'signInRequired'
  | 'differentAccount'
  | 'missing'
  | 'unavailable'
  | 'recoveryKeyNeeded'
  | 'writerBusy'
  | 'failed';

export type RestoreRefusalKey =
  | 'backup.signInRequired'
  | 'backup.backupDifferentAccount'
  | 'backup.backupMissing'
  | 'backup.readerUnavailable'
  | 'backup.recoveryKeyNeeded'
  | 'backup.restoreBusy'
  | 'backup.importError';

/** The locale key that words each refusal. */
export const RESTORE_REFUSAL_KEYS: Record<RestoreRefusal, RestoreRefusalKey> = {
  signInRequired: 'backup.signInRequired',
  differentAccount: 'backup.backupDifferentAccount',
  missing: 'backup.backupMissing',
  unavailable: 'backup.readerUnavailable',
  recoveryKeyNeeded: 'backup.recoveryKeyNeeded',
  writerBusy: 'backup.restoreBusy',
  failed: 'backup.importError',
};

const DEVELOPER_MESSAGES: Record<RestoreRefusal, string> = {
  signInRequired: 'Sign in before importing a backup',
  differentAccount: 'Record belongs to another athlete',
  missing: 'Backup file is empty or missing',
  unavailable: 'Backup reader is unavailable',
  recoveryKeyNeeded: 'Backup is sealed and no recovery key was given',
  writerBusy: 'Another bulk writer holds the library',
  failed: 'Backup import failed',
};

/** A restore this side refused. The message is for the log; the refusal is for the screen. */
export class RestoreRefusedError extends Error {
  readonly refusal: RestoreRefusal;

  constructor(refusal: RestoreRefusal) {
    super(DEVELOPER_MESSAGES[refusal]);
    this.name = 'RestoreRefusedError';
    this.refusal = refusal;
  }
}

/**
 * A zip the engine reads as recordings, not a record: the file import has it, so no record came
 * out. It is refused as `failed`, and is told apart from any other failure, since it repeats.
 */
export class NotRecordError extends RestoreRefusedError {
  constructor() {
    super('failed');
    this.name = 'NotRecordError';
  }
}

export function isRestoreRefusedError(error: unknown): error is RestoreRefusedError {
  return error instanceof RestoreRefusedError;
}

/** The engine's refusal of a sealed backup opened with no secret. */
const SEALED_NEEDS_SECRET = 'This backup is sealed and needs its secret';
/** The engine's refusal of a secret no wrap of the backup opens. */
const SEALED_WRONG_SECRET = 'The secret does not open this backup';

/** Whether a restore was refused because the key typed does not open the backup. */
export function isWrongSecretError(error: unknown): boolean {
  return engineErrorMessage(error).includes(SEALED_WRONG_SECRET);
}

/**
 * The refusal an error's words name, or `undefined` when they name none.
 *
 * The engine's refusals carry no variant of their own, so they are read from
 * its words: "another athlete" crosses as `Database` and the signed-out refusal
 * as `NotFound`, and either would otherwise read as a failed database.
 */
export function namedRefusal(error: unknown): RestoreRefusal | undefined {
  const message = engineErrorMessage(error);
  if (message.includes('another athlete')) return 'differentAccount';
  if (message.includes('Sign in before importing')) return 'signInRequired';
  if (message.includes(SEALED_NEEDS_SECRET) || isWrongSecretError(error)) {
    return 'recoveryKeyNeeded';
  }
  return undefined;
}

/** The refusal behind anything a restore threw. */
export function restoreRefusal(error: unknown): RestoreRefusal {
  if (isRestoreRefusedError(error)) return error.refusal;
  const named = namedRefusal(error);
  if (named) return named;
  if (engineErrorTag(error) === 'NotInitialized') return 'signInRequired';
  if (engineErrorTag(error) === 'Busy') return 'writerBusy';
  return 'failed';
}
