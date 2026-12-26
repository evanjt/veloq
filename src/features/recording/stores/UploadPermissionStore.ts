import { create } from 'zustand';

import { getSetting, setSetting, removeSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import { debug } from '@/shared/debug/debug';
import { heldLevel, heldScopeString, lowerToRead, scopeIncludesWrite } from '@/features/auth/light';

const log = debug.create('UploadPermission');
const STORAGE_KEY = 'veloq-upload-permission';

interface PersistedState {
  hasWritePermission: boolean | null;
  bannerDismissed?: boolean;
  grantedScopes?: string;
}

interface UploadPermissionState {
  needsUpgrade: boolean;
  /** null = unchecked, true = granted, false = denied */
  hasWritePermission: boolean | null;
  /**
   * Whether the persisted answer has been read yet. A cold start into a one-tap
   * record surface can reach the recording screen before it has, and a null
   * `hasWritePermission` then means "not asked yet" rather than "denied": two
   * answers that must not be gated the same way.
   */
  isLoaded: boolean;
  /** User dismissed the permission banner - don't show again until reset */
  bannerDismissed: boolean;
  /** Raw OAuth scope string, e.g. "ACTIVITY:WRITE,WELLNESS:READ" */
  grantedScopes: string | null;
  /**
   * The athlete took the ride in front of them past the missing-scope warning.
   *
   * Session only, never persisted: it belongs to one ride, and the ride ending
   * clears it, saved or discarded, as does write access arriving. A ride
   * recorded this way stays on the device whatever auto-upload says, because
   * the upload it would be queued for cannot succeed.
   */
  recordingWithoutScope: boolean;
  initialise: () => Promise<void>;
  /** Parse OAuth scope string and persist write permission state */
  setFromOAuthScope: (scope: string) => void;
  setNeedsUpgrade: (v: boolean) => void;
  setHasWritePermission: (v: boolean) => void;
  /** A refused write lowers its own category in the stored list, and no other. */
  refuseWrite: (category: string) => void;
  dismissBanner: () => void;
  /** Record the ride anyway, keeping it on the device. */
  continueWithoutScope: () => void;
  /** Forget that, once the ride it belonged to has ended. */
  clearWithoutScope: () => void;
  reset: () => void;
}

type StoredFields = Pick<
  UploadPermissionState,
  'needsUpgrade' | 'hasWritePermission' | 'bannerDismissed' | 'grantedScopes'
>;

function persistPermission(state: StoredFields): Promise<boolean | void> {
  return setSetting(
    STORAGE_KEY,
    JSON.stringify({
      hasWritePermission: state.hasWritePermission,
      bannerDismissed: state.bannerDismissed,
      grantedScopes: state.grantedScopes,
    })
  ).catch(() => false);
}

export const useUploadPermissionStore = create<UploadPermissionState>((set, get) => {
  /** Show a new answer, and the stored one again if the new one cannot be stored. */
  const keep = (change: Partial<UploadPermissionState>): void => {
    const { needsUpgrade, hasWritePermission, bannerDismissed, grantedScopes } = get();
    void showWhileStoring(
      () => set(change),
      () => persistPermission(get()),
      () => set({ needsUpgrade, hasWritePermission, bannerDismissed, grantedScopes })
    );
  };

  return {
    needsUpgrade: false,
    hasWritePermission: null,
    isLoaded: false,
    bannerDismissed: false,
    grantedScopes: null,
    recordingWithoutScope: false,

    initialise: async () => {
      try {
        const stored = await getSetting(STORAGE_KEY);
        if (stored) {
          const parsed: PersistedState = JSON.parse(stored);
          if (typeof parsed.hasWritePermission === 'boolean') {
            set({
              hasWritePermission: parsed.hasWritePermission,
              needsUpgrade: !parsed.hasWritePermission,
              bannerDismissed: parsed.bannerDismissed ?? false,
              grantedScopes: parsed.grantedScopes ?? null,
            });
          }
        }
      } catch {
        // Ignore parse errors
      } finally {
        // On every path, including the throw: a screen that waits for this would
        // otherwise wait forever on a storage read that failed.
        set({ isLoaded: true });
      }
    },

    setFromOAuthScope: (scope: string) => {
      const hasWrite = scopeIncludesWrite(scope);
      log.log(
        `OAuth scope check: ${hasWrite ? 'has' : 'missing'} ACTIVITY:WRITE (scope: ${scope})`
      );
      keep({
        hasWritePermission: hasWrite,
        needsUpgrade: !hasWrite,
        grantedScopes: scope,
        isLoaded: true,
        ...(hasWrite && { recordingWithoutScope: false }),
      });
    },

    setNeedsUpgrade: (v) => set({ needsUpgrade: v }),

    setHasWritePermission: (v) => {
      if (!v) {
        get().refuseWrite('ACTIVITY');
        return;
      }
      const held = get();
      const scopes = heldScopeString(held).replace('ACTIVITY:READ', 'ACTIVITY:WRITE');
      keep({
        hasWritePermission: true,
        needsUpgrade: false,
        grantedScopes: scopes.includes('ACTIVITY:') ? scopes : `${scopes},ACTIVITY:WRITE`,
        isLoaded: true,
        recordingWithoutScope: false,
      });
    },

    refuseWrite: (category) => {
      const scopes = lowerToRead(heldScopeString(get()), category);
      const activityWrite =
        heldLevel({ grantedScopes: scopes, hasWritePermission: null }, 'ACTIVITY') === 'WRITE';
      keep({
        hasWritePermission: activityWrite,
        needsUpgrade: !activityWrite,
        grantedScopes: scopes,
        isLoaded: true,
      });
    },

    dismissBanner: () => {
      keep({ bannerDismissed: true });
    },

    continueWithoutScope: () => set({ recordingWithoutScope: true }),

    clearWithoutScope: () => set({ recordingWithoutScope: false }),

    reset: () => {
      // Unloaded again, not loaded-with-no-answer: a sign-out leaves the next
      // account's scope unknown until it says so.
      set({
        needsUpgrade: false,
        hasWritePermission: null,
        isLoaded: false,
        bannerDismissed: false,
        grantedScopes: null,
        recordingWithoutScope: false,
      });
      removeSetting(STORAGE_KEY).catch(() => {});
    },
  };
});

export async function initialiseUploadPermission(): Promise<void> {
  await useUploadPermissionStore.getState().initialise();
}
