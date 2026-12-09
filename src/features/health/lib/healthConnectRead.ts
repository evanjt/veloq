import { Platform } from 'react-native';
import * as healthConnect from 'react-native-health-connect';
import { activities } from 'veloqrs';
import {
  createHealthConnectPlatform,
  healthConnectSessionsGranted,
  requestHealthConnectPermissions,
} from './healthConnectPlatform';
import type { HealthConnectApi } from './healthConnectPlatform';
import { healthConnectSyncSettings } from './healthConnectSyncState';
import { syncHealthConnect, type HealthEngine } from './healthConnectSync';

// The library's types are narrower than the port the adapter reads, so one cast
// states the match here rather than in each call.
const api = healthConnect as unknown as HealthConnectApi;

const engine: HealthEngine = {
  storeHealthSession: async (source, json) => activities.storeHealthSession(source, json),
  removeHealthSession: async (source, id) => activities.removeHealthSession(source, id),
};

/** Health Connect exists on Android only. */
const healthConnectAvailable = Platform.OS === 'android';

/**
 * Whether the phone has Health Connect ready to read. A phone without it
 * installed, or too old to carry it, reports false and is left alone.
 */
async function healthConnectReady(): Promise<boolean> {
  if (!healthConnectAvailable) return false;
  try {
    const status = await healthConnect.getSdkStatus();
    if (status !== healthConnect.SdkAvailabilityStatus.SDK_AVAILABLE) return false;
    return await healthConnect.initialize();
  } catch {
    return false;
  }
}

/** Ask for the read permissions. True when sessions may be read. */
export async function requestHealthConnectAccess(): Promise<boolean> {
  if (!(await healthConnectReady())) return false;
  return requestHealthConnectPermissions(api);
}

/**
 * One read of the sessions Health Connect holds, into the library. Does
 * nothing off Android, without Health Connect, or without the session read
 * permission. The platform calls are asynchronous and the engine writes are one
 * session each, so the read holds the JS thread no longer than one session at a
 * time.
 */
export async function readHealthConnect(): Promise<void> {
  if (!(await healthConnectReady())) return;
  if (!(await healthConnectSessionsGranted(api))) return;
  await syncHealthConnect(createHealthConnectPlatform(api), engine, healthConnectSyncSettings);
}
