import { create } from 'zustand';
import {
  settings,
  PrSource,
  Preset,
  type NotificationPreferences as StoredNotificationPreferences,
  type NotificationOptions,
  type NotificationTypes,
} from 'veloqrs';
import { getSetting, setSettingThroughEngine } from '@/shared/storage';
import { sportsMoved } from '@/features/settings/lib/notifications/notificationPages';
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
  /**
   * One switch per kind of entry, keyed by the kind's id. The engine owns the
   * kinds, their order and their defaults (`settings.notificationTypes()`).
   */
  categories: NotificationTypes;
  /** What each kind covers: which PRs, which fitness families, how large a change counts. */
  options: NotificationOptions;
  /**
   * The preset the switches were last set from, or `Preset.Custom` once one
   * of them has moved off it. The engine settles it on every write.
   */
  preset: Preset;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: false,
  privacyAccepted: false,
  pendingUnregister: false,
  pendingUnregisterAthleteId: null,
  categories: {
    sectionPr: true,
    fitnessMilestone: true,
    slowerThanUsual: true,
    fasterThanUsual: true,
    newSection: true,
    strengthSession: true,
  },
  options: {
    prSource: PrSource.Both,
    milestoneFamilies: { ftp: true, runPace: true, swimPace: true },
    significance: { fasterPercent: 2, ftpStepWatts: 5, strengthRecordWeeks: 8 },
    prSports: [],
    fasterSports: [],
  },
  preset: Preset.Everything,
};

/** The key each preset is stored under, as the engine writes it in the row. */
const PRESET_KEYS: Record<Preset, string> = {
  [Preset.Everything]: 'everything',
  [Preset.BigNewsOnly]: 'bigNewsOnly',
  [Preset.Custom]: 'custom',
};

/**
 * The row as JSON, with the preset under its stored key. The mirror holds the
 * same shape the engine writes, so a start with no engine reads it back.
 */
function mirrorOf(state: NotificationPreferences | StoredNotificationPreferences): string {
  return JSON.stringify({ ...state, preset: PRESET_KEYS[state.preset] });
}

/** The preset a row names, or the one the switches imply when it names none. */
function presetOf(stored: unknown, categories: NotificationTypes): Preset {
  for (const preset of [Preset.Everything, Preset.BigNewsOnly, Preset.Custom]) {
    if (stored === PRESET_KEYS[preset]) return preset;
  }
  const allOn = Object.values(DEFAULT_PREFERENCES.categories).every(Boolean);
  const categoriesAreDefault = (Object.keys(categories) as (keyof NotificationTypes)[]).every(
    (kind) => categories[kind] === DEFAULT_PREFERENCES.categories[kind]
  );
  return allOn && categoriesAreDefault ? Preset.Everything : Preset.Custom;
}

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
 * The choices as the engine read them. The engine names the per-kind switches
 * `types`, which the row stores as `categories`.
 */
function copyOptions(options: NotificationOptions): NotificationOptions {
  return {
    prSource: options.prSource,
    milestoneFamilies: { ...options.milestoneFamilies },
    significance: { ...options.significance },
    prSports: [...options.prSports],
    fasterSports: [...options.fasterSports],
  };
}

function fromEngine(stored: StoredNotificationPreferences): NotificationPreferences {
  return {
    enabled: stored.enabled,
    privacyAccepted: stored.privacyAccepted,
    pendingUnregister: stored.pendingUnregister,
    pendingUnregisterAthleteId: stored.pendingUnregisterAthleteId ?? null,
    categories: { ...stored.types },
    options: copyOptions(stored.options),
    preset: stored.preset,
  };
}

function toEngine(state: NotificationPreferences): StoredNotificationPreferences {
  const choices: StoredNotificationPreferences = {
    enabled: state.enabled,
    privacyAccepted: state.privacyAccepted,
    pendingUnregister: state.pendingUnregister,
    types: { ...state.categories },
    options: copyOptions(state.options),
    preset: state.preset,
  };
  if (state.pendingUnregisterAthleteId !== null) {
    choices.pendingUnregisterAthleteId = state.pendingUnregisterAthleteId;
  }
  return choices;
}

/**
 * Reads a preferences row the engine did not, which is the AsyncStorage copy a
 * start with no engine open reads, filling every field a row from an earlier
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
    options: {
      prSource: parsed.options?.prSource ?? DEFAULT_PREFERENCES.options.prSource,
      milestoneFamilies: {
        ...DEFAULT_PREFERENCES.options.milestoneFamilies,
        ...parsed.options?.milestoneFamilies,
      },
      significance: {
        ...DEFAULT_PREFERENCES.options.significance,
        ...parsed.options?.significance,
      },
      prSports: [...(parsed.options?.prSports ?? [])],
      fasterSports: [...(parsed.options?.fasterSports ?? [])],
    },
    preset: presetOf(parsed.preset, { ...DEFAULT_PREFERENCES.categories, ...parsed.categories }),
  };
}

/**
 * Set the switches a preset names through the engine, and mirror the row it
 * answers. Null when the engine is not open or refused the write.
 */
