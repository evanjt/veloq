import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

/**
 * The 32-byte key the operating system keeps for the athlete's sealed backup,
 * as lower-case hex.
 *
 * On Android it is Block Store, which the native side writes only for a
 * device whose backup is end-to-end encrypted, so `isAvailable` reads that.
 * On iOS it is a keychain item that syncs through iCloud Keychain, available
 * after the first unlock. No public call says whether iCloud Keychain is on,
 * so `isAvailable` reads whether an iCloud account is signed in.
 */
export interface PlatformKeyStore {
  /** Whether this device can keep the key where a new phone gets it back. */
  isAvailable(): Promise<boolean>;
  /** The stored key for a key id, or null when none is held. */
  read(keyId: string): Promise<string | null>;
  /** Store the key. False when the platform refused it. */
  write(keyId: string, valueHex: string): Promise<boolean>;
  /** Delete the entry. On iOS this deletes every synced copy. */
  remove(keyId: string): Promise<void>;
}

interface VeloqPlatformKeyModule {
  platformKeyAvailable(): Promise<boolean>;
  readPlatformKey(keyId: string): Promise<string | null>;
  writePlatformKey(keyId: string, valueHex: string): Promise<boolean>;
  deletePlatformKey(keyId: string): Promise<void>;
}

function nativeModule(): VeloqPlatformKeyModule | null {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return null;
  const mod = requireOptionalNativeModule<Partial<VeloqPlatformKeyModule>>('VeloqBackupExclusion');
  return mod?.platformKeyAvailable &&
    mod.readPlatformKey &&
    mod.writePlatformKey &&
    mod.deletePlatformKey
    ? (mod as VeloqPlatformKeyModule)
    : null;
}

/** The store this build carries, or null when its native side lacks it. */
export function nativePlatformKeyStore(): PlatformKeyStore | null {
  const mod = nativeModule();
  if (!mod) return null;
  return {
    isAvailable: () => mod.platformKeyAvailable(),
    read: (keyId) => mod.readPlatformKey(keyId),
    write: (keyId, valueHex) => mod.writePlatformKey(keyId, valueHex),
    remove: (keyId) => mod.deletePlatformKey(keyId),
  };
}
