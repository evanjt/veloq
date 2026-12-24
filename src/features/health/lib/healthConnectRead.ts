import { PermissionsAndroid, Platform, TurboModuleRegistry, type Permission } from 'react-native';
import { activities, FfiSourceKind, fitness, settings } from 'veloqrs';

import { formatLocalDate } from '@/shared/time/localDay';
import {
  createHealthConnectPlatform,
  healthConnectHistoryGranted,
  healthConnectSessionsGranted,
  requestHealthConnectPermissions,
} from './healthConnectPlatform';
import type { HealthConnectApi } from './healthConnectPlatform';
import {
  forgetHealthConnectSyncState,
  healthConnectSyncSettings,
  healthConnectWellnessStore,
} from './healthConnectSyncState';
import { cancelHealthReads, guarded, runHealthRead, type HealthReadTicket } from './healthReadGate';
import { HealthPermissionWithdrawn } from './healthSourceStamp';
import type { PlatformWellnessEngine } from './platformWellness';
import {
  syncHealthConnect,
  syncHealthConnectWellness,
  type HealthConnectEngine,
} from './healthConnectSync';

// The library is required when a read or a permission request asks for it, never
// at import: its native module exists only in an Android build that links it, and
// the root layout imports this file on every build. Its entry point looks the
// native module up with a throwing call at module scope, and Metro reports an
// error thrown while a module evaluates as fatal before any caller's catch, so the
// module is looked up first with the call that answers null, and the library is
// never evaluated in a build that does not link it.
function library(): typeof import('react-native-health-connect') | null {
  if (TurboModuleRegistry.get('HealthConnect') == null) return null;
  return require('react-native-health-connect');
}

// The library's types are narrower than the port the adapter reads, so one cast
// states the match here rather than in each call. Called only once
// `healthConnectReady` has answered true, which needs the library linked.
function api(): HealthConnectApi {
  const healthConnect = library();
  if (healthConnect == null) throw new Error('Health Connect is not linked in this build');
  const held = healthConnect as unknown as HealthConnectApi;
  return Object.assign(Object.create(held) as HealthConnectApi, {
    historyAllowed: historyAllowed,
  });
}

// The library reports no route grant, so it is read from Android itself.
const ALL_ROUTES = 'android.permission.health.READ_EXERCISE_ROUTES' as Permission;

const READ_HISTORY = 'android.permission.health.READ_HEALTH_DATA_HISTORY' as Permission;

/** Whether Android holds the history read, which the library never reports. */
async function historyAllowed(): Promise<boolean> {
  return PermissionsAndroid.check(READ_HISTORY);
}

/** Whether the athlete shared every route, which leaves a route request without a dialog. */
async function allRoutesShared(): Promise<boolean> {
  try {
    return await PermissionsAndroid.check(ALL_ROUTES);
  } catch {
    // empty-on-error: a grant that cannot be read asks only when the athlete does.
    return false;
  }
}

const engine: HealthConnectEngine = {
  storeHealthSession: async (source, json) => activities.storeHealthSession(source, json),
  storeHealthSessions: async (source, jsons) => activities.storeHealthSessions(source, jsons),
  removeHealthSession: async (source, id) => activities.removeHealthSession(source, id),
  recentHealthSessions: async (source, now) => activities.recentHealthSessions(source, now),
  settleUnseenHealthSessions: async (source, seen, from, to) =>
    activities.settleUnseenHealthSessions(source, seen, from, to),
};

const wellnessEngine: PlatformWellnessEngine = {
  storeHealthPlatformReadings: (read) =>
    fitness.storeHealthPlatformReadings(FfiSourceKind.HealthConnect, read),
};

/** Health Connect exists on Android only. */
const healthConnectAvailable = Platform.OS === 'android';

/**
 * Whether the phone has Health Connect on it. Reads the SDK status only and
 * never initialises the library. A phone without it installed, or too old to
 * carry it, reports false, and so does a build that does not link the library.
 */
export async function healthConnectInstalled(): Promise<boolean> {
  if (!healthConnectAvailable) return false;
  try {
    const healthConnect = library();
    if (healthConnect == null) return false;
    const status = await healthConnect.getSdkStatus();
    return status === healthConnect.SdkAvailabilityStatus.SDK_AVAILABLE;
  } catch {
    return false;
  }
}

/**
 * Whether the phone has Health Connect ready to read: installed, and then
 * initialised. A phone that reports false is left alone.
 */
async function healthConnectReady(): Promise<boolean> {
  if (!(await healthConnectInstalled())) return false;
  try {
    return (await library()?.initialize()) ?? false;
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
 * Whether the athlete has granted the history read. Null when the phone cannot
 * say: off Android, without Health Connect, or when the grant cannot be read.
 */
export async function healthConnectHistoryHeld(): Promise<boolean | null> {
  try {
    if (!(await healthConnectReady())) return null;
    return await healthConnectHistoryGranted(api());
  } catch {
    // empty-on-error: a grant that cannot be read is not shown as missing.
    return null;
  }
}

/**
 * One read of the sessions and daily vitals Health Connect holds, into the library.
 * Answers whether a route was left that only a read allowed to ask could fetch.
 * `askForRoutes` lets the read show the platform's route dialog, and a read asks without
 * it once every route is shared, when no dialog appears. Reads
 * nothing and answers null off Android or without Health Connect, and throws
 * `HealthPermissionWithdrawn` without the session read permission. The platform calls are asynchronous and the engine writes are one
 * session each, so the read holds the JS thread no longer than one session at a
 * time.
 */
export async function readHealthConnect(
  options: { askForRoutes?: boolean } = {}
): Promise<boolean | null> {
  return runHealthRead((ticket) => readUnderTicket(options, ticket));
}

async function readUnderTicket(
  options: { askForRoutes?: boolean },
  ticket: HealthReadTicket
): Promise<boolean | null> {
  if (!(await healthConnectReady())) return null;
  if (!(await healthConnectSessionsGranted(api()))) throw new HealthPermissionWithdrawn();
  const withheld = await syncHealthConnect(
    createHealthConnectPlatform(api()),
    guarded(engine, ticket, [
      'storeHealthSession',
      'storeHealthSessions',
      'removeHealthSession',
      'settleUnseenHealthSessions',
    ]),
    guarded(healthConnectSyncSettings, ticket, ['save']),
    {
      askForRoutes: options.askForRoutes === true || (await allRoutesShared()),
    }
  );
  ticket.check();
  await syncHealthConnectWellness(
    api(),
    guarded(wellnessEngine, ticket, ['storeHealthPlatformReadings']),
    guarded(healthConnectWellnessStore, ticket, ['save', 'saveKinds', 'saveOldest']),
    formatLocalDate(new Date())
  );
  return withheld;
}

/**
 * Disconnect the Health Connect source and forget its sync state, so a re-add
 * reads the whole history. The reads stop first: one that is still running
 * would otherwise store its remaining pages into a source that is gone.
 */
export async function removeHealthConnect(): Promise<void> {
  await cancelHealthReads();
  await settings.removeLibrarySource(FfiSourceKind.HealthConnect);
  await forgetHealthConnectSyncState();
}
