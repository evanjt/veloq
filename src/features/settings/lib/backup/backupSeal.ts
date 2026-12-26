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

/** The seals the app kept for keys a change retired, which open their old sets and seal nothing. */
export interface RetiredSealSource {
  read(keyId: string): Promise<FfiSeal | undefined>;
  forget(stillRetired: (keyId: string) => boolean): Promise<void>;
}

let retiredSeals: RetiredSealSource | null = null;

/** Install the reader of the kept retired seals, or remove it with null. */
export function setRetiredSealSource(next: RetiredSealSource | null): void {
  retiredSeals = next;
}

/** The seal kept for a retired key id, or undefined when none is kept or no source is installed. */
export async function readRetiredSeal(keyId: string): Promise<FfiSeal | undefined> {
  return retiredSeals ? retiredSeals.read(keyId) : undefined;
}

/** Forget every kept seal whose key id is no longer retired. */
export async function forgetRetiredSeals(stillRetired: (keyId: string) => boolean): Promise<void> {
  await retiredSeals?.forget(stillRetired);
}

/** An export refused because the recovery key is not saved yet. */
export class RecoveryKeyNotSavedError extends Error {
  constructor() {
    super('The recovery key is not saved, so nothing leaves the phone');
    this.name = 'RecoveryKeyNotSavedError';
  }
}
