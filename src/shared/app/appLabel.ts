/**
 * The name an installed app shows in the launcher, read from its package id. Only Android has
 * a call from an id to a name. Elsewhere, and for an app the phone will not name, it answers null.
 */
import { requireOptionalNativeModule } from 'expo';

interface VeloqHealthModule {
  /** The launcher label of an installed package, or null when it is not visible here. */
  getApplicationLabel(packageName: string): string | null;
}

const VeloqHealth = requireOptionalNativeModule<VeloqHealthModule>('VeloqHealth');

export function readAppLabel(packageName: string): string | null {
  try {
    const label = VeloqHealth?.getApplicationLabel?.(packageName)?.trim();
    return label ? label : null;
  } catch {
    return null;
  }
}
