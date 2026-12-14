import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { HealthSyncState, HealthSyncStore } from './healthConnectSync';

const KEY = 'health_connect_sync_state';
const EMPTY: HealthSyncState = { token: null, lastSessionStart: null };

/**
 * The layout a state is saved in. Layout 2 is a session sent with its series
 * apart, which the engine joins and keeps as the original. A state saved
 * without it reads as no state, so the next read covers the whole history once
 * and each session gains its original.
 */
const LAYOUT = 2;

/**
 * The changes token and the last stored session start of the Health Connect
 * read. It is sync state held in the engine's settings, which a wipe keeps, so
 * the wipe forgets it by name and the next read starts over. A value that does not parse reads as
 * no state, which is a full re-read, never a stuck one.
 */
export const healthConnectSyncSettings: HealthSyncStore = {
  async load() {
    const raw = await getSetting(KEY);
    if (!raw) return EMPTY;
    try {
      const parsed = JSON.parse(raw) as Partial<HealthSyncState> & { layout?: number };
      if (parsed.layout !== LAYOUT) return EMPTY;
      return {
        token: typeof parsed.token === 'string' ? parsed.token : null,
        lastSessionStart:
          typeof parsed.lastSessionStart === 'number' ? parsed.lastSessionStart : null,
      };
    } catch {
      return EMPTY;
    }
  },
  save: (state) => setSetting(KEY, JSON.stringify({ ...state, layout: LAYOUT })),
};

/** Forget the token and the session start, so the next read covers the whole history. */
export const forgetHealthConnectSyncState = (): Promise<void> => removeSetting(KEY);
