import { create } from 'zustand';
import { getSetting, setSetting } from '@/shared/storage';

const STORAGE_KEY = 'veloq-notification-preferences';

export interface NotificationPreferences {
  /** User has explicitly opted in to push notifications */
  enabled: boolean;
  /** User has accepted the privacy notice (required before enabling) */
  privacyAccepted: boolean;
  /** Unregister request failed (e.g. offline) - retry on next app open */
  pendingUnregister: boolean;
  /**
   * The athlete the pending unregister is for. Held here because a sign-out
   * deletes the credential the retry used to read, which left the token
   * registered for ever and the athlete still receiving pushes.
   */
  pendingUnregisterAthleteId: string | null;
  /** Per-category toggles */
  categories: {
    sectionPr: boolean;
    fitnessMilestone: boolean;
  };
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: false,
  privacyAccepted: false,
  pendingUnregister: false,
  pendingUnregisterAthleteId: null,
  categories: {
    sectionPr: true,
    fitnessMilestone: true,
  },
};

interface NotificationPreferencesState extends NotificationPreferences {
  isLoaded: boolean;
  initialise: () => Promise<void>;
  setEnabled: (enabled: boolean) => void;
  acceptPrivacy: () => void;
  setCategoryEnabled: (
    category: keyof NotificationPreferences['categories'],
    enabled: boolean
  ) => void;
  clearPendingUnregister: () => void;
  markPendingUnregister: (athleteId: string) => void;
  disableForApiKey: () => void;
  reset: () => void;
}

/** Whether the signed-in source registers a push token with the server. */
function sessionRegistersToken(): boolean {
  try {
    const { useAuthStore } = require('@/shared/app/AuthStore');
    const { sourceFor } = require('@/shared/app/source');
    const { authMethod, isDemoMode } = useAuthStore.getState();
    return sourceFor({ authMethod, isDemoMode })?.can.remotePush === true;
  } catch {
    return false;
  }
}

function persist(state: NotificationPreferences): void {
  setSetting(STORAGE_KEY, JSON.stringify(state)).catch(() => {});
}

