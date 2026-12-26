/**
 * What the backup row says about a failure.
 *
 * Three kinds arrive here and they were nearly one. A transfer the backend
 * rejected has its own kind and its own line. An engine failure crosses as a
 * typed variant, and its `message` is Rust's own English, so it was being
 * rendered untranslated: the variant is what the athlete can be told in their
 * own language, and "the engine is not open yet" is a different instruction
 * from "the database refused". A restore that did not go in carries its
 * refusal, which is worded the same way. Anything else is a plain `Error`
 * whose message is the best that is known.
 */
import {
  failureMessageKey,
  isBackupTransferError,
  type BackupFailureMessageKey,
} from '@/features/settings/lib/autobackup/backends/errors';
import {
  isRestoreRefusedError,
  namedRefusal,
  RESTORE_REFUSAL_KEYS,
  type RestoreRefusalKey,
} from '@/features/settings/lib/backup/restoreRefusal';
import { engineErrorKey, engineErrorTag, type EngineFailureKey } from '@/shared/native/engineError';

type BackupFailureDescription =
  | {
      kind: 'key';
      key:
        | BackupFailureMessageKey
        | RestoreRefusalKey
        | EngineFailureKey
        | 'backup.backupFailedMessage'
        | (typeof RESTORE_KEYS)[keyof typeof RESTORE_KEYS];
    }
  | { kind: 'message'; message: string };

/**
 * A restore is one the athlete starts, so nothing retries it: the lines that promise a later
 * try give way to ones that say to try again.
 */
const RESTORE_KEYS = {
  server: 'backup.restoreFailedServer',
  transport: 'backup.restoreFailedTransport',
  unverified: 'backup.restoreFailedUnverified',
} as const;

export function describeBackupFailure(
  error: unknown,
  context?: 'restore'
): BackupFailureDescription {
  if (isBackupTransferError(error)) {
    const kind = error.kind;
    if (context === 'restore' && kind in RESTORE_KEYS) {
      return { kind: 'key', key: RESTORE_KEYS[kind as keyof typeof RESTORE_KEYS] };
    }
    return { kind: 'key', key: failureMessageKey(kind) };
  }
  if (isRestoreRefusedError(error))
    return { kind: 'key', key: RESTORE_REFUSAL_KEYS[error.refusal] };
  if (engineErrorTag(error)) {
    // An engine refusal names itself in its words; the variant only says which family it is.
    const named = namedRefusal(error);
    if (named) return { kind: 'key', key: RESTORE_REFUSAL_KEYS[named] };
    return { kind: 'key', key: engineErrorKey(error, 'backup.backupFailedMessage') };
  }
  if (error instanceof Error && error.message) return { kind: 'message', message: error.message };
  return { kind: 'key', key: 'backup.backupFailedMessage' };
}
