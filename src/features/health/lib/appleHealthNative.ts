import { activities } from 'veloqrs';

import { veloqHealth } from '@/shared/native/modules';
import type { VeloqHealthModule } from '@/shared/native/modules';

import type { AppleNativePlatform } from './appleHealthSync';
import type { HealthConnectEngine } from './healthConnectSync';

/** The port over the native module, so the read logic holds no native import. */
function createAppleHealthPlatform(native: VeloqHealthModule): AppleNativePlatform {
  return {
    readPage: ({ anchor, limit }) => native.readPage(anchor, limit),
    readWorkouts: (uuids) => native.readWorkouts(uuids),
    oldestWorkoutUnix: () => native.oldestWorkout(),
    accessNeeded: () => native.accessNeeded(),
  };
}

/** The engine's session store, removal and recent-session list. */
export const appleHealthEngine: HealthConnectEngine = {
  recentHealthSessions: async (source, now) => activities.recentHealthSessions(source, now),
  storeHealthSession: async (source, json) => activities.storeHealthSession(source, json),
  storeHealthSessions: async (source, jsons) => activities.storeHealthSessions(source, jsons),
  removeHealthSession: async (source, id) => activities.removeHealthSession(source, id),
};

const native = veloqHealth();

/** The native workout read, or null where the module is not built in. */
export const nativeAppleHealth = native ? createAppleHealthPlatform(native) : null;

/** Show the authorisation sheet for the workout types. True when it was answered. */
export async function requestAppleHealthAccess(): Promise<boolean> {
  return (await native?.requestAuthorization()) ?? false;
}
