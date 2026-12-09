import { getSetting, setSetting } from '@/shared/storage';
import type { HealthSyncState, HealthSyncStore } from './healthConnectSync';

const KEY = 'health_connect_sync_state';
const EMPTY: HealthSyncState = { token: null, lastSessionStart: null };

/**
 * The changes token and the last stored session start of the Health Connect
 * read. It is sync state held in the engine's settings, so a library wipe
 * clears it and the next read starts over. A value that does not parse reads as
 * no state, which is a full re-read, never a stuck one.
 */
export const healthConnectSyncSettings: HealthSyncStore = {
  async load() {
    const raw = await getSetting(KEY);
    if (!raw) return EMPTY;
    try {
      const parsed = JSON.parse(raw) as Partial<HealthSyncState>;
      return {
        token: typeof parsed.token === 'string' ? parsed.token : null,
        lastSessionStart:
          typeof parsed.lastSessionStart === 'number' ? parsed.lastSessionStart : null,
      };
    } catch {
      return EMPTY;
    }
  },
  save: (state) => setSetting(KEY, JSON.stringify(state)),
};