function applyPresetThroughEngine(preset: Preset): NotificationPreferences | null {
  let stored: StoredNotificationPreferences | null;
  try {
    stored = settings.applyNotificationPreset(preset);
  } catch {
    return null;
  }
  if (!stored) return null;
  const next = fromEngine(stored);
  void setSettingThroughEngine(STORAGE_KEY, mirrorOf(next), () => mirrorOf(next));
  return next;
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
  setOptions: (options: NotificationOptions) => void;
  applyPreset: (preset: Preset) => void;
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

/**
 * Store the choices through the engine, which settles the row, and mirror the
 * row for a start with no engine. False when the engine refused it.
 */
function persist(state: NotificationPreferences): Promise<boolean> {
  return setSettingThroughEngine(STORAGE_KEY, mirrorOf(state), () => {
    const stored = settings.setNotificationPreferences(toEngine(state));
    return stored ? mirrorOf(fromEngine(stored)) : null;
  }).catch(() => false);
}

/**
 * The stored choices: the engine's read when it is open and holds the row,
 * otherwise the copy the settings reader finds, and null when neither holds
 * one. `raw` is the row as found, when it was not the engine that read it.
 */
async function readStored(): Promise<{
  loaded: NotificationPreferences | null;
  raw: string | null;
}> {
  const read = settings.getNotificationPreferences();
  if (read) return { loaded: fromEngine(read), raw: null };
  const raw = await getSetting(STORAGE_KEY);
  return { loaded: parseNotificationPreferences(raw), raw };
}

export const useNotificationPreferences = create<NotificationPreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  isLoaded: false,

  initialise: async () => {
    try {
      const { loaded, raw } = await readStored();
      if (loaded) {
        set({ ...loaded, isLoaded: true });
        // An earlier release stored `enabled` beside `privacyAccepted` false.
        // The athlete turned notifications on and granted the OS permission, so
        // that answer is the consent and is written back rather than asked for
        // again. The engine's read carries it on every read.
        if (consentWasCarried(raw)) void persist(loaded);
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
      options: state.options,
      preset: state.preset,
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
      options: state.options,
      preset: state.preset,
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
    // A switch that moves is off the preset it was set from. The engine settles
    // the same on the write, and a refused write restores the earlier preset.
    const preset = Preset.Custom;
    const updated: NotificationPreferences = {
      enabled: state.enabled,
      privacyAccepted: state.privacyAccepted,
      pendingUnregister: state.pendingUnregister,
      pendingUnregisterAthleteId: state.pendingUnregisterAthleteId,
      categories,
      options: state.options,
      preset,
    };
    void showWhileStoring(
      () => set({ categories, preset }),
      () => persist(updated),
      () => set({ categories: state.categories, preset: state.preset })
    );
  },

  setOptions: (options) => {
    const state = get();
    // A sport family switched on or off is a switch moved, as a kind is. The engine settles the
    // same on the write.
    const preset = sportsMoved(state.options, options) ? Preset.Custom : state.preset;
    const updated: NotificationPreferences = {
      ...getNotificationPreferences(),
      options,
      preset,
    };
    void showWhileStoring(
      () => set({ options, preset }),
      () => persist(updated),
      () => set({ options: state.options, preset: state.preset })
    );
  },

  applyPreset: (preset) => {
    // The engine sets the switches the preset names and answers the row it
    // stored, so the switches shown are the ones it holds.
    const next = applyPresetThroughEngine(preset);
    if (next) set(next);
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
    options: state.options,
    preset: state.preset,
  };
}

/**
 * The athlete a pending unregister should be retried for, or null when there
 * is nothing to retry. Prefers the id recorded with the request, since a
 * sign-out between the request and the retry deletes the signed-in one; falls
 * back to it for a request recorded before the id was persisted. A session
 * that registers the token for that same athlete with notifications on wants
 * it registered, so a request left from before it is not retried.
 */
export function resolvePendingUnregisterAthleteId(): string | null {
  const prefs = getNotificationPreferences();
  if (!prefs.pendingUnregister) return null;
  let session: string | null = null;
  try {
    const { useAuthStore } = require('@/shared/app/AuthStore');
    session = useAuthStore.getState().athleteId ?? null;
  } catch {
    session = null;
  }
  const pendingFor = prefs.pendingUnregisterAthleteId ?? session;
  if (!pendingFor) return null;
  if (prefs.enabled && session === pendingFor && sessionRegistersToken()) return null;
  return pendingFor;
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
