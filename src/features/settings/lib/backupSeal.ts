/**
 * Where a record run gets the key it seals with.
 *
 * Every run that writes the record, the automatic one and the share-sheet
 * export alike, reads its seal here, so both write the same kind of file. A
 * run with no key yet writes the plain zip. The key itself never passes
 * through a log or the backup screen's read.
 */

import type { FfiSeal } from 'veloqrs';

type SealSource = () => Promise<FfiSeal | undefined>;

let source: SealSource | null = null;

/** Install the reader of the keychain's backup key, or remove it with null. */
export function setBackupSealSource(next: SealSource | null): void {
  source = next;
}

/** The seal the next record run writes under, or undefined for a plain zip. */
export async function readBackupSeal(): Promise<FfiSeal | undefined> {
  return source ? source() : undefined;
}
