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

import { debug } from '@/shared/debug/debug';
import { nativePlatformKeyStore, type PlatformKeyStore } from '@/shared/native/platformKey';

export type { PlatformKeyStore } from '@/shared/native/platformKey';

const log = debug.create('PlatformKey');

const KEY_BYTES = 32;

type EnsuredPlatformKey = { status: 'stored'; key: Uint8Array } | { status: 'recovery-required' };

/** The two ways a restore opens a sealed backup, tried in this order. */
interface SealedOpeners<T> {
  /** Open the backup with the held platform key. Throws when it opens nothing. */
  withPlatformKey: (key: Uint8Array) => Promise<T>;
  /** Ask for the recovery key and open with it. */
  withRecoveryKey: () => Promise<T>;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(text: string | null): Uint8Array | undefined {
  if (!text || !/^[0-9a-f]+$/.test(text) || text.length !== KEY_BYTES * 2) return undefined;
  return Uint8Array.from({ length: KEY_BYTES }, (_, at) =>
    parseInt(text.slice(at * 2, at * 2 + 2), 16)
  );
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
      return fromHex(await store.read(keyId));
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
      const held = fromHex(await store.read(keyId));
      if (held) return { status: 'stored', key: held };
      if (!(await store.isAvailable())) return { status: 'recovery-required' };
      const key = randomBytes(KEY_BYTES);
      if (!(await store.write(keyId, toHex(key)))) return { status: 'recovery-required' };
      const readBack = fromHex(await store.read(keyId));
      if (!readBack || !sameBytes(readBack, key)) return { status: 'recovery-required' };
      return { status: 'stored', key: readBack };
    } catch (e) {
      log.warn('could not keep a platform key:', e);
      return { status: 'recovery-required' };
    }
  }

  /**
   * Open a sealed backup: the platform key first, silently, and the recovery
   * key only when none is held or the held one opens nothing.
   */
  async function openSealedBackup<T>(keyId: string, openers: SealedOpeners<T>): Promise<T> {
    const key = await readPlatformKey(keyId);
    if (key) {
      try {
        return await openers.withPlatformKey(key);
      } catch (e) {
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

export const platformKey = createPlatformKeyOwner(nativePlatformKeyStore(), getRandomBytes);
