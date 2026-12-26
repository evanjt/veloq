import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';

import {
  FfiDisconnectApp_Tags,
  FfiSourceAdd,
  FfiSourceKind,
  FfiSourceScheme,
  settings,
  sync,
} from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import {
  rememberIntervalsLibrary,
  rememberStoredActivityCount,
} from '@/shared/storage/libraryMirror';
import { DEMO_ATHLETE_ID, sourceFor, type AuthMethod } from '@/shared/app/source';
import { canNotify } from '@/shared/app/source/sessionNotify';
import {
  garminAthleteId,
  isGarminAthleteId,
  resolveStoredSession,
  type StoredLibrary,
} from '@/shared/app/storedSession';
import { seedDemoEngine } from '@/shared/app/seedDemoEngine';
import { lifecycle } from '@/shared/app/lifecycleSteps';
import { settleInstall } from '@/shared/app/freshInstall';
import {
  forgetFilesSession,
  readFilesSession,
  rememberFilesSession,
} from '@/shared/storage/filesSession';
import {
  SHARED_KEYCHAIN_OPTIONS,
  GARMIN_KEY_STORAGE_KEY,
  deleteCredential,
  readCredentialsWithMigration,
  secureStoreIo,
} from './credentialKeychain';

const API_KEY_STORAGE_KEY = 'intervals_api_key';
const ATHLETE_ID_STORAGE_KEY = 'intervals_athlete_id';
const ACCESS_TOKEN_STORAGE_KEY = 'intervals_access_token';
// Whose the stored API key is. The key outlives a rejected session so the
// re-entry can offer it back, and this says who it may be offered to.
const API_KEY_ATHLETE_STORAGE_KEY = 'intervals_api_key_athlete_id';

// The login screen runs with the engine closed and reads this mirror for how
// much library a destructive path would destroy, so every way out to that
// screen refreshes it while the engine is still open.
async function mirrorLibraryCount(): Promise<void> {
  try {
    const stats = getEngine()?.getStats();
    if (!stats) return;
    await rememberStoredActivityCount(stats.libraryCount, stats.holdsAthleteData);
    const sources = settings.getLibrarySources();
    if (sources) {
      await rememberIntervalsLibrary(sources.some((s) => s.kind === FfiSourceKind.Intervals));
    }
  } catch {
    // The last mirror stands, as at launch.
  }
}

/**
 * Holds the ride the outgoing session leaves behind. Awaited before the session
 * is cleared, so whoever reads the signed-in owner from the store still sees it.
 */
async function holdOutgoingRecording(): Promise<void> {
  await lifecycle.session.holdOutgoing.run();
}

/** The upload permission belongs to the session, so a session that ends drops it. */
function resetUploadPermission(): void {
  lifecycle.session.resetUploadPermission.runNow();
}

/** A key held for a sign-in still in flight goes with the session it was for. */
async function clearPendingSignIn(): Promise<void> {
  await lifecycle.session.clearPendingSignIn.run();
}

/**
 * An athlete signed in: stop auto-uploading every ride that is not theirs
 * before the upload schedule can send one. A forced sign-out holds the queue
 * rather than demoting it, so whoever signs in next can meet rides that are
 * not theirs; theirs keep their place.
 */
async function holdIncomingAthletesQueue(athleteId: string): Promise<void> {
  await lifecycle.session.holdIncoming.run(athleteId);
}

/**
 * Validates that a credential is non-null and non-empty after trimming.
 * Empty strings and whitespace-only strings are invalid.
 */
function isValidCredential(credential: string | null): credential is string {
  return credential !== null && credential.trim().length > 0;
}

export { DEMO_ATHLETE_ID, type AuthMethod } from '@/shared/app/source';

/**
 * Hand the current credential to the Rust sync service, the single owner of
 * outbound intervals.icu auth. This is the only place the store's `apiKey`
 * method name is translated to the engine's `api_key`.
 *
 * Safe to call before the engine exists: the delegate no-ops until
 * `initWithPath` has run, and the layout init effect calls this again once it
 * has. A credential the engine cannot use is cleared rather than left stale.
 * A Garmin-only session and demo hold no intervals.icu credential, so both
 * clear it. The engine's Garmin key is a separate credential and is not
 * touched here.
 */
/**
 * A library that cannot announce rides, locally or by push, has nothing for a
 * carried-over switch to do, so it goes off. A Garmin source keeps it: its
 * pull posts on the device with no token. Call it after the session's
 * credential has been pushed, so the library answers for the new session.
 */
