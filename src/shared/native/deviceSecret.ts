import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';
import { remote } from 'veloqrs';

/**
 * The keychain or Keystore item holding the secret that seals this phone's
 * private key for linked computers. The engine keeps the key sealed under it
 * and the library file holds nothing that opens it.
 */
export const DEVICE_SECRET_STORAGE_KEY = 'veloq_device_secret';

/** Readable after the first unlock and tied to this device, never synced. */
const DEVICE_SECRET_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const SECRET_BYTES = 32;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(SECRET_BYTES);
  for (let i = 0; i < SECRET_BYTES; i += 1) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/**
 * Hand the engine this device's secret. A store that does not answer (a locked
 * phone, a Keystore error) changes nothing and the next open tries again. Only
 * an answer of no such item makes a new secret, and the engine then forgets the
 * links made under the old one, so each computer is linked once more. The
 * engine takes the new secret before it is written, so a write that fails
 * leaves no secret the engine cannot match.
 *
 * Returns whether the engine holds a secret afterwards.
 */
export async function provideDeviceSecret(): Promise<boolean> {
  let held: string | null;
  try {
    held = await SecureStore.getItemAsync(DEVICE_SECRET_STORAGE_KEY, DEVICE_SECRET_OPTIONS);
  } catch {
    return false;
  }
  const secret = held === null ? null : fromHex(held.trim());
  if (secret) return remote.setDeviceSecret(bufferOf(secret));
  try {
    const made = getRandomBytes(SECRET_BYTES);
    if (!remote.replaceDeviceSecret(bufferOf(made))) return false;
    await SecureStore.setItemAsync(DEVICE_SECRET_STORAGE_KEY, toHex(made), DEVICE_SECRET_OPTIONS);
    return true;
  } catch {
    return false;
  }
}
