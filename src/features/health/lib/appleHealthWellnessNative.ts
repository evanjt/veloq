import { FfiSourceKind, fitness } from 'veloqrs';

import { veloqHealth } from '@/shared/native/modules';
import type { VeloqHealthModule } from '@/shared/native/modules';

import type { AppleWellnessEngine, AppleWellnessPlatform } from './appleHealthWellness';

/** The port over the native module, so the read logic holds no native import. */
function createAppleWellnessPlatform(native: VeloqHealthModule): AppleWellnessPlatform {
  return {
    wellnessGranted: () => native.wellnessGranted(),
    readWellness: ({ sinceDate, zones }) => native.readWellness(sinceDate, zones),
    oldestWellness: () => native.oldestWellness(),
  };
}

/** The engine's platform wellness write, which the FitnessManager owns. */
export const appleWellnessEngine: AppleWellnessEngine = {
  upsertHealthPlatformWellness: (days) =>
    fitness.upsertHealthPlatformWellness(FfiSourceKind.AppleHealth, days),
};

const native = veloqHealth();

/** The native wellness read, or null where the module is not built in. */
export const nativeAppleWellness = native ? createAppleWellnessPlatform(native) : null;

/**
 * Show the authorisation sheet for the wellness types. True when the sheet was
 * answered; the store never says which types were allowed.
 */
export async function requestAppleWellnessAccess(): Promise<boolean> {
  return (await native?.requestWellnessAuthorization()) ?? false;
}