function disablePushForSession(): void {
  const { authMethod, isDemoMode } = useAuthStore.getState();
  if (canNotify(sourceFor({ authMethod, isDemoMode }))) return;
  lifecycle.session.disablePush.runNow();
}

export function pushCredentialsToEngine(): void {
  const { apiKey, accessToken, athleteId, authMethod } = getStoredCredentials();

  recordSessionSource();
  if (athleteId && authMethod === 'oauth' && isValidCredential(accessToken)) {
    sync.setSyncCredentials('oauth', accessToken, athleteId);
    return;
  }
  if (athleteId && authMethod === 'apiKey' && isValidCredential(apiKey)) {
    sync.setSyncCredentials('api_key', apiKey, athleteId);
    return;
  }
  // A library with no account is in use, not signed out, and says so.
  if (authMethod === 'files' || authMethod === 'garmin') {
    sync.setSyncCredentials('none', '', '');
    return;
  }
  sync.clearSyncCredentials();
}

/**
 * Takes the credential out of the sync service and leaves the store's own copy
 * alone, so a session end can stop the engine starting work before the wipe
 * while the push release still reads the credential from the store. With no
 * credential the engine refuses every start. The engine also puts the
 * backfill cap back; a failed wipe restored by `pushCredentialsToEngine` does
 * not lift it again.
 */
export function dropEngineCredential(): void {
  sync.clearSyncCredentials();
}

/**
 * Says once that another account's rides stayed when this one took the source.
 * A notice, not a question: nothing was deleted and nothing waits on the answer.
 */
export function announceReplacedAccount(
  added: FfiSourceAdd | undefined,
  source: 'intervals' | 'garmin' = 'intervals'
): void {
  if (!added || !FfiSourceAdd.Replaced.instanceOf(added)) return;
  const { inform } = require('@/shared/ui/dialog');
  const { i18n } = require('@/i18n');
  const count = added.inner.ridesKept;
  if (source === 'garmin') {
    inform({
      title: i18n.t('alerts.accountReplacedTitle', {
        defaultValue: 'Library kept from another account',
      }),
      message: i18n.t('alerts.garminAccountReplacedMessage', {
        count,
        defaultValue_one:
          'This library kept {{count}} activity from the other Garmin account. It stays on this phone and is no longer updated from Garmin. You can delete the library under Settings.',
        defaultValue_other:
          'This library kept {{count}} activities from the other Garmin account. They stay on this phone and are no longer updated from Garmin. You can delete the library under Settings.',
      }),
    });
    return;
  }
  inform({
    title: i18n.t('alerts.accountReplacedTitle', {
      defaultValue: 'Library kept from another account',
    }),
    message: i18n.t('alerts.accountReplacedMessage', {
      count,
      defaultValue_one:
        'This library kept {{count}} activity from the other account. It stays on this phone and is no longer updated from intervals.icu. You can delete the library under Settings.',
      defaultValue_other:
        'This library kept {{count}} activities from the other account. They stay on this phone and are no longer updated from intervals.icu. You can delete the library under Settings.',
    }),
  });
}

/**
 * Connect the session's own source in the library: the intervals.icu account
 * with how it signs in, or the Garmin account a Garmin-only sign-in named. A
 * files library and demo have no account to connect, and the engine lists the
 * files and recorded rides it stores on its own. Safe before the engine opens:
 * nothing is written, and the open pushes the credentials again.
 */
export function recordSessionSource(): void {
  const { athleteId, authMethod } = getStoredCredentials();
  if (!athleteId) return;
  try {
    if (authMethod === 'oauth' || authMethod === 'apiKey') {
      const scheme = authMethod === 'oauth' ? FfiSourceScheme.Oauth : FfiSourceScheme.ApiKey;
      announceReplacedAccount(
        settings.addLibrarySource(FfiSourceKind.Intervals, scheme, athleteId)
      );
    } else if (authMethod === 'garmin' && isGarminAthleteId(athleteId)) {
      const accountId = athleteId.slice(garminAthleteId('').length);
      settings.addLibrarySource(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey, accountId);
    }
  } catch {
    // The engine is closed; the open pushes the credentials again.
  }
}

