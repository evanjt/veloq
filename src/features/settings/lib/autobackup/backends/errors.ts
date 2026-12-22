/**
 * Typed failures for backup transfers.
 *
 * The caller needs to know whether a failure will still be there tomorrow.
 * Wrong credentials or a full remote directory need the user to act, so they
 * are worth putting on the settings screen. A 5xx or a dropped connection is
 * not, because the next scheduled attempt will most likely succeed and a
 * standing "your backup is broken" would be a lie. Neither is a copy the
 * carrier took that did not read back the same, `unverified`, which the next
 * trigger sends again. An address the athlete stored that may not carry the
 * credential, `address`, stays until they change it. A run that could not write
 * the record archive on the phone itself, `device`, is kept under the id
 * `device` until a later run writes one. A pack run the engine holds for rides a carrier lists and
 * the library lacks, `packs_held`, stays until the athlete restores them or lets them go.
 */

import { errorMessage } from '@/shared/format/errorMessage';

export type BackupFailureKind =
  | 'auth'
  | 'signin'
  | 'quota'
  | 'path'
  | 'server'
  | 'transport'
  | 'folder_unavailable'
  | 'icloud_unavailable'
  | 'icloud_scope'
  | 'unverified'
  | 'address'
  | 'device'
  | 'packs_held';

const PERMANENT_KINDS: readonly BackupFailureKind[] = [
  'address',
  'auth',
  'signin',
  'quota',
  'path',
  'folder_unavailable',
  'icloud_unavailable',
  'icloud_scope',
  'packs_held',
];

/** Whether a failure of this kind is still there on the next attempt without the athlete acting. */
export function isPermanentFailureKind(kind: BackupFailureKind): boolean {
  return PERMANENT_KINDS.includes(kind);
}

/**
 * How long a failure that passes on its own may last before the athlete is
 * told about it. A night offline is not worth a line, a week of it is.
 */
export const OWED_NOTICE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

export class BackupTransferError extends Error {
  readonly kind: BackupFailureKind;
  readonly status: number | null;
  readonly operation: string;

  constructor(operation: string, kind: BackupFailureKind, message: string, status?: number) {
    super(message);
    this.name = 'BackupTransferError';
    this.operation = operation;
    this.kind = kind;
    this.status = status ?? null;
  }

  /** True when retrying without the user changing something will fail the same way. */
  get permanent(): boolean {
    return isPermanentFailureKind(this.kind);
  }

  /**
   * True when the carrier is still owed this run's copy. A failure that passes
   * on its own is retried by the next trigger. A lapsed sign-in waits for the
   * athlete, and the copy goes as soon as they sign in again rather than at
   * the next scheduled run.
   */
  get keepsCopyOwed(): boolean {
    return !this.permanent || this.kind === 'signin';
  }
}

export function isBackupTransferError(error: unknown): error is BackupTransferError {
  return error instanceof BackupTransferError;
}

/**
 * Map an HTTP status onto a failure kind.
 *
 * Anything in the 4xx range that is not recognised is treated as permanent,
 * because a malformed request repeated tomorrow is still malformed.
 */
export function classifyStatus(status: number): BackupFailureKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 413 || status === 507) return 'quota';
  if (status === 408 || status === 429) return 'server';
  if (status >= 500) return 'server';
  if (status >= 400) return 'path';
  return 'server';
}

export function transferFailure(
  operation: string,
  status: number,
  detail?: string
): BackupTransferError {
  const kind = classifyStatus(status);
  const suffix = detail ? `: ${detail}` : '';
  return new BackupTransferError(
    operation,
    kind,
    `${operation} failed (${status})${suffix}`,
    status
  );
}

export type BackupFailureMessageKey =
  | 'backup.backupFailedAuth'
  | 'backup.backupFailedSignIn'
  | 'backup.backupFailedQuota'
  | 'backup.backupFailedPath'
  | 'backup.backupFailedServer'
  | 'backup.backupFailedTransport'
  | 'backup.backupFailedFolder'
  | 'backup.backupFailedIcloud'
  | 'backup.backupFailedIcloudScope'
  | 'backup.backupFailedUnverified'
  | 'backup.backupFailedAddress'
  | 'backup.backupFailedDevice'
  | 'backup.backupFailedPacksHeld';

const MESSAGE_KEYS: Record<BackupFailureKind, BackupFailureMessageKey> = {
  auth: 'backup.backupFailedAuth',
  signin: 'backup.backupFailedSignIn',
  quota: 'backup.backupFailedQuota',
  path: 'backup.backupFailedPath',
  server: 'backup.backupFailedServer',
  transport: 'backup.backupFailedTransport',
  folder_unavailable: 'backup.backupFailedFolder',
  icloud_unavailable: 'backup.backupFailedIcloud',
  icloud_scope: 'backup.backupFailedIcloudScope',
  unverified: 'backup.backupFailedUnverified',
  address: 'backup.backupFailedAddress',
  device: 'backup.backupFailedDevice',
  packs_held: 'backup.backupFailedPacksHeld',
};

/** Translation key describing a failure in terms of what the user can do about it. */
export function failureMessageKey(kind: BackupFailureKind): BackupFailureMessageKey {
  return MESSAGE_KEYS[kind];
}

/** Wrap a thrown network error, which is never a decision the server made. */
export function transportFailure(operation: string, cause: unknown): BackupTransferError {
  const detail = errorMessage(cause);
  return new BackupTransferError(operation, 'transport', `${operation} failed: ${detail}`);
}

/** A stored server address nothing may be sent to, which is never the server's decision. */
export function addressFailure(operation: string, problem: string): BackupTransferError {
  return new BackupTransferError(operation, 'address', `${operation} refused: address ${problem}`);
}

/**
 * The carrier answered and does not hold the object: a `path` failure with status 404. WebDAV,
 * Google Drive and the folder carrier report it this way, so a caller can tell it from a carrier
 * that stopped answering.
 */
export function missingObjectFailure(operation: string, name: string): BackupTransferError {
  return new BackupTransferError(
    operation,
    'path',
    `${operation} failed: ${name} is not in the backup location`,
    404
  );
}

/** True when the carrier answered and holds no object of that name. */
export function isMissingObject(error: unknown): boolean {
  return isBackupTransferError(error) && error.kind === 'path' && error.status === 404;
}
