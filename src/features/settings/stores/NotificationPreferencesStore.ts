import { create } from 'zustand';
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';

/** The settings row the preferences are stored under. */
export const NOTIFICATION_PREFERENCES_KEY = 'veloq-notification-preferences';
const STORAGE_KEY = NOTIFICATION_PREFERENCES_KEY;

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

function storedObject(raw: string | null): Partial<NotificationPreferences> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object'
      ? (parsed as Partial<NotificationPreferences>)
      : null;
  } catch {
    return null;
  }
}

/** Whether a stored row is the old `enabled` beside `privacyAccepted` false. */
function consentWasCarried(raw: string | null): boolean {
  const parsed = storedObject(raw);
  return parsed !== null && (parsed.enabled ?? false) && parsed.privacyAccepted !== true;
}

/**
 * Reads the stored preferences row, filling every field a row from an earlier
 * release or a backup lacks. An earlier release stored `enabled` beside
 * `privacyAccepted` false; the athlete turned notifications on and granted the
 * OS permission, so that answer is the consent. Null when there is no row or it
 * is not an object.
 */
export function parseNotificationPreferences(raw: string | null): NotificationPreferences | null {
  const parsed = storedObject(raw);
  if (parsed === null) return null;
  const enabled = parsed.enabled ?? false;
  return {
    enabled,
    privacyAccepted:
      (enabled && parsed.privacyAccepted !== true) || (parsed.privacyAccepted ?? false),
    pendingUnregister: parsed.pendingUnregister ?? false,
    pendingUnregisterAthleteId: parsed.pendingUnregisterAthleteId ?? null,
    categories: { ...DEFAULT_PREFERENCES.categories, ...parsed.categories },
  };
}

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
    const { registersToken } = require('@/shared/app/source/sessionNotify');
    const { authMethod, isDemoMode } = useAuthStore.getState();
    return registersToken(sourceFor({ authMethod, isDemoMode }));
  } catch {
    return false;
  }
}

function persist(state: NotificationPreferences): Promise<boolean | void> {
  return setSetting(STORAGE_KEY, JSON.stringify(state)).catch(() => false);
}

export const useNotificationPreferences = create<NotificationPreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  isLoaded: false,

  initialise: async () => {
    try {
      const stored = await getSetting(STORAGE_KEY);
      const loaded = parseNotificationPreferences(stored);
      if (loaded) {
        set({ ...loaded, isLoaded: true });
        // An earlier release stored `enabled` beside `privacyAccepted` false.
        // The athlete turned notifications on and granted the OS permission, so
        // that answer is the consent and is written back rather than asked for
        // again.
        if (consentWasCarried(stored)) void persist(loaded);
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
    /** Register or unregister the push token with the server. */
    const sync = (on: boolean) => {
      if (!athleteId || !registers) return;
      try {
        if (on) {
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
    };

    const { pendingUnregister, pendingUnregisterAthleteId } = state;
    void showWhileStoring(
      () =>
        set({
          enabled,
          pendingUnregister: updated.pendingUnregister,
          pendingUnregisterAthleteId: updated.pendingUnregisterAthleteId,
        }),
      () => persist(updated),
      () => {
        set({ enabled: state.enabled, pendingUnregister, pendingUnregisterAthleteId });
        // The server follows the stored choice too.
        if (state.enabled !== enabled) sync(state.enabled);
      }
    );
    sync(enabled);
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
    void showWhileStoring(
      () => set({ privacyAccepted: true }),
      () => persist(updated),
      () => set({ privacyAccepted: state.privacyAccepted })
    );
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
    void showWhileStoring(
      () => set({ categories }),
      () => persist(updated),
      () => set({ categories: state.categories })
    );
  },

  clearPendingUnregister: () => {
    const state = getNotificationPreferences();
    set({ pendingUnregister: false, pendingUnregisterAthleteId: null });
    void persist({ ...state, pendingUnregister: false, pendingUnregisterAthleteId: null });
  },

  markPendingUnregister: (athleteId: string) => {
    const updated = {
      ...getNotificationPreferences(),
      pendingUnregister: true,
      pendingUnregisterAthleteId: athleteId,
    };
    set({ pendingUnregister: true, pendingUnregisterAthleteId: athleteId });
    void persist(updated);
  },

  disableForApiKey: () => {
    const state = getNotificationPreferences();
    if (!state.enabled) return;
    set({ enabled: false });
    void persist({ ...state, enabled: false });
  },

  reset: () => {
    const { pendingUnregister, pendingUnregisterAthleteId } = get();
    const updated = { ...DEFAULT_PREFERENCES, pendingUnregister, pendingUnregisterAthleteId };
    set(updated);
    void persist(updated);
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