/** The source a session signs in through, or null for files, demo and a signed-out store. */
function sessionSourceKind(authMethod: AuthMethod | null): FfiSourceKind | null {
  if (authMethod === 'oauth' || authMethod === 'apiKey') return FfiSourceKind.Intervals;
  if (authMethod === 'garmin') return FfiSourceKind.Garmin;
  return null;
}

/**
 * The session's own source and the library's other connected sources, or null
 * when the session has no source of its own or the engine is closed.
 */
function readSessionSources(
  authMethod: AuthMethod | null
): { own: FfiSourceKind; others: FfiSourceKind[] } | null {
  const own = sessionSourceKind(authMethod);
  if (!own) return null;
  const library = readStoredLibrary();
  if (!library) return null;
  return { own, others: library.connected.filter((kind) => kind !== own) };
}

/**
 * The source signing out of the current session removes, and the connected ones
 * that then keep the athlete in the app. With no others the sign-out ends at
 * the login screen. Null for a files library, demo and a signed-out store,
 * whose sign-out removes no source.
 */
export function signOutSources(): { own: FfiSourceKind; others: FfiSourceKind[] } | null {
  const { authMethod } = useAuthStore.getState();
  const own = sessionSourceKind(authMethod);
  return own && (readSessionSources(authMethod) ?? { own, others: [] });
}

/** The sources the open library lists as connected, or null while the engine is closed. */
function readStoredLibrary(): StoredLibrary | null {
  try {
    const sources = settings.getLibrarySources();
    if (!sources) return null;
    const connected = sources.filter((source) => source.enabled).map((source) => source.kind);
    return { connected };
  } catch {
    return null;
  }
}

async function readGarminKey(): Promise<string | null> {
  const { values } = await readCredentialsWithMigration(secureStoreIo, [GARMIN_KEY_STORAGE_KEY]);
  return isValidCredential(values[0]) ? values[0].trim() : null;
}

/**
 * Unregister this device's push token for the signed-in athlete, whether
 * notifications are on or an earlier unregister is still pending.
 *
 * Runs while the credential can still prove the athlete, and the request reads
 * it before its first await. Only an OAuth token can prove the athlete, so an
 * API-key session has nothing to release. A rejected credential
 * (`credentialRejected`) is not sent, since the server would refuse it, and the
 * install's release key goes alone. When the request does not land (offline, a
 * timeout, a refusal) it is recorded for the launch retry, which proves the row
 * with the release key once the credential is gone. A sign-out
 * (`credentialEnds`) on an install that holds no release key has nothing to
 * retry with, so it clears the request rather than recording it and tells the
 * athlete once that this device may keep receiving notifications until the
 * server's token expires. A wipe turns notifications off, so it releases the
 * token first.
 */
export async function releasePushRegistration(
  options: { credentialEnds?: boolean; credentialRejected?: boolean } = {}
): Promise<void> {
  try {
    const { athleteId, authMethod } = useAuthStore.getState();
    if (!athleteId || !sourceFor({ authMethod })?.can.remotePush) return;
    await lifecycle.session.releasePush.run({ athleteId, ...options });
  } catch {
    // Push token cleanup is best-effort
  }
}

/**
 * The stored API key, but only for the athlete whose library is on the device.
 *
 * A rejected key stays in the keychain so the login form can offer it back,
 * which is only safe while the two identities agree. On a device handed to
 * someone else, or one whose library has been wiped, they do not, and the
 * answer is null.
 */
export async function readApiKeyForAthlete(athleteId: string | null): Promise<string | null> {
  if (!isValidCredential(athleteId)) return null;

  const { values } = await readCredentialsWithMigration(secureStoreIo, [
    API_KEY_STORAGE_KEY,
    API_KEY_ATHLETE_STORAGE_KEY,
  ]);
  const [apiKey, owner] = values;

  if (!isValidCredential(apiKey) || owner !== athleteId) return null;
  return apiKey;
}

/**
 * Why the session ended. One signal, a 401, but two credentials, so the
 * wording splits on which one the server rejected: an athlete who pasted a
 * key needs to hear about that key, not about a token they never saw.
 * Neither reason claims an expiry or a revocation. intervals.icu issues one
 * live token per athlete per app, so a second device signing in takes this
 * one's credential, and that 401 is indistinguishable from either at the
 * server. Claiming one would be telling the athlete something it never said.
 */
export type SessionExpiredReason = 'signed_out' | 'key_rejected' | null;

