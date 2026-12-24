import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';

import type { KnownSensor } from '../types';

/** The keychain item naming this install, which no backup or phone transfer carries. */
const INSTALL_STORAGE_KEY = 'veloq_sensor_install';

const INSTALL_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

const INSTALL_BYTES = 8;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The mark a sensor's id carries when it is paired on this phone. An Android id
 * is the sensor's own address, the same on every Android phone. An iPhone's id
 * is one the phone gave the sensor, so the mark names the install. Null when
 * the install cannot be named, and nothing is judged stale against it.
 */
export async function localSensorHome(): Promise<string | null> {
  if (Platform.OS === 'android') return 'android';
  if (Platform.OS !== 'ios') return null;
  try {
    const held = await SecureStore.getItemAsync(INSTALL_STORAGE_KEY, INSTALL_OPTIONS);
    if (held && /^[0-9a-f]{16}$/.test(held.trim())) return `ios:${held.trim()}`;
    const made = toHex(getRandomBytes(INSTALL_BYTES));
    await SecureStore.setItemAsync(INSTALL_STORAGE_KEY, made, INSTALL_OPTIONS);
    return `ios:${made}`;
  } catch {
    return null;
  }
}

/**
 * Whether a paired sensor's id was made on another phone, so a connect by it
 * cannot work and the sensor has to be paired again here.
 */
export function needsPairingHere(sensor: KnownSensor, home: string | null): boolean {
  return home !== null && sensor.pairedOn !== undefined && sensor.pairedOn !== home;
}

/** A scanned sensor stands in for a row that needs pairing again when it reads the same. */
export function replacesRow(
  row: KnownSensor,
  found: { name: string; kinds: readonly string[] }
): boolean {
  const kinds = (list: readonly string[]) => [...list].sort().join(',');
  return row.name === found.name && kinds(row.kinds) === kinds(found.kinds);
}