export const useNotificationPreferences = create<NotificationPreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  isLoaded: false,

  initialise: async () => {
    try {
      const stored = await getSetting(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as Partial<NotificationPreferences>;
        const enabled = parsed.enabled ?? false;
        // An earlier release stored `enabled` beside `privacyAccepted` false.
        // The athlete turned notifications on and granted the OS permission, so
        // that answer is the consent and is written back rather than asked for
        // again.
        const carriedConsent = enabled && parsed.privacyAccepted !== true;
        const loaded: NotificationPreferences = {
          enabled,
          privacyAccepted: carriedConsent || (parsed.privacyAccepted ?? false),
          pendingUnregister: parsed.pendingUnregister ?? false,
          pendingUnregisterAthleteId: parsed.pendingUnregisterAthleteId ?? null,
          categories: { ...DEFAULT_PREFERENCES.categories, ...parsed.categories },
        };
        set({ ...loaded, isLoaded: true });
        if (carriedConsent) persist(loaded);
        return;
      }
    } catch {
      // Ignore parse errors
    }
    set({ isLoaded: true });
  },

  setEnabled: (enabled: boolean) => {
    const state = get();
    // Turning it on sends the athlete id and a push token to the server, which
    // is the thing the privacy notice describes, so consent is checked here
    // and not only at the toggle that happens to ask. The home card enabled
    // without ever showing the notice, which is how a device came to hold
    // `enabled` true beside `privacyAccepted` false, a pair no screen can
    // write. Turning it off needs no consent.
    // A session with no remote push sends nothing to the server, so the notice
    // has nothing to disclose there.
    const registers = sessionRegistersToken();
    if (enabled && !state.privacyAccepted && registers) {
      console.warn(
        '[NotificationPreferences] refused to enable: the privacy notice has not been accepted'
      );
      return;
    }
    let athleteId: string | null = null;
    try {
      const { useAuthStore } = require('@/shared/app/AuthStore');
      athleteId = useAuthStore.getState().athleteId ?? null;
    } catch {
      // Push token registration is best-effort
    }

    const updated: NotificationPreferences = {
      enabled,
      privacyAccepted: state.privacyAccepted,
      pendingUnregister: !enabled && registers,
      pendingUnregisterAthleteId: enabled || !registers ? null : athleteId,
      categories: state.categories,
    };
    set({
      enabled,
      pendingUnregister: updated.pendingUnregister,
      pendingUnregisterAthleteId: updated.pendingUnregisterAthleteId,
    });
    persist(updated);

    // Register/unregister push token with server
    if (!athleteId || !registers) return;
    try {
      if (enabled) {
        const {
          registerPushToken,
        } = require('@/features/settings/lib/notifications/pushTokenRegistration');
        registerPushToken(athleteId);
      } else {
        const {
          unregisterPushToken,
        } = require('@/features/settings/lib/notifications/pushTokenRegistration');
        unregisterPushToken(athleteId).then((success: boolean) => {
          if (success) get().clearPendingUnregister();
        });
      }
    } catch {
      // Push token registration is best-effort
    }
  },

  acceptPrivacy: () => {
    const state = get();
    const updated: NotificationPreferences = {
      enabled: state.enabled,
      privacyAccepted: true,
      pendingUnregister: state.pendingUnregister,
      pendingUnregisterAthleteId: state.pendingUnregisterAthleteId,
      categories: state.categories,
    };
    set({ privacyAccepted: true });
    persist(updated);
  },

  setCategoryEnabled: (category, enabled) => {
    const state = get();
    const categories = { ...state.categories, [category]: enabled };
    const updated: NotificationPreferences = {
      enabled: state.enabled,
      privacyAccepted: state.privacyAccepted,
      pendingUnregister: state.pendingUnregister,
      pendingUnregisterAthleteId: state.pendingUnregisterAthleteId,
      categories,
    };
    set({ categories });
    persist(updated);
  },

  clearPendingUnregister: () => {
    const state = getNotificationPreferences();
    set({ pendingUnregister: false, pendingUnregisterAthleteId: null });
    persist({ ...state, pendingUnregister: false, pendingUnregisterAthleteId: null });
  },

  markPendingUnregister: (athleteId: string) => {
    const updated = {
      ...getNotificationPreferences(),
      pendingUnregister: true,
      pendingUnregisterAthleteId: athleteId,
    };
    set({ pendingUnregister: true, pendingUnregisterAthleteId: athleteId });
    persist(updated);
  },

  disableForApiKey: () => {
    const state = getNotificationPreferences();
    if (!state.enabled) return;
    set({ enabled: false });
    persist({ ...state, enabled: false });
  },

  reset: () => {
    const { pendingUnregister, pendingUnregisterAthleteId } = get();
    const updated = { ...DEFAULT_PREFERENCES, pendingUnregister, pendingUnregisterAthleteId };
    set(updated);
    persist(updated);
  },
}));

export function getNotificationPreferences(): NotificationPreferences {
  const state = useNotificationPreferences.getState();
  return {
    enabled: state.enabled,
    privacyAccepted: state.privacyAccepted,
    pendingUnregister: state.pendingUnregister,
    pendingUnregisterAthleteId: state.pendingUnregisterAthleteId,
    categories: state.categories,
  };
}

/**
 * The athlete a pending unregister should be retried for, or null when there
 * is nothing to retry. Prefers the id recorded with the request, since a
 * sign-out between the request and the retry deletes the signed-in one; falls
 * back to it for a request recorded before the id was persisted.
 */
export function resolvePendingUnregisterAthleteId(): string | null {
  const prefs = getNotificationPreferences();
  if (prefs.enabled || !prefs.pendingUnregister) return null;
  if (prefs.pendingUnregisterAthleteId) return prefs.pendingUnregisterAthleteId;
  try {
    const { useAuthStore } = require('@/shared/app/AuthStore');
    return useAuthStore.getState().athleteId ?? null;
  } catch {
    return null;
  }
}

/** Retry a failed unregister request (called on app open) */
export async function retryPendingUnregister(athleteId: string): Promise<void> {
  const {
    unregisterPushToken,
  } = require('@/features/settings/lib/notifications/pushTokenRegistration');
  const success = await unregisterPushToken(athleteId);
  if (success) {
    useNotificationPreferences.getState().clearPendingUnregister();
  }
}

export async function initialiseNotificationPreferences(): Promise<void> {
  await useNotificationPreferences.getState().initialise();
}