interface AuthState {
  apiKey: string | null;
  accessToken: string | null;
  athleteId: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  hideDemoBanner: boolean;
  authMethod: AuthMethod;
  /** Set when a 401 ends the session, whichever credential carried it */
  sessionExpired: SessionExpiredReason;
  /**
   * The athlete whose session the 401 ended, which the login screen names and
   * offers the kept key back to. Null when nothing names them.
   */
  expiredAthleteId: string | null;

  // Actions
  initialise: () => Promise<void>;
  setCredentials: (apiKey: string, athleteId: string) => Promise<void>;
  setOAuthCredentials: (accessToken: string, athleteId: string) => Promise<void>;
  /**
   * Sign in with a Garmin Personal key alone. `accountId` is the id Garmin
   * keeps for the account, and names the library as `garmin:<id>`.
   */
  setGarminCredentials: (key: string, accountId: string) => Promise<void>;
  clearCredentials: () => Promise<void>;
  enterDemoMode: () => void;
  exitDemoMode: () => Promise<void>;
  /**
   * Keep a library filled from activity files alone: no account, no credential,
   * no athlete id. The library is opened and left as it is, and nothing syncs.
   */
  enterFilesMode: () => void;
  /** Leave the files source for the sign-in screen. The library stays. */
  exitFilesMode: () => Promise<void>;
  setHideDemoBanner: (hide: boolean) => void;
  /**
   * Read the library's sources once the engine is open and settle the session
   * on them: a library kept with no intervals.icu credential is the Garmin
   * session when it lists a Garmin source and the key is kept.
   */
  settleWithLibrary: () => Promise<void>;
  /**
   * Remove one source from the library: its credential goes, its row in the
   * engine is marked removed, and every row it brought stays. The session lives
   * on whatever the library still has. Throws when the engine is not open.
   */
  /**
   * Remove a source. `endRemoteAccess` also asks intervals.icu to end Veloq's
   * access, which only the athlete's explicit disconnect of intervals.icu
   * passes: a sign-out must not end the access other phones hold.
   * `remoteAccessEnded` is false only when that call was made and failed.
   */
  removeSource: (
    kind: FfiSourceKind,
    options?: { endRemoteAccess?: boolean }
  ) => Promise<{ remoteAccessEnded: boolean }>;
  /**
   * Sign out of the session's own source. A library that holds another source
   * stays open on it: the session's source is removed and the session settles on
   * what is left. Otherwise the session ends, and the source's row is disabled
   * so no row reads as connected with no credential behind it.
   */
  signOut: () => Promise<void>;
  /** Called when a 401 ends the session - clears the rejected credential */
  handleSessionExpired: () => Promise<void>;
  /** Clear the session expired state (e.g., after user acknowledges) */
  clearSessionExpired: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  apiKey: null,
  accessToken: null,
  athleteId: null,
  isLoading: true,
  isAuthenticated: false,
  isDemoMode: false,
  hideDemoBanner: false,
  authMethod: null,
  sessionExpired: null,
  expiredAthleteId: null,

  initialise: async () => {
    try {
      // A reinstall finds the last install's secrets in the keychain, so they
      // go before anything reads them.
      await settleInstall();
      // Read the three separately: a rejection on one is not an answer about
      // the other two, and it is worth one more try before it is taken as one.
      const { values, failedKeys, migratedKeys } = await readCredentialsWithMigration(
        secureStoreIo,
        [
          API_KEY_STORAGE_KEY,
          ATHLETE_ID_STORAGE_KEY,
          ACCESS_TOKEN_STORAGE_KEY,
          API_KEY_ATHLETE_STORAGE_KEY,
          GARMIN_KEY_STORAGE_KEY,
        ]
      );
      const [apiKey, athleteId, accessToken, apiKeyAthleteId, garminKey] = values;
      if (failedKeys.length > 0 && __DEV__) {
        console.warn(`[AuthStore] Keychain would not read: ${failedKeys.join(', ')}`);
      }
      if (migratedKeys.length > 0 && __DEV__) {
        console.warn(`[AuthStore] Keychain moved to the shared group: ${migratedKeys.join(', ')}`);
      }

      // OAuth takes priority over an API key, and a Garmin key alone is a
      // session only with the library identity its sign-in wrote. A library
      // filled from files is a session only where no credential makes one, and
      // the launch that has a credential reads nothing else.
      const stored = { apiKey, accessToken, athleteId, garminKey };
      let { authMethod, isAuthenticated } = resolveStoredSession(stored);
      if (!isAuthenticated && (await readFilesSession())) {
        ({ authMethod, isAuthenticated } = resolveStoredSession({ ...stored, filesSource: true }));
      }

      const keyRejected =
        !isAuthenticated &&
        isValidCredential(apiKey) &&
        isValidCredential(apiKeyAthleteId) &&
        !failedKeys.includes(ATHLETE_ID_STORAGE_KEY);
      set({
        apiKey: isValidCredential(apiKey) ? apiKey.trim() : null,
        accessToken: isValidCredential(accessToken) ? accessToken.trim() : null,
        athleteId: isValidCredential(athleteId) ? athleteId.trim() : null,
        isAuthenticated,
        isLoading: false,
        isDemoMode: false,
        authMethod,
        // Only `handleSessionExpired` leaves a key and its owner with no
        // athlete id. A read of that id that failed leaves the same shape, and
        // says nothing about the key.
        sessionExpired: keyRejected ? 'key_rejected' : null,
        expiredAthleteId: keyRejected && apiKeyAthleteId ? apiKeyAthleteId.trim() : null,
      });
      pushCredentialsToEngine();
    } catch {
      set({
        isLoading: false,
        isAuthenticated: false,
        isDemoMode: false,
        authMethod: null,
      });
    }
  },

