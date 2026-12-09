import { requireOptionalNativeModule } from 'expo-modules-core';
import { fitness } from 'veloqrs';

import type {
  AppleWellnessEngine,
  AppleWellnessPlatform,
  AppleWellnessRead,
} from './appleHealthWellness';

/** The wellness calls of the native `VeloqHealth` module. */
interface VeloqHealthWellnessModule {
  requestWellnessAuthorization(): Promise<boolean>;
  wellnessGranted(): Promise<boolean>;
  readWellness(sinceDate: string | null): Promise<AppleWellnessRead>;
}

/** The port over the native module, so the read logic holds no native import. */
function createAppleWellnessPlatform(native: VeloqHealthWellnessModule): AppleWellnessPlatform {
  return {
    wellnessGranted: () => native.wellnessGranted(),
    readWellness: ({ sinceDate }) => native.readWellness(sinceDate),
  };
}

/** The engine's platform wellness write, which the FitnessManager owns. */
export const appleWellnessEngine: AppleWellnessEngine = {
  upsertHealthPlatformWellness: (days) => fitness.upsertHealthPlatformWellness(days),
};

const native = requireOptionalNativeModule<VeloqHealthWellnessModule>('VeloqHealth');

/** The native wellness read, or null where the module is not built in. */
export const nativeAppleWellness = native ? createAppleWellnessPlatform(native) : null;

/**
 * Show the authorisation sheet for the wellness types. True when the sheet was
 * answered; the store never says which types were allowed.
 */
export async function requestAppleWellnessAccess(): Promise<boolean> {
  return (await native?.requestWellnessAuthorization()) ?? false;
}
