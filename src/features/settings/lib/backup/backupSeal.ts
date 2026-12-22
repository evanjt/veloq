/**
 * Where a record run gets the key it seals with.
 *
 * Every run that writes the record, the automatic one and the share-sheet
 * export alike, reads its seal here, so both write the same kind of file. A
 * backup never leaves the phone unencrypted and is never sealed under a key the
 * athlete cannot recover, so until the key is recoverable the source answers
 * `withheld` and the run writes nothing. The key itself never passes through a
 * log or the backup screen's read.
 */

import type { FfiSeal } from 'veloqrs';

/** The answer while the key is not yet recoverable: write nothing. */
export const SEAL_WITHHELD = 'withheld' as const;

type RunSeal = FfiSeal | typeof SEAL_WITHHELD;

type SealSource = () => Promise<FfiSeal | typeof SEAL_WITHHELD>;

let source: SealSource | null = null;

/** Install the reader of the keychain's backup key, or remove it with null. */
export function setBackupSealSource(next: SealSource | null): void {
  source = next;
}

/**
 * The seal the next record run writes under, `withheld` while the key is not
 * yet recoverable. Before a source is installed nothing says where the key is
 * kept, so that answers `withheld` too: a run that starts ahead of the install
 * writes nothing rather than a plain file.
 */
export async function readBackupSeal(): Promise<RunSeal> {
  return source ? source() : SEAL_WITHHELD;
}

let heldKeyId: () => string | null = () => null;

/** Install the reader of the held key's id, hex, or null while none is known. */
export function setHeldBackupKeyIdSource(next: (() => string | null) | null): void {
  heldKeyId = next ?? (() => null);
}

/** The id of the key the keychain entry holds now, hex, or null. A run compares it with the one it started under. */
export function readHeldBackupKeyId(): string | null {
  return heldKeyId();
}

/** An export refused because the recovery key is not saved yet. */
export class RecoveryKeyNotSavedError extends Error {
  constructor() {
    super('The recovery key is not saved, so nothing leaves the phone');
    this.name = 'RecoveryKeyNotSavedError';
  }
}
