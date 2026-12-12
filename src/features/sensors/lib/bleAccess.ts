import { PermissionsAndroid, Platform } from 'react-native';
import * as Location from 'expo-location';
import { BleErrorCode, State } from 'react-native-ble-plx';

import { HEART_RATE_SERVICE, CYCLING_POWER_SERVICE, CSC_SERVICE, RSC_SERVICE } from './gatt';
import type { SensorAvailability, SensorKind } from '../types';

export const SCANNED_SERVICES = [
  HEART_RATE_SERVICE,
  CYCLING_POWER_SERVICE,
  CSC_SERVICE,
  RSC_SERVICE,
];

/**
 * `granted`, refused but askable, refused for good, or (Android 7 to 11)
 * granted with location services off, where a scan finds nothing.
 */
export type BleAccess = 'granted' | 'denied' | 'blocked' | 'needsLocation';

interface AvailabilityInput {
  moduleAvailable: boolean;
  access: BleAccess | null;
  adapter: State | null;
  os: string;
}

/**
 * The one answer to whether sensors can be reached. A refusal outranks the
 * radio, because nothing about the radio can be read or fixed without the
 * grant, and the radio outranks location services, which only matter to a
 * scan once it is on. iOS never asks twice, so its refusal is blocked.
 */
export function sensorAvailability({
  moduleAvailable,
  access: granted,
  adapter,
  os,
}: AvailabilityInput): SensorAvailability {
  if (!moduleAvailable || adapter === State.Unsupported) return 'unsupported';
  if (granted === 'denied') return 'unauthorised';
  if (granted === 'blocked') return 'blocked';
  if (adapter === State.Unauthorized) return os === 'ios' ? 'blocked' : 'unauthorised';
  if (adapter === State.PoweredOff) return 'poweredOff';
  if (granted === 'needsLocation') return 'needsLocation';
  if (adapter === State.PoweredOn) return 'ready';
  return 'unknown';
}

export function isSettled(state: State): boolean {
  return state !== State.Unknown && state !== State.Resetting;
}

/** Pick between granted and refused on Android, where one refusal of either permission is a refusal. */
export function androidPermissionOutcome(results: string[]): 'granted' | 'denied' | 'blocked' {
  if (results.every((r) => r === PermissionsAndroid.RESULTS.GRANTED)) return 'granted';
  if (results.some((r) => r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)) return 'blocked';
  return 'denied';
}

export async function askBleAccess(): Promise<BleAccess> {
  // iOS asks when the manager is constructed and reports through the adapter.
  if (Platform.OS !== 'android') return 'granted';
  try {
    if (Platform.Version < 31) {
      // Android 7 to 11 return scan results only to an app holding the
      // location grant, and only while location services are on.
      const { status, canAskAgain } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return canAskAgain ? 'denied' : 'blocked';
      return (await Location.hasServicesEnabledAsync()) ? 'granted' : 'needsLocation';
    }
    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    ]);
    return androidPermissionOutcome(Object.values(results));
  } catch {
    return 'denied';
  }
}

export function kindsFromServiceUUIDs(serviceUUIDs: string[] | null): SensorKind[] {
  const kinds: SensorKind[] = [];
  const lower = (serviceUUIDs ?? []).map((u) => u.toLowerCase());
  if (lower.includes(HEART_RATE_SERVICE)) kinds.push('heartRate');
  if (lower.includes(CYCLING_POWER_SERVICE)) kinds.push('power');
  if (lower.includes(CSC_SERVICE)) kinds.push('cadence');
  if (lower.includes(RSC_SERVICE)) kinds.push('runningCadence');
  return kinds;
}

/**
 * The adapter state a ble-plx scan or connect error stands for, null when the
 * error says nothing about the radio.
 */
export function adapterStateForError(error: unknown): State | null {
  const code = (error as { errorCode?: number } | null)?.errorCode;
  if (code === BleErrorCode.BluetoothPoweredOff) return State.PoweredOff;
  if (code === BleErrorCode.BluetoothUnauthorized) return State.Unauthorized;
  if (code === BleErrorCode.BluetoothUnsupported) return State.Unsupported;
  return null;
}