  setCredentials: async (apiKey: string, athleteId: string) => {
    // Trim and validate credentials
    const trimmedApiKey = apiKey?.trim() ?? '';
    const trimmedAthleteId = athleteId?.trim() ?? '';

    if (!isValidCredential(trimmedApiKey) || !isValidCredential(trimmedAthleteId)) {
      if (__DEV__) {
        console.warn('[AuthStore] Invalid credentials - empty or whitespace only');
      }
      return;
    }

    // A key carries no notifications, so the registration an OAuth session
    // made is released while its token can still prove the athlete.
    if (get().authMethod === 'oauth') await releasePushRegistration();

    await Promise.all([
      SecureStore.setItemAsync(API_KEY_STORAGE_KEY, trimmedApiKey, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      SecureStore.setItemAsync(ATHLETE_ID_STORAGE_KEY, trimmedAthleteId, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      SecureStore.setItemAsync(API_KEY_ATHLETE_STORAGE_KEY, trimmedAthleteId, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      // Clear OAuth token when using API key auth
      deleteCredential(secureStoreIo, ACCESS_TOKEN_STORAGE_KEY),
    ]);

    await clearPendingSignIn();
    await forgetFilesSession();
    await mirrorLibraryCount();

    set({
      apiKey: trimmedApiKey,
      accessToken: null,
      athleteId: trimmedAthleteId,
      isAuthenticated: true,
      isDemoMode: false,
      authMethod: 'apiKey',
    });
    pushCredentialsToEngine();
    disablePushForSession();
  },

  setOAuthCredentials: async (accessToken: string, athleteId: string) => {
    // Trim and validate credentials
    const trimmedAccessToken = accessToken?.trim() ?? '';
    const trimmedAthleteId = athleteId?.trim() ?? '';

    if (!isValidCredential(trimmedAccessToken) || !isValidCredential(trimmedAthleteId)) {
      if (__DEV__) {
        console.warn('[AuthStore] Invalid OAuth credentials - empty or whitespace only');
      }
      return;
    }

    await Promise.all([
      SecureStore.setItemAsync(ACCESS_TOKEN_STORAGE_KEY, trimmedAccessToken, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      SecureStore.setItemAsync(ATHLETE_ID_STORAGE_KEY, trimmedAthleteId, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      // Clear API key when using OAuth
      deleteCredential(secureStoreIo, API_KEY_STORAGE_KEY),
      deleteCredential(secureStoreIo, API_KEY_ATHLETE_STORAGE_KEY),
    ]);

    await clearPendingSignIn();
    await forgetFilesSession();

    set({
      accessToken: trimmedAccessToken,
      apiKey: null,
      athleteId: trimmedAthleteId,
      isAuthenticated: true,
      isDemoMode: false,
      authMethod: 'oauth',
    });
    pushCredentialsToEngine();

    // If the user previously opted into push notifications (e.g. restored a
    // backup or logged back in after a logout), re-register the push token so
    // the worker knows where to deliver webhook-driven notifications for this
    // athlete. Fire-and-forget - OAuth login must not block on push setup.
    try {
      lifecycle.session.registerPush.runNow(trimmedAthleteId);
    } catch {
      // Push token registration is best-effort
    }
  },

  setGarminCredentials: async (key: string, accountId: string) => {
    const trimmedKey = key?.trim() ?? '';
    const trimmedAccountId = accountId?.trim() ?? '';
    if (!isValidCredential(trimmedKey) || !isValidCredential(trimmedAccountId)) {
      if (__DEV__) {
        console.warn('[AuthStore] Invalid Garmin credentials - empty or whitespace only');
      }
      return;
    }
    const athleteId = garminAthleteId(trimmedAccountId);

    await Promise.all([
      SecureStore.setItemAsync(GARMIN_KEY_STORAGE_KEY, trimmedKey, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      SecureStore.setItemAsync(ATHLETE_ID_STORAGE_KEY, athleteId, {
        ...SHARED_KEYCHAIN_OPTIONS,
      }),
      // No intervals.icu credential belongs to this session.
      deleteCredential(secureStoreIo, API_KEY_STORAGE_KEY),
      deleteCredential(secureStoreIo, API_KEY_ATHLETE_STORAGE_KEY),
      deleteCredential(secureStoreIo, ACCESS_TOKEN_STORAGE_KEY),
    ]);

    await clearPendingSignIn();
    await forgetFilesSession();

    set({
      apiKey: null,
      accessToken: null,
      athleteId,
      isAuthenticated: true,
      isDemoMode: false,
      authMethod: 'garmin',
      sessionExpired: null,
    });
    pushCredentialsToEngine();
    disablePushForSession();
  },

  clearCredentials: async () => {
    const endsGarminSession = get().authMethod === 'garmin';
    await holdOutgoingRecording();
    await releasePushRegistration({ credentialEnds: true });

    await Promise.all([
      deleteCredential(secureStoreIo, API_KEY_STORAGE_KEY),
      deleteCredential(secureStoreIo, API_KEY_ATHLETE_STORAGE_KEY),
      deleteCredential(secureStoreIo, ATHLETE_ID_STORAGE_KEY),
      deleteCredential(secureStoreIo, ACCESS_TOKEN_STORAGE_KEY),
    ]);

    // The Garmin key is a connector on an intervals.icu account and survives
    // that account's sign-out. It is the session itself when it was the way in,
    // and signing out of that session disconnects Garmin.
    if (endsGarminSession) {
      try {
        await lifecycle.session.disconnectGarmin.run();
      } catch (error) {
        // The identity is already gone, so a key that could not be removed signs nobody in.
        if (__DEV__) console.warn(`[AuthStore] Garmin could not be disconnected: ${String(error)}`);
      }
    }

    await clearPendingSignIn();
    await forgetFilesSession();
    // The login screen reads the count from this mirror after a relaunch, and
    // the engine is closed by then. The launch wrote it before the first sync
    // stored anything, so it is refreshed here while the engine is still open.
    await mirrorLibraryCount();

    set({
      apiKey: null,
      accessToken: null,
      athleteId: null,
      isAuthenticated: false,
      isDemoMode: false,
      authMethod: null,
    });
    pushCredentialsToEngine();
  },

  enterDemoMode: () => {
    set({
      athleteId: DEMO_ATHLETE_ID,
      isAuthenticated: true,
      isDemoMode: true,
      authMethod: 'demo',
    });
    // Demo mode has no upstream credential, so the engine must hold none.
    pushCredentialsToEngine();
    disablePushForSession();
    // The engine usually does not exist yet on first entry; the layout init
    // effect seeds again once it does.
    seedDemoEngine();
    // Demo launches skip the held import, so it would wait through the demo
    // and restore into whichever athlete signs in after it.
    lifecycle.session.discardHeldImport.run().catch(() => {});
  },

  exitDemoMode: async () => {
    await holdOutgoingRecording();
    set({
      athleteId: null,
      isAuthenticated: false,
      isDemoMode: false,
      hideDemoBanner: false,
      authMethod: null,
    });
    pushCredentialsToEngine();
  },

  enterFilesMode: () => {
    // A session holding an intervals.icu credential ends through the sign-out,
    // which deletes it. Starting files mode over it would leave it in SecureStore.
    const { authMethod } = get();
    if (authMethod === 'oauth' || authMethod === 'apiKey') return;
    set({
      athleteId: null,
      isAuthenticated: true,
      isDemoMode: false,
      authMethod: 'files',
      sessionExpired: null,
    });
    // A files library holds no upstream credential, so the engine must hold none.
    pushCredentialsToEngine();
    disablePushForSession();
    void rememberFilesSession();
  },

  exitFilesMode: async () => {
    // A session holding an intervals.icu credential is signed out through
    // clearCredentials, which deletes the credential and releases the push
    // registration. Only a session with no credential reaches the files flag.
    const { authMethod } = get();
    if (authMethod === 'oauth' || authMethod === 'apiKey') {
      await get().clearCredentials();
      return;
    }
    await holdOutgoingRecording();
    await forgetFilesSession();
    await mirrorLibraryCount();
    set({
      athleteId: null,
      isAuthenticated: false,
      isDemoMode: false,
      authMethod: null,
    });
    pushCredentialsToEngine();
  },

  setHideDemoBanner: (hide: boolean) => {
    set({ hideDemoBanner: hide });
  },

  settleWithLibrary: async () => {
    const { isAuthenticated, isDemoMode, authMethod, apiKey, accessToken, athleteId } = get();
    // An intervals.icu credential decides before any source, so only a kept
    // library has anything to settle.
    if (!isAuthenticated || isDemoMode || authMethod !== 'files') return;
    const library = readStoredLibrary();
    if (!library) return;
    const garminKey = await readGarminKey();
    const session = resolveStoredSession(
      { apiKey, accessToken, athleteId, garminKey, filesSource: true },
      library
    );
    if (session.authMethod !== authMethod) set(session);
  },

  removeSource: async (kind: FfiSourceKind, options = {}) => {
    const library = readStoredLibrary();
    if (!library) throw new Error('The library is not open');
    let remoteAccessEnded = true;
    if (kind === FfiSourceKind.Intervals) {
      // Released first, while the credential can still prove the athlete.
      await releasePushRegistration({ credentialEnds: true });
      if (options.endRemoteAccess) {
        // The removal completes whatever this answers.
        try {
          const answer = await settings.disconnectIntervalsApp();
          remoteAccessEnded = answer.tag !== FfiDisconnectApp_Tags.Failed;
        } catch {
          remoteAccessEnded = false;
        }
      }
    }
    // The engine stops the source and forgets the credential it holds in the
    // same step that disables the row, so no run starts on a removed source
    // while the keychain entries below are still being deleted.
    if (kind === FfiSourceKind.AppleHealth) {
      await lifecycle.session.removeAppleHealth.run();
    } else if (kind === FfiSourceKind.HealthConnect) {
      await lifecycle.session.removeHealthConnect.run();
    } else {
      await settings.removeLibrarySource(kind);
    }
    if (kind === FfiSourceKind.Intervals) {
      // The account stays on the removed row, which names where the rides came from.
      await Promise.all([
        deleteCredential(secureStoreIo, API_KEY_STORAGE_KEY),
        deleteCredential(secureStoreIo, API_KEY_ATHLETE_STORAGE_KEY),
        deleteCredential(secureStoreIo, ACCESS_TOKEN_STORAGE_KEY),
      ]);
      resetUploadPermission();
    }
    if (kind === FfiSourceKind.Garmin) {
      await lifecycle.session.disconnectGarmin.run();
    }

    const remaining = readStoredLibrary() ?? {
      connected: library.connected.filter((connected) => connected !== kind),
    };
    const { apiKey, accessToken, athleteId } = get();
    const stored = {
      apiKey: kind === FfiSourceKind.Intervals ? null : apiKey,
      accessToken: kind === FfiSourceKind.Intervals ? null : accessToken,
      athleteId,
      garminKey: await readGarminKey(),
    };
    const session = resolveStoredSession(stored, remaining);
    // A session no intervals.icu credential makes opens at the next launch on
    // the athlete's choice to keep the library.
    if (session.authMethod !== 'oauth' && session.authMethod !== 'apiKey') {
      await rememberFilesSession();
    }
    set({ apiKey: stored.apiKey, accessToken: stored.accessToken, ...session });
    pushCredentialsToEngine();
    return { remoteAccessEnded };
  },

  signOut: async () => {
    const sources = readSessionSources(get().authMethod);
    if (sources && sources.others.length > 0) {
      await holdOutgoingRecording();
      await get().removeSource(sources.own);
      return;
    }
    if (sources) {
      try {
        await settings.removeLibrarySource(sources.own);
      } catch {
        // The engine closed; the credentials go below and the row is read again at the next open.
      }
    }
    await get().clearCredentials();
  },

  handleSessionExpired: async () => {
    const { authMethod, athleteId: currentAthleteId } = get();
    if (authMethod !== 'oauth' && authMethod !== 'apiKey') {
      return;
    }
    await holdOutgoingRecording();
    const reason: SessionExpiredReason = authMethod === 'apiKey' ? 'key_rejected' : 'signed_out';

    await releasePushRegistration({ credentialRejected: true });

    // A library another source also feeds keeps its session. The rejected
    // source keeps its enabled row, with the error the engine's run stamped on
    // it, and loses only its credential, so the row reads as needing a sign-in.
    // That row is where it signs in again: Add a source does not list an
    // enabled source. Removing the row would read as something the athlete did.
    const library = readStoredLibrary();
    if (library && library.connected.some((connected) => connected !== FfiSourceKind.Intervals)) {
      await deleteCredential(
        secureStoreIo,
        authMethod === 'apiKey' ? API_KEY_STORAGE_KEY : ACCESS_TOKEN_STORAGE_KEY
      );
      const session = resolveStoredSession(
        {
          apiKey: null,
          accessToken: null,
          athleteId: get().athleteId,
          garminKey: await readGarminKey(),
        },
        library
      );
      if (session.authMethod !== 'oauth' && session.authMethod !== 'apiKey') {
        await rememberFilesSession();
      }
      resetUploadPermission();
      set({ apiKey: null, accessToken: null, ...session });
      pushCredentialsToEngine();
      return;
    }

    // The stored API key survives, because the login form has one field and
    // the re-entry prefills it from here. The athlete id goes with the token, or
    // `initialise()` reads the pair back and signs the rejected key straight
    // in again. Only an explicit sign-out deletes the key itself.
    await Promise.all([
      deleteCredential(secureStoreIo, ACCESS_TOKEN_STORAGE_KEY),
      deleteCredential(secureStoreIo, ATHLETE_ID_STORAGE_KEY),
    ]);

    resetUploadPermission();
    await mirrorLibraryCount();

    set({
      apiKey: null,
      accessToken: null,
      athleteId: null,
      isAuthenticated: false,
      authMethod: null,
      sessionExpired: reason,
      expiredAthleteId: currentAthleteId,
    });
    pushCredentialsToEngine();
  },

  clearSessionExpired: () => {
    set({ sessionExpired: null, expiredAthleteId: null });
  },
}));

// Every way an athlete arrives sets `athleteId`: launch reading the keychain,
// either sign-in, demo mode. Held on the change rather than in each, so a new
// way in cannot skip it. It runs inside the store's own write, so a failure
// is logged and never reaches the sign-in that made it.
useAuthStore.subscribe((state, previous) => {
  if (!state.athleteId || state.athleteId === previous.athleteId) return;
  holdIncomingAthletesQueue(state.athleteId).catch((err: unknown) => {
    if (__DEV__) {
      console.warn(`[AuthStore] Could not hold another athlete's recordings: ${String(err)}`);
    }
  });
});

// Helper to get credentials for API client (synchronous access)
export function getStoredCredentials(): {
  apiKey: string | null;
  accessToken: string | null;
  athleteId: string | null;
  authMethod: AuthMethod;
} {
  const state = useAuthStore.getState();
  return {
    apiKey: state.apiKey,
    accessToken: state.accessToken,
    athleteId: state.athleteId,
    authMethod: state.authMethod,
  };
}

// A headless start runs no React tree, so the layout effect that calls
// `initialise()` never fires and every synchronous credential read returns
// null. The background task reaches the engine before anything has hydrated,
// so it asks for the credential here instead of assuming somebody else has.
// The promise is shared because two rungs of the task can arrive at once, and
// `isLoading` settling to false is what stops a signed-out or failed read from
// going back to SecureStore on every call.
let hydrating: Promise<void> | null = null;

export function ensureCredentialsHydrated(): Promise<void> {
  if (!useAuthStore.getState().isLoading) return Promise.resolve();
  if (!hydrating) {
    hydrating = useAuthStore
      .getState()
      .initialise()
      .finally(() => {
        hydrating = null;
      });
  }
  return hydrating;
}

/**
 * Whether the demo banner is on screen. The banner offers Sign in while it is, so a
 * screen that would offer its own Sign in checks this first.
 */
export function selectDemoBannerShown(state: { isDemoMode: boolean; hideDemoBanner: boolean }) {
  return state.isDemoMode && !state.hideDemoBanner;
}
