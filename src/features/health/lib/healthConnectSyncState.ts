import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { HealthSyncResume, HealthSyncState, HealthSyncStore } from './healthConnectSync';
import type { PlatformWellnessStore } from './platformWellness';

const KEY = 'health_connect_sync_state';
const WELLNESS_SINCE_KEY = 'health_connect.wellness_read_from';
const EMPTY: HealthSyncState = { token: null, lastSessionStart: null };

/**
 * The layout a state is saved in. Layout 3 is a session sent with its series
 * apart, which the engine joins and keeps as the original, and with the rides
 * whose route was withheld remembered. A state saved without it reads as no
 * state, so the next read covers the whole history once
 * and each session gains its original.
 */
const LAYOUT = 3;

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
      const state: HealthSyncState = {
        token: typeof parsed.token === 'string' ? parsed.token : null,
        lastSessionStart:
          typeof parsed.lastSessionStart === 'number' ? parsed.lastSessionStart : null,
      };
      if (Array.isArray(parsed.pendingRoutes)) {
        state.pendingRoutes = parsed.pendingRoutes.filter((id) => typeof id === 'string');
      }
      const resume = parsed.resume as Partial<HealthSyncResume> | undefined;
      if (resume && typeof resume.token === 'string') {
        state.resume = {
          token: resume.token,
          fromUnix: typeof resume.fromUnix === 'number' ? resume.fromUnix : null,
        };
        if (typeof resume.pageToken === 'string') state.resume.pageToken = resume.pageToken;
      }
      if (Array.isArray(parsed.seriesGranted)) {
        state.seriesGranted = parsed.seriesGranted.filter((type) => typeof type === 'string');
      }
      return state;
    } catch {
      return EMPTY;
    }
  },
  save: (state) => setSetting(KEY, JSON.stringify({ ...state, layout: LAYOUT })),
};

/** The first day the wellness read has not yet given. */
export const healthConnectWellnessStore: PlatformWellnessStore = {
  load: () => getSetting(WELLNESS_SINCE_KEY),
  save: (day) => setSetting(WELLNESS_SINCE_KEY, day),
};

/**
 * Forget the token, the session start and the wellness day, so the next read
 * covers the whole history.
 */
export const forgetHealthConnectSyncState = async (): Promise<void> => {
  await removeSetting(KEY);
  await removeSetting(WELLNESS_SINCE_KEY);
};
