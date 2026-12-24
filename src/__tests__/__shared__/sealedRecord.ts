/**
 * The key a mocked sealed record reads back as, and the seal a mocked run writes
 * under it. A run hands its record to carriers only when the file's key id equals
 * the run's, so a suite that mocks the engine's record write installs this seal
 * and answers `sealedKeyId` with this key.
 */

import type { FfiSeal } from 'veloqrs';

export const SEALED_KEY_ID = new Uint8Array([1, 2, 3, 4]).buffer;

export const sealedRecordSeal = (): FfiSeal =>
  ({ dek: new ArrayBuffer(32), keyId: SEALED_KEY_ID }) as unknown as FfiSeal;
