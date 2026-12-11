import { requireOptionalNativeModule } from 'expo-modules-core';
import { activities } from 'veloqrs';

import type { AppleNativePage, AppleNativePlatform } from './appleHealthSync';
import type { HealthEngine } from './healthConnectSync';

/** The workout calls of the native `VeloqHealth` module. */
interface VeloqHealthWorkoutModule {
  requestAuthorization(): Promise<boolean>;
  readPage(anchor: string | null, limit: number): Promise<AppleNativePage>;
}

/** The port over the native module, so the read logic holds no native import. */
function createAppleHealthPlatform(native: VeloqHealthWorkoutModule): AppleNativePlatform {
  return { readPage: ({ anchor, limit }) => native.readPage(anchor, limit) };
}

/** The engine's session store and removal. */
export const appleHealthEngine: HealthEngine = {
  storeHealthSession: async (source, json) => activities.storeHealthSession(source, json),
  removeHealthSession: async (source, id) => activities.removeHealthSession(source, id),
};

const native = requireOptionalNativeModule<VeloqHealthWorkoutModule>('VeloqHealth');

/** The native workout read, or null where the module is not built in. */
export const nativeAppleHealth = native ? createAppleHealthPlatform(native) : null;

/** Show the authorisation sheet for the workout types. True when it was answered. */
export async function requestAppleHealthAccess(): Promise<boolean> {
  return (await native?.requestAuthorization()) ?? false;
}
