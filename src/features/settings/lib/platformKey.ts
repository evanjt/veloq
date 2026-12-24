/**
 * The one owner of the platform key: the 32-byte key the operating system
 * keeps for the athlete beside the recovery key, which opens a sealed backup
 * on a new phone without a typed secret.
 *
 * A key is kept per backup key id. Making one needs a store that can carry it
 * to a new phone, and a device that cannot (an Android with an unencrypted
 * backup, a build without the native side, a refused write) makes the recovery
 * key the only way in, which the result says. The key never passes through a
 * log.
 */

import { getRandomBytes } from 'expo-crypto';

import { isWrongSecretError } from '@/features/settings/lib/backup/restoreRefusal';
import { debug } from '@/shared/debug/debug';
import { fromHex, toHex } from '@/shared/format/hex';
import { nativePlatformKeyStore, type PlatformKeyStore } from '@/shared/native/platformKey';

export type { PlatformKeyStore } from '@/shared/native/platformKey';

const log = debug.create('PlatformKey');

const KEY_BYTES = 32;

type EnsuredPlatformKey = { status: 'stored'; key: Uint8Array } | { status: 'recovery-required' };

/** The two ways a restore opens a sealed backup, tried in this order. */
interface SealedOpeners<T> {
  /**
   * Open the backup with the held platform key. Throws the wrong-secret refusal
   * when it opens nothing; any other error is not a reason to ask again.
   */
  withPlatformKey: (key: Uint8Array) => Promise<T>;
  /** Ask for the recovery key and open with it. */
  withRecoveryKey: () => Promise<T>;
}

/** The key a stored hex text holds, or undefined when the text is not a whole key. */
function keyFromHex(text: string | null): Uint8Array | undefined {
  if (!text || !/^[0-9a-f]+$/.test(text) || text.length !== KEY_BYTES * 2) return undefined;
  return fromHex(text);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

export function createPlatformKeyOwner(
  store: PlatformKeyStore | null,
  randomBytes: (length: number) => Uint8Array
) {
  /** The held key for a key id, or undefined when none is held or the store fails. */
  async function readPlatformKey(keyId: string): Promise<Uint8Array | undefined> {
    if (!store) return undefined;
    try {
      return keyFromHex(await store.read(keyId));
    } catch (e) {
      log.warn('could not read the platform key:', e);
      return undefined;
    }
  }

  /**
   * The platform key for a key id: the held one, or a new one written to the
   * store. A second run returns the same key. When the store cannot keep a key
   * that reaches a new phone, the recovery key is the only way in.
   */
  async function ensurePlatformKey(keyId: string): Promise<EnsuredPlatformKey> {
    if (!store) return { status: 'recovery-required' };
    try {
      // A read that throws is not an empty store: writing over a key that is
      // there but unreadable would orphan every backup sealed under it.
      const held = keyFromHex(await store.read(keyId));
      if (held) return { status: 'stored', key: held };
      if (!(await store.isAvailable())) return { status: 'recovery-required' };
      const key = randomBytes(KEY_BYTES);
      if (!(await store.write(keyId, toHex(key)))) return { status: 'recovery-required' };
      const readBack = keyFromHex(await store.read(keyId));
      if (!readBack || !sameBytes(readBack, key)) return { status: 'recovery-required' };
      return { status: 'stored', key: readBack };
    } catch (e) {
      log.warn('could not keep a platform key:', e);
      return { status: 'recovery-required' };
    }
  }

  /**
   * Open a sealed backup: the platform key first, silently, and the recovery
   * key only when none is held or the held one opens nothing. The openers run
   * the whole import, so any other refusal or failure, such as a library
   * another writer holds or a storage error, is rethrown as it is.
   */
  async function openSealedBackup<T>(keyId: string, openers: SealedOpeners<T>): Promise<T> {
    const key = await readPlatformKey(keyId);
    if (key) {
      try {
        return await openers.withPlatformKey(key);
      } catch (e) {
        if (!isWrongSecretError(e)) throw e;
        log.warn('the platform key did not open the backup:', e);
      }
    }
    return openers.withRecoveryKey();
  }

  /**
   * Delete the entry, as turning sealing off does. On iOS this deletes every
   * synced copy. False when the store could not, so the caller can say so.
   */
  async function removePlatformKey(keyId: string): Promise<boolean> {
    if (!store) return true;
    try {
      await store.remove(keyId);
      return true;
    } catch (e) {
      log.warn('could not delete the platform key:', e);
      return false;
    }
  }

  return { ensurePlatformKey, openSealedBackup, readPlatformKey, removePlatformKey };
}

/** Opens a sealed record's key with the platform key held for its key id. */
export interface PlatformKeyOpener {
  open<T>(keyId: string, openers: SealedOpeners<T>): Promise<T>;
}

/** Opens a sealed record's key with the recovery key, asking the athlete when none is held. */
export interface RecoveryKeyOpener {
  openWithRecoveryKey<T>(
    keyId: string,
    open: (secret: ArrayBuffer) => Promise<T>,
    writtenAt?: string
  ): Promise<T>;
}

/** What a record is opened with, by the key it is sealed under. */
export interface SealedRecordOpeners<T> {
  /** A plain record, which has no key to open. */
  plain: () => Promise<T>;
  /** Open with the platform key held for the record's key id. */
  withPlatformKey: (key: ArrayBuffer) => Promise<T>;
  /** Open with the recovery key the athlete gives. */
  withSecret: (secret: ArrayBuffer) => Promise<T>;
}

/**
 * Open a record by its key id, which the caller reads from the record first:
 * a plain record opens with no key, and a sealed one with the platform key held
 * for its id, and with the recovery key when none is held or the held one opens
 * nothing. Errors are the caller's to catch.
 */
export async function openSealedRecord<T>(
  keyId: ArrayBuffer | undefined,
  keys: { platformKey: PlatformKeyOpener; recovery: RecoveryKeyOpener },
  openers: SealedRecordOpeners<T>,
  writtenAt?: string
): Promise<T> {
  if (!keyId) return await openers.plain();
  const id = toHex(keyId);
  return await keys.platformKey.open(id, {
    withPlatformKey: (key) => openers.withPlatformKey(Uint8Array.from(key).buffer),
    withRecoveryKey: () => keys.recovery.openWithRecoveryKey(id, openers.withSecret, writtenAt),
  });
}

export const platformKey = createPlatformKeyOwner(nativePlatformKeyStore(), getRandomBytes);
