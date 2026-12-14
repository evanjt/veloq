import { Platform } from 'react-native';
import { activities } from 'veloqrs';
import {
  createHealthConnectPlatform,
  healthConnectSessionsGranted,
  requestHealthConnectPermissions,
} from './healthConnectPlatform';
import type { HealthConnectApi } from './healthConnectPlatform';
import { healthConnectSyncSettings } from './healthConnectSyncState';
import { HealthPermissionWithdrawn } from './healthSourceStamp';
import { syncHealthConnect, type HealthEngine } from './healthConnectSync';

// The library is required when a read or a permission request asks for it, never
// at import: its native module exists only in an Android build that links it, and
// the root layout imports this file on every build.
function library(): typeof import('react-native-health-connect') {
  return require('react-native-health-connect');
}

// The library's types are narrower than the port the adapter reads, so one cast
// states the match here rather than in each call.
function api(): HealthConnectApi {
  return library() as unknown as HealthConnectApi;
}

const engine: HealthEngine = {
  storeHealthSession: async (source, json) => activities.storeHealthSession(source, json),
  removeHealthSession: async (source, id) => activities.removeHealthSession(source, id),
};

/** Health Connect exists on Android only. */
const healthConnectAvailable = Platform.OS === 'android';

/**
 * Whether the phone has Health Connect on it. Reads the SDK status only and
 * never initializes the library. A phone without it installed, or too old to
 * carry it, reports false, and so does a build that does not link the library.
 */
export async function healthConnectInstalled(): Promise<boolean> {
  if (!healthConnectAvailable) return false;
  try {
    const healthConnect = library();
    const status = await healthConnect.getSdkStatus();
    return status === healthConnect.SdkAvailabilityStatus.SDK_AVAILABLE;
  } catch {
    return false;
  }
}

/**
 * Whether the phone has Health Connect ready to read: installed, and then
 * initialized. A phone that reports false is left alone.
 */
async function healthConnectReady(): Promise<boolean> {
  if (!(await healthConnectInstalled())) return false;
  try {
    return await library().initialize();
  } catch {
    return false;
  }
}

/** Ask for the read permissions. True when sessions may be read. */
export async function requestHealthConnectAccess(): Promise<boolean> {
  if (!(await healthConnectReady())) return false;
  return requestHealthConnectPermissions(api());
}

/**
 * One read of the sessions Health Connect holds, into the library. Does
 * nothing off Android or without Health Connect, and throws
 * `HealthPermissionWithdrawn` without the session read permission. The platform calls are asynchronous and the engine writes are one
 * session each, so the read holds the JS thread no longer than one session at a
 * time.
 */
export async function readHealthConnect(): Promise<void> {
  if (!(await healthConnectReady())) return;
  if (!(await healthConnectSessionsGranted(api()))) throw new HealthPermissionWithdrawn();
  await syncHealthConnect(createHealthConnectPlatform(api()), engine, healthConnectSyncSettings);
}
