import { veloqAppStorageStats } from './modules';
import type { PlatformAppStorageStats } from './modules';

/**
 * Android's figure for this app, the one its app info screen shows: user data
 * and cache, counted by allocated blocks. Resolves `null` when the build has no
 * such module; rejects when the platform refuses the query.
 */
export async function getPlatformAppStorageStats(): Promise<PlatformAppStorageStats | null> {
  const mod = veloqAppStorageStats();
  return mod ? mod.getAppStorageStats() : null;
}
