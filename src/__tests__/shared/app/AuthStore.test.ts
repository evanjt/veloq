import '@/composition/lifecycleRegistrations';
import { Alert } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { waitFor, renderHook } from '@testing-library/react-native';
import {
  useAuthStore,
  getStoredCredentials,
  DEMO_ATHLETE_ID,
  ensureCredentialsHydrated,
  recordSessionSource,
} from '@/shared/app/AuthStore';
import { getEngine } from '@/shared/native/engine';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { unregisterPushToken } from '@/features/settings/lib/notifications/pushTokenRegistration';
import { holdRecordingOnSignOut } from '@/features/recording/lib/holdRecordingOnSignOut';
import {
  FfiAvailability,
  FfiDataKind,
  FfiDisconnectApp_Tags,
  type FfiLibraryState,
  FfiSourceAdd,
  FfiSourceKind,
  FfiSourceRun,
  FfiSourceState,
  FfiSourceScheme,
  settings,
  type FfiLibrarySourceEntry,
} from 'veloqrs';
import { GARMIN_KEY_STORAGE_KEY } from '@/shared/app/credentialKeychain';
import { forgetFilesSession, readFilesSession } from '@/shared/storage/filesSession';
import { readStoredActivityCountMirror, rememberStoredActivityCount } from '@/shared/storage';
import { guarded, HealthReadCancelled, runHealthRead } from '@/features/health/lib/healthReadGate';
import { holdRecordingsOfOtherAthletes } from '@/features/recording/lib/storage/recordingLibrary';
import { useCanRecord } from '@/features/recording/hooks/useCanRecord';
import { useInitRecordingEffect } from '@/features/recording/hooks/useInitRecordingEffect';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { initialiseI18n } from '@/i18n';

const mockPostNotice = jest.fn();
jest.mock('@/features/settings/lib/notifications/panelNotice', () => ({
  postPanelNotice: (...args: unknown[]) => mockPostNotice(...args),
}));
jest.mock('@/features/recording/lib/holdRecordingOnSignOut', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/holdRecordingOnSignOut',
    [
      () => ({
        holdRecordingOnSignOut: jest.fn(async () => undefined),
      }),
      () => jest.requireActual('@/features/recording/lib/holdRecordingOnSignOut'),
    ]
  )
);

// The library's own id is not the account id, and a sign-out hands the hold
// the library's id, which is what a recording is stamped with.
jest.mock('@/features/recording/lib/recordingOwner', () => ({
  recordingOwnerId: () => 'lib-9',
  ownLibraryId: () => 'lib-9',
  useRecordingOwner: () => 'lib-9',
  connectedIntervalsAccount: () => null,
}));

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn(() => null);
      return {
        getEngine,
        isEngineReady: () => (mockReadyFollowsEngine ? getEngine() != null : true),
      };
    },
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
  ])
);

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => ({
        registerPushToken: jest.fn(async () => true),
        unregisterPushToken: jest.fn(async () => true),
      }),
      () => jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        sync: {
          setSyncCredentials: (...args: unknown[]) => mockSync.setSyncCredentials(...args),
          clearSyncCredentials: () => mockSync.clearSyncCredentials(),
        },
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/features/recording/lib/storage/recordingLibrary', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/lib/storage/recordingLibrary',
    [
      () => ({
        holdRecordingsOfOtherAthletes: jest.fn(async () => undefined),
      }),
      () => jest.requireActual('@/features/recording/lib/storage/recordingLibrary'),
    ]
  )
);

jest.mock('@/features/settings/lib/garmin/garminConnector', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/garmin/garminConnector',
    [
      () => jest.requireActual('@/features/settings/lib/garmin/garminConnector'),
      () => ({
        disconnectGarmin: () => mockDisconnect(),
      }),
    ],
    1
  )
);

jest.mock('@/features/recording', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording',
    [
      () => jest.requireActual('@/features/recording'),
      () => ({
        holdRecordingOnSignOut: jest.fn(async () => {}),
        holdRecordingsOfOtherAthletes: jest.fn(async () => {}),
        useUploadPermissionStore: { getState: () => ({ reset: jest.fn() }) },
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/light', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/light',
    [
      () => jest.requireActual('@/features/recording/light'),
      () => ({
        ...jest.requireActual('@/features/recording/light'),
        useUploadPermissionStore: { getState: () => ({ reset: jest.fn() }) },
      }),
    ],
    1
  )
);

jest.mock('@/features/auth/lib/pendingSignIn', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/auth/lib/pendingSignIn',
    [
      () => jest.requireActual('@/features/auth/lib/pendingSignIn'),
      () => ({
        clearPendingApiKey: jest.fn(async () => {}),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/NotificationPreferencesStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/NotificationPreferencesStore',
    [
      () => jest.requireActual('@/features/settings/stores/NotificationPreferencesStore'),
      () => ({
        getNotificationPreferences: () => ({ enabled: false }),
        resolvePendingUnregisterAthleteId: () => null,
        useNotificationPreferences: { getState: () => ({ disableForApiKey: jest.fn() }) },
      }),
    ],
    1
  )
);

let mockReadyFollowsEngine = false;

const mockGetItemAsync = SecureStore.getItemAsync as jest.MockedFunction<
  typeof SecureStore.getItemAsync
>;

const mockSetItemAsync = SecureStore.setItemAsync as jest.MockedFunction<
  typeof SecureStore.setItemAsync
>;

const mockDeleteItemAsync = SecureStore.deleteItemAsync as jest.MockedFunction<
  typeof SecureStore.deleteItemAsync
>;

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const API_KEY_STORAGE_KEY = 'intervals_api_key';

const ATHLETE_ID_STORAGE_KEY = 'intervals_athlete_id';

const ACCESS_TOKEN_STORAGE_KEY = 'intervals_access_token';

const API_KEY_ATHLETE_STORAGE_KEY = 'intervals_api_key_athlete_id';

const unhydrated = () =>
  useAuthStore.setState({
    apiKey: null,
    accessToken: null,
    athleteId: null,
    isLoading: true,
    isAuthenticated: false,
    isDemoMode: false,
    hideDemoBanner: false,
    authMethod: null,
    sessionExpired: null,
  });

const mockSync = { setSyncCredentials: jest.fn(), clearSyncCredentials: jest.fn() };

let library: FfiLibrarySourceEntry[] | undefined;

function source(kind: FfiSourceKind, scheme?: FfiSourceScheme): FfiLibrarySourceEntry {
  const entry: FfiLibrarySourceEntry = {
    kind,
    enabled: true,
    state: FfiSourceState.Connected,
    addedAt: 1_765_000_000,
    needsAccess: false,
    run: FfiSourceRun.Idle.new(),
  };
  return scheme === undefined ? entry : { ...entry, scheme };
}

function keychain(values: Record<string, string>) {
  mockGetItemAsync.mockImplementation(async (key: string) => values[key] ?? null);
}

function deletedKeys(): string[] {
  return [...new Set(mockDeleteItemAsync.mock.calls.map(([key]) => key))].sort();
}

const mockHold = jest.mocked(holdRecordingsOfOtherAthletes);

const mockEngine = { setSyncCredentials: jest.fn(), clearSyncCredentials: jest.fn() };

const mockDisconnect = jest.fn(async () => {});

const keychainGarminOnlySession = new Map<string, string>();

afterAll(settleVariants);

describe('authStore', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/holdRecordingOnSignOut', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('veloqrs', 0);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 0);
    useVariant('@/features/settings/lib/garmin/garminConnector', 0);
    useVariant('@/features/recording', 0);
    useVariant('@/features/recording/light', 0);
    useVariant('@/features/auth/lib/pendingSignIn', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('authStore', () => {
    beforeAll(() => {
      useVariant('@/features/recording/lib/holdRecordingOnSignOut', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
      useVariant('veloqrs', 0);
      useVariant('@/features/recording/lib/storage/recordingLibrary', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    // The engine reads as ready throughout, except where a block has it follow `getEngine`.

    // Get mock functions with proper typing

    // Storage keys (must match AuthStore.ts)

    /**
     * AuthStore Tests
     *
     * Tests the authentication state management including:
     * - Credential persistence (SecureStore)
     * - OAuth vs API Key authentication modes
     * - Demo mode transitions
     * - Session expiry handling
     * - State consistency across operations
     */

    beforeEach(() => {
      mockReadyFollowsEngine = false;
    });

    describe('AuthStore', () => {
      beforeEach(() => {
        // Reset store to initial state
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: null,
          isLoading: true,
          isAuthenticated: false,
          isDemoMode: false,
          hideDemoBanner: false,
          authMethod: null,
          sessionExpired: null,
        });

        // Clear all mocks
        jest.clearAllMocks();
        useNotificationPreferences.setState({ enabled: false, privacyAccepted: false });
      });

      it('holds the ride of the library before explicit sign-out clears the session', async () => {
        useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, authMethod: 'oauth' });
        await useAuthStore.getState().clearCredentials();
        expect(holdRecordingOnSignOut).toHaveBeenCalledWith('lib-9');
      });

      it('holds the ride of the library before a rejected credential clears the session', async () => {
        useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, authMethod: 'oauth' });
        await useAuthStore.getState().handleSessionExpired();
        expect(holdRecordingOnSignOut).toHaveBeenCalledWith('lib-9');
      });

      describe('initialise()', () => {
        // An install that has run before leaves its marker, as every launch does.
        beforeEach(async () => {
          await AsyncStorage.clear();
          await AsyncStorage.setItem('install_marker', '1');
        });
        it('restores the rejected-key notice after relaunch without signing in', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return 'rejected-key';
            if (key === API_KEY_ATHLETE_STORAGE_KEY) return 'i12345';
            return null;
          });
          await useAuthStore.getState().initialise();
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
          expect(useAuthStore.getState().sessionExpired).toBe('key_rejected');
        });
        it('does not call a key refused when the athlete id would not read', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return 'good-key';
            if (key === API_KEY_ATHLETE_STORAGE_KEY) return 'i12345';
            if (key === ATHLETE_ID_STORAGE_KEY) throw new Error('keychain locked');
            return null;
          });
          await useAuthStore.getState().initialise();
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
          expect(useAuthStore.getState().sessionExpired).toBeNull();
        });
        it('loads API key credentials from SecureStore', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return 'test-api-key';
            if (key === ATHLETE_ID_STORAGE_KEY) return 'i12345';
            if (key === ACCESS_TOKEN_STORAGE_KEY) return null;
            return null;
          });

          await useAuthStore.getState().initialise();

          const state = useAuthStore.getState();
          expect(state.apiKey).toBe('test-api-key');
          expect(state.athleteId).toBe('i12345');
          expect(state.accessToken).toBeNull();
          expect(state.isAuthenticated).toBe(true);
          expect(state.authMethod).toBe('apiKey');
          expect(state.isLoading).toBe(false);
        });

        it('loads OAuth credentials from SecureStore', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return null;
            if (key === ATHLETE_ID_STORAGE_KEY) return 'i67890';
            if (key === ACCESS_TOKEN_STORAGE_KEY) return 'oauth-token-xyz';
            return null;
          });

          await useAuthStore.getState().initialise();

          const state = useAuthStore.getState();
          expect(state.accessToken).toBe('oauth-token-xyz');
          expect(state.athleteId).toBe('i67890');
          expect(state.apiKey).toBeNull();
          expect(state.isAuthenticated).toBe(true);
          expect(state.authMethod).toBe('oauth');
        });

        it('prioritizes OAuth over API key when both exist', async () => {
          // Edge case: both credentials exist (shouldn't happen, but test the priority)
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return 'api-key-123';
            if (key === ATHLETE_ID_STORAGE_KEY) return 'i99999';
            if (key === ACCESS_TOKEN_STORAGE_KEY) return 'oauth-token-456';
            return null;
          });

          await useAuthStore.getState().initialise();

          const state = useAuthStore.getState();
          expect(state.authMethod).toBe('oauth');
          expect(state.isAuthenticated).toBe(true);
        });

        describe('after the app was deleted and installed again', () => {
          const signedIn: Record<string, string> = {
            [API_KEY_STORAGE_KEY]: 'test-api-key',
            [ATHLETE_ID_STORAGE_KEY]: 'i12345',
            [GARMIN_KEY_STORAGE_KEY]: 'garmin-key',
            'veloq-webdav-password': 'secret',
            veloq_backup_key: 'backup-key',
          };
          const sessionKeys = [
            API_KEY_STORAGE_KEY,
            ATHLETE_ID_STORAGE_KEY,
            GARMIN_KEY_STORAGE_KEY,
            'veloq-webdav-password',
          ];

          beforeEach(async () => {
            await AsyncStorage.clear();
            const held = { ...signedIn };
            keychain(held);
            mockDeleteItemAsync.mockImplementation(async (key: string) => {
              delete held[key];
            });
            jest.mocked(FileSystem.getInfoAsync).mockClear();
          });

          it('opens signed out and deletes the secrets when the sandbox is empty', async () => {
            await useAuthStore.getState().initialise();
            expect(useAuthStore.getState().isAuthenticated).toBe(false);
            expect(deletedKeys()).toEqual(expect.arrayContaining(sessionKeys));
            expect(deletedKeys()).not.toContain('veloq_backup_key');
          });

          it('writes the marker, so the next launch stays signed in', async () => {
            await useAuthStore.getState().initialise();
            expect(await AsyncStorage.getItem('install_marker')).not.toBeNull();
            mockDeleteItemAsync.mockClear();
            await useAuthStore.getState().initialise();
            expect(deletedKeys()).toEqual([]);
          });

          it('stays signed in when stored settings exist but no marker', async () => {
            await AsyncStorage.setItem('some_setting', 'x');
            await useAuthStore.getState().initialise();
            expect(useAuthStore.getState().isAuthenticated).toBe(true);
            expect(deletedKeys()).toEqual([]);
          });

          it('stays signed in when a library file exists but no marker', async () => {
            jest
              .mocked(FileSystem.getInfoAsync)
              .mockImplementation(
                async (uri: string) =>
                  ({ exists: uri.endsWith('routes.db'), isDirectory: false, uri }) as never
              );
            await useAuthStore.getState().initialise();
            expect(useAuthStore.getState().isAuthenticated).toBe(true);
            expect(deletedKeys()).toEqual([]);
          });

          it('stays signed in when the sandbox would not read', async () => {
            jest.spyOn(AsyncStorage, 'getAllKeys').mockRejectedValueOnce(new Error('locked'));
            await useAuthStore.getState().initialise();
            expect(useAuthStore.getState().isAuthenticated).toBe(true);
            expect(deletedKeys()).toEqual([]);
          });

          it('stays signed in when the library file would not read', async () => {
            jest.mocked(FileSystem.getInfoAsync).mockRejectedValueOnce(new Error('locked'));
            await useAuthStore.getState().initialise();
            expect(useAuthStore.getState().isAuthenticated).toBe(true);
            expect(deletedKeys()).toEqual([]);
          });
        });

        it('sets unauthenticated state when no credentials found', async () => {
          mockGetItemAsync.mockResolvedValue(null);

          await useAuthStore.getState().initialise();

          const state = useAuthStore.getState();
          expect(state.isAuthenticated).toBe(false);
          expect(state.authMethod).toBeNull();
          expect(state.isLoading).toBe(false);
        });
      });

      /**
       * Scenario: a launch that finds no usable credential. Demo data left by a
       * force quit is discarded by the athlete-id comparison in the root layout,
       * so the store has no reason to wipe the database, and every signed-out
       * launch takes this path.
       *
       * Expected behaviour: initialise never calls clear() on the engine.
       */
      describe('initialise() and the database', () => {
        const clear = jest.fn();
        const setSyncCredentials = jest.fn();
        const clearSyncCredentials = jest.fn();

        beforeEach(() => {
          mockGetEngine.mockReturnValue({
            clear,
            setSyncCredentials,
            clearSyncCredentials,
          } as unknown as ReturnType<typeof getEngine>);
        });

        afterEach(() => {
          mockGetEngine.mockReset();
        });

        it('keeps the database when no credentials are stored', async () => {
          mockGetItemAsync.mockResolvedValue(null);

          await useAuthStore.getState().initialise();

          expect(clear).not.toHaveBeenCalled();
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
        });

        it('keeps the database when the stored credentials are whitespace only', async () => {
          mockGetItemAsync.mockResolvedValue('   ');

          await useAuthStore.getState().initialise();

          expect(clear).not.toHaveBeenCalled();
        });

        it('keeps the database when an athlete id is stored without a credential', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === ATHLETE_ID_STORAGE_KEY) return 'i12345';
            return null;
          });

          await useAuthStore.getState().initialise();

          expect(clear).not.toHaveBeenCalled();
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
        });

        it('keeps the database across repeated credential-free launches', async () => {
          mockGetItemAsync.mockResolvedValue(null);

          await useAuthStore.getState().initialise();
          await useAuthStore.getState().initialise();

          expect(clear).not.toHaveBeenCalled();
        });

        it('keeps the database when SecureStore throws', async () => {
          mockGetItemAsync.mockRejectedValue(new Error('keychain unavailable'));

          await useAuthStore.getState().initialise();

          expect(clear).not.toHaveBeenCalled();
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
        });
      });

      describe('setCredentials() - API Key Auth', () => {
        it('releases the push registration of an OAuth session before its token is replaced', async () => {
          useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
          useAuthStore.setState({
            accessToken: 'tok',
            athleteId: 'i12345',
            authMethod: 'oauth',
            isAuthenticated: true,
          });
          mockDeleteItemAsync.mockClear();
          let tokenGoneAtRelease: boolean | null = null;
          jest.mocked(unregisterPushToken).mockImplementationOnce(async () => {
            tokenGoneAtRelease = mockDeleteItemAsync.mock.calls.some(
              ([key]) => key === ACCESS_TOKEN_STORAGE_KEY
            );
            return true;
          });

          await useAuthStore.getState().setCredentials('key', 'i12345');

          expect(unregisterPushToken).toHaveBeenCalledWith('i12345');
          expect(tokenGoneAtRelease).toBe(false);
        });
        it('does not release push when the outgoing session is already an API key', async () => {
          useAuthStore.setState({ apiKey: 'old', athleteId: 'i12345', authMethod: 'apiKey' });
          jest.mocked(unregisterPushToken).mockClear();
          await useAuthStore.getState().setCredentials('key', 'i12345');
          expect(unregisterPushToken).not.toHaveBeenCalled();
        });
        it('turns off a carried-over push preference for an API-key athlete', async () => {
          useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
          await useAuthStore.getState().setCredentials('key', 'i12345');
          expect(useNotificationPreferences.getState().enabled).toBe(false);
        });
        it('setCredentials with whitespace-only apiKey does not set isAuthenticated', async () => {
          await useAuthStore.getState().setCredentials('   ', 'i12345');
          expect(useAuthStore.getState().isAuthenticated).toBe(false);
        });

        it('setCredentials trims surrounding whitespace from valid credentials', async () => {
          await useAuthStore.getState().setCredentials('  my-key  ', '  i99999  ');
          const state = useAuthStore.getState();
          expect(state.isAuthenticated).toBe(true);
          expect(state.apiKey).toBe('my-key');
          expect(state.athleteId).toBe('i99999');
        });
      });

      describe('setOAuthCredentials()', () => {
        it('clears API key when setting OAuth credentials', async () => {
          useAuthStore.setState({
            apiKey: 'old-api-key',
            authMethod: 'apiKey',
          });

          await useAuthStore.getState().setOAuthCredentials('new-oauth-token', 'i66666');

          expect(mockDeleteItemAsync).toHaveBeenCalledWith(API_KEY_STORAGE_KEY, expect.anything());
          expect(useAuthStore.getState().apiKey).toBeNull();
        });
      });

      describe('clearCredentials()', () => {
        it('clears the pending unregister when sign-out cannot send it', async () => {
          jest.mocked(unregisterPushToken).mockResolvedValueOnce(false);
          useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
          useAuthStore.setState({ authMethod: 'oauth', athleteId: 'i12345', accessToken: 'token' });
          await useAuthStore.getState().clearCredentials();
          const prefs = useNotificationPreferences.getState();
          expect(prefs.pendingUnregister).toBe(false);
          expect(prefs.pendingUnregisterAthleteId).toBeNull();
        });
        it('waits for the OAuth unregister before deleting the credential', async () => {
          let finish: (success: boolean) => void = () => {};
          jest.mocked(unregisterPushToken).mockImplementationOnce(
            () =>
              new Promise<boolean>((resolve) => {
                finish = resolve;
              })
          );
          useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
          useAuthStore.setState({ authMethod: 'oauth', athleteId: 'i12345', accessToken: 'token' });
          const clearing = useAuthStore.getState().clearCredentials();
          await waitFor(() => expect(unregisterPushToken).toHaveBeenCalledWith('i12345'));
          expect(mockDeleteItemAsync).not.toHaveBeenCalled();
          finish(true);
          await clearing;
          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ACCESS_TOKEN_STORAGE_KEY,
            expect.anything()
          );
        });
        it('records no unregister for an API-key athlete, who has no token to prove it', async () => {
          jest.mocked(unregisterPushToken).mockResolvedValue(false);
          useNotificationPreferences.setState({
            enabled: true,
            privacyAccepted: true,
            pendingUnregister: false,
            pendingUnregisterAthleteId: null,
          });
          useAuthStore.setState({ authMethod: 'apiKey', athleteId: 'i12345', apiKey: 'key' });
          await useAuthStore.getState().clearCredentials();
          expect(useNotificationPreferences.getState().pendingUnregister).toBe(false);
          expect(unregisterPushToken).not.toHaveBeenCalled();
          jest.mocked(unregisterPushToken).mockResolvedValue(true);
        });
        it('deletes all credentials from SecureStore', async () => {
          useAuthStore.setState({
            apiKey: 'some-key',
            accessToken: 'some-token',
            athleteId: 'i12345',
            isAuthenticated: true,
          });

          await useAuthStore.getState().clearCredentials();

          expect(mockDeleteItemAsync).toHaveBeenCalledWith(API_KEY_STORAGE_KEY, expect.anything());
          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ATHLETE_ID_STORAGE_KEY,
            expect.anything()
          );
          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ACCESS_TOKEN_STORAGE_KEY,
            expect.anything()
          );
        });

        it('resets all auth state', async () => {
          useAuthStore.setState({
            apiKey: 'key',
            accessToken: 'token',
            athleteId: 'id',
            isAuthenticated: true,
            isDemoMode: true,
            authMethod: 'oauth',
          });

          await useAuthStore.getState().clearCredentials();

          const state = useAuthStore.getState();
          expect(state.apiKey).toBeNull();
          expect(state.accessToken).toBeNull();
          expect(state.athleteId).toBeNull();
          expect(state.isAuthenticated).toBe(false);
          expect(state.isDemoMode).toBe(false);
          expect(state.authMethod).toBeNull();
        });

        /**
         * Scenario: a first sync fills the library in the session that then signs
         * out. The launch wrote the count mirror as 0 before that sync, and the
         * sign-out never refreshed it, so the login screen read the library as
         * empty after a relaunch and Try Demo wiped it without asking.
         *
         * Expected behaviour: the sign-out writes the count the engine still holds.
         */
        it('refreshes the library count mirror from the open engine on sign-out', async () => {
          await rememberStoredActivityCount(0);
          mockGetEngine.mockReturnValue({
            getStats: () => ({ activityCount: 780, libraryCount: 800 }),
          } as unknown as ReturnType<typeof getEngine>);
          useAuthStore.setState({
            apiKey: 'some-key',
            athleteId: 'i12345',
            authMethod: 'apiKey',
            isAuthenticated: true,
          });

          await useAuthStore.getState().clearCredentials();

          expect(await readStoredActivityCountMirror()).toBe(800);
          mockGetEngine.mockReset();
        });
      });

      describe('Demo Mode', () => {
        it('enterDemoMode() sets correct state', () => {
          useAuthStore.getState().enterDemoMode();

          const state = useAuthStore.getState();
          expect(state.isDemoMode).toBe(true);
          expect(state.isAuthenticated).toBe(true);
          expect(state.authMethod).toBe('demo');
          expect(state.athleteId).toBe(DEMO_ATHLETE_ID);
        });

        it('enterDemoMode() discards a backup held for the next sign-in', async () => {
          useAuthStore.getState().enterDemoMode();

          await waitFor(() => {
            expect(FileSystem.deleteAsync).toHaveBeenCalledWith(
              'file:///docs/held-import/veloq-held-import.veloq',
              expect.anything()
            );
            expect(FileSystem.deleteAsync).toHaveBeenCalledWith(
              'file:///docs/held-import/veloq-held-import.zip',
              expect.anything()
            );
          });
        });

        it('exitDemoMode() resets to unauthenticated', async () => {
          useAuthStore.setState({
            isDemoMode: true,
            isAuthenticated: true,
            authMethod: 'demo',
            athleteId: DEMO_ATHLETE_ID,
            hideDemoBanner: true,
          });

          await useAuthStore.getState().exitDemoMode();
          expect(holdRecordingOnSignOut).toHaveBeenCalledWith('lib-9');

          const state = useAuthStore.getState();
          expect(state.isDemoMode).toBe(false);
          expect(state.isAuthenticated).toBe(false);
          expect(state.authMethod).toBeNull();
          expect(state.athleteId).toBeNull();
          expect(state.hideDemoBanner).toBe(false);
        });
      });

      describe('handleSessionExpired()', () => {
        describe('the push registration of a rejected session', () => {
          let alertSpy: jest.SpyInstance;
          beforeEach(() => {
            alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
          });
          afterEach(() => alertSpy.mockRestore());

          it('sends the unregister without the credential the server just rejected', async () => {
            useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
            useAuthStore.setState({
              accessToken: 'dead',
              athleteId: 'i12345',
              authMethod: 'oauth',
            });
            await useAuthStore.getState().handleSessionExpired();
            expect(unregisterPushToken).toHaveBeenCalledTimes(1);
            expect(unregisterPushToken).toHaveBeenCalledWith('i12345', { credential: false });
          });
          it('keeps the request for the launch retry when the install holds a release key', async () => {
            (unregisterPushToken as jest.Mock).mockResolvedValueOnce(false);
            keychain({ veloq_push_release_key: 'kiln-release-key' });
            useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
            useAuthStore.setState({
              accessToken: 'dead',
              athleteId: 'i12345',
              authMethod: 'oauth',
            });
            await useAuthStore.getState().handleSessionExpired();
            expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i12345');
            expect(alertSpy).not.toHaveBeenCalled();
          });
          it('clears a pending unregister that lands with the release key', async () => {
            useNotificationPreferences.setState({
              enabled: false,
              privacyAccepted: true,
              pendingUnregister: true,
              pendingUnregisterAthleteId: 'i12345',
            });
            useAuthStore.setState({
              accessToken: 'dead',
              athleteId: 'i12345',
              authMethod: 'oauth',
            });
            await useAuthStore.getState().handleSessionExpired();
            const prefs = useNotificationPreferences.getState();
            expect(prefs.pendingUnregister).toBe(false);
            expect(prefs.pendingUnregisterAthleteId).toBeNull();
          });
          it('tells the athlete once that notifications may continue when nothing can retry', async () => {
            (unregisterPushToken as jest.Mock).mockResolvedValueOnce(false);
            keychain({});
            useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
            useAuthStore.setState({
              accessToken: 'dead',
              athleteId: 'i12345',
              authMethod: 'oauth',
            });
            await useAuthStore.getState().handleSessionExpired();
            expect(alertSpy).not.toHaveBeenCalled();
            expect(mockPostNotice).toHaveBeenCalledTimes(1);
          });
          it('says nothing when notifications were never on', async () => {
            useAuthStore.setState({
              accessToken: 'dead',
              athleteId: 'i12345',
              authMethod: 'oauth',
            });
            await useAuthStore.getState().handleSessionExpired();
            expect(alertSpy).not.toHaveBeenCalled();
          });
          it('says nothing for an API-key session, which never registered a token', async () => {
            useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
            useAuthStore.setState({ apiKey: 'dead', athleteId: 'i12345', authMethod: 'apiKey' });
            await useAuthStore.getState().handleSessionExpired();
            expect(alertSpy).not.toHaveBeenCalled();
            expect(unregisterPushToken).not.toHaveBeenCalled();
          });
        });
        it("resets the previous athlete's upload permission and dismissed banner", async () => {
          useUploadPermissionStore.setState({
            hasWritePermission: true,
            isLoaded: true,
            bannerDismissed: true,
            recordingWithoutScope: true,
          });
          useAuthStore.setState({ accessToken: 'token', athleteId: 'i12345', authMethod: 'oauth' });
          await useAuthStore.getState().handleSessionExpired();
          const state = useUploadPermissionStore.getState();
          expect(state.hasWritePermission).toBeNull();
          expect(state.isLoaded).toBe(false);
          expect(state.bannerDismissed).toBe(false);
          expect(state.recordingWithoutScope).toBe(false);
        });
        it('leaves no upload permission for a relaunch to read back', async () => {
          useUploadPermissionStore.getState().setFromOAuthScope('ACTIVITY:WRITE');
          await waitFor(async () =>
            expect(await AsyncStorage.getItem('veloq-upload-permission')).not.toBeNull()
          );
          useAuthStore.setState({ accessToken: 'token', athleteId: 'i12345', authMethod: 'oauth' });
          await useAuthStore.getState().handleSessionExpired();
          useUploadPermissionStore.setState({ hasWritePermission: null, isLoaded: false });
          await waitFor(async () =>
            expect(await AsyncStorage.getItem('veloq-upload-permission')).toBeNull()
          );
          await useUploadPermissionStore.getState().initialise();
          expect(useUploadPermissionStore.getState().hasWritePermission).toBeNull();
        });
        it('clears OAuth credentials and sets session expired', async () => {
          useAuthStore.setState({
            accessToken: 'expired-token',
            athleteId: 'i12345',
            isAuthenticated: true,
            authMethod: 'oauth',
          });

          await useAuthStore.getState().handleSessionExpired();

          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ACCESS_TOKEN_STORAGE_KEY,
            expect.anything()
          );
          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ATHLETE_ID_STORAGE_KEY,
            expect.anything()
          );

          const state = useAuthStore.getState();
          expect(state.accessToken).toBeNull();
          expect(state.athleteId).toBeNull();
          expect(state.isAuthenticated).toBe(false);
          expect(state.authMethod).toBeNull();
          expect(state.sessionExpired).toBe('signed_out');
        });

        it('signs an API-key session out too, and words the reason for a key', async () => {
          useAuthStore.setState({
            apiKey: 'my-api-key',
            athleteId: 'i12345',
            isAuthenticated: true,
            authMethod: 'apiKey',
          });

          await useAuthStore.getState().handleSessionExpired();

          const state = useAuthStore.getState();
          expect(state.apiKey).toBeNull();
          expect(state.athleteId).toBeNull();
          expect(state.isAuthenticated).toBe(false);
          expect(state.authMethod).toBeNull();
          expect(state.sessionExpired).toBe('key_rejected');
        });

        // The login form has one field, the key itself, so deleting the stored key
        // here would leave the athlete nothing to paste. Only an explicit sign-out
        // deletes it.
        it('leaves the stored API key for the re-entry to prefill', async () => {
          useAuthStore.setState({
            apiKey: 'my-api-key',
            athleteId: 'i12345',
            isAuthenticated: true,
            authMethod: 'apiKey',
          });

          await useAuthStore.getState().handleSessionExpired();

          expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(
            API_KEY_STORAGE_KEY,
            expect.anything()
          );
          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            ATHLETE_ID_STORAGE_KEY,
            expect.anything()
          );
        });

        // Both halves have to go or `initialise()` reads the pair back and signs
        // the same rejected key straight in again on the next launch.
        it('leaves a relaunch unauthenticated', async () => {
          useAuthStore.setState({
            apiKey: 'my-api-key',
            athleteId: 'i12345',
            isAuthenticated: true,
            authMethod: 'apiKey',
          });
          await useAuthStore.getState().handleSessionExpired();

          const deleted = new Set(mockDeleteItemAsync.mock.calls.map(([key]) => key));
          mockGetItemAsync.mockImplementation(async (key) => {
            if (deleted.has(key)) return null;
            if (key === API_KEY_STORAGE_KEY) return 'my-api-key';
            if (key === ATHLETE_ID_STORAGE_KEY) return 'i12345';
            return null;
          });

          await useAuthStore.getState().initialise();

          expect(useAuthStore.getState().isAuthenticated).toBe(false);
        });
      });

      // The stored key outlives a rejected session, so the re-entry has to be able
      // to say whose it is before it offers it back.
      describe('the stored key owner', () => {
        it('is recorded beside the key', async () => {
          await useAuthStore.getState().setCredentials('a-key', 'i12345');

          expect(mockSetItemAsync).toHaveBeenCalledWith(
            API_KEY_ATHLETE_STORAGE_KEY,
            'i12345',
            expect.anything()
          );
        });

        it('survives a 401, because the key does', async () => {
          useAuthStore.setState({ apiKey: 'a-key', athleteId: 'i12345', authMethod: 'apiKey' });

          await useAuthStore.getState().handleSessionExpired();

          expect(mockDeleteItemAsync).not.toHaveBeenCalledWith(
            API_KEY_ATHLETE_STORAGE_KEY,
            expect.anything()
          );
        });

        it('goes when an explicit sign-out takes the key', async () => {
          await useAuthStore.getState().clearCredentials();

          expect(mockDeleteItemAsync).toHaveBeenCalledWith(
            API_KEY_ATHLETE_STORAGE_KEY,
            expect.anything()
          );
        });
      });

      describe('State Consistency', () => {
        it('maintains consistency when switching from API key to OAuth', async () => {
          // Start with API key
          await useAuthStore.getState().setCredentials('api-key-1', 'i11111');

          let state = useAuthStore.getState();
          expect(state.apiKey).toBe('api-key-1');
          expect(state.accessToken).toBeNull();
          expect(state.authMethod).toBe('apiKey');

          // Switch to OAuth
          await useAuthStore.getState().setOAuthCredentials('oauth-token-1', 'i22222');

          state = useAuthStore.getState();
          expect(state.apiKey).toBeNull();
          expect(state.accessToken).toBe('oauth-token-1');
          expect(state.authMethod).toBe('oauth');
        });
      });

      describe('Edge Cases', () => {
        it('handles empty string credentials', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return '';
            if (key === ATHLETE_ID_STORAGE_KEY) return '';
            return null;
          });

          await useAuthStore.getState().initialise();

          /**
           * BUG: Empty strings ARE accepted as valid credentials
           *
           * CORRECT behaviour: Empty strings should NOT be valid credentials.
           * The store should treat empty strings as "no credential" and
           * NOT set isAuthenticated to true.
           *
           * FIX needed in AuthStore: Check string length, not just existence
           *   if (apiKey && apiKey.trim().length > 0) { ... }
           */
          const state = useAuthStore.getState();
          // Should NOT accept empty strings as valid credentials
          expect(state.apiKey).toBeNull();
          expect(state.athleteId).toBeNull();
        });

        it('handles whitespace-only credentials', async () => {
          mockGetItemAsync.mockImplementation(async (key) => {
            if (key === API_KEY_STORAGE_KEY) return '   ';
            if (key === ATHLETE_ID_STORAGE_KEY) return '  i123  ';
            return null;
          });

          await useAuthStore.getState().initialise();

          /**
           * BUG: Whitespace-only API key is accepted as valid
           *
           * CORRECT behaviour:
           * - Whitespace-only apiKey should be treated as null (invalid)
           * - athleteId with surrounding whitespace should be trimmed OR rejected
           *
           * FIX needed: Trim credentials and check for empty after trim
           */
          const state = useAuthStore.getState();
          // Whitespace-only apiKey should NOT be valid
          expect(state.apiKey).toBeNull();
          // athleteId should be trimmed OR null (whitespace-only)
          expect(state.athleteId).toBe('i123'); // Trimmed
        });
      });
    });

    /**
     * Scenario: a headless start, a push waking the background task with no React
     * tree mounted, so nothing has called `initialise()`.
     *
     * Expected behaviour: the credential is read from SecureStore on demand, once,
     * and a caller that asks again gets the hydrated store rather than a second
     * read.
     */

    describe('ensureCredentialsHydrated', () => {
      beforeEach(() => {
        unhydrated();
        jest.clearAllMocks();
        mockGetItemAsync.mockImplementation(async (key) => {
          if (key === ACCESS_TOKEN_STORAGE_KEY) return 'token-abc';
          if (key === ATHLETE_ID_STORAGE_KEY) return '12345';
          return null;
        });
      });

      it('reads the credential a headless start never hydrated', async () => {
        expect(getStoredCredentials().athleteId).toBeNull();

        await ensureCredentialsHydrated();

        expect(getStoredCredentials().athleteId).toBe('12345');
        expect(getStoredCredentials().authMethod).toBe('oauth');
      });

      it('reads once when two callers race the same cold start', async () => {
        await Promise.all([ensureCredentialsHydrated(), ensureCredentialsHydrated()]);

        // Counted per key rather than in total: a key the shared access group does
        // not hold is read a second time under the old attributes, which is the
        // upgrade path and not a second hydration.
        const athleteIdReads = mockGetItemAsync.mock.calls.filter(
          ([key]) => key === ATHLETE_ID_STORAGE_KEY
        );
        expect(athleteIdReads).toHaveLength(1);
        expect(getStoredCredentials().athleteId).toBe('12345');
      });

      it('settles a signed-out store instead of reading on every call', async () => {
        mockGetItemAsync.mockResolvedValue(null);

        await ensureCredentialsHydrated();
        expect(getStoredCredentials().athleteId).toBeNull();
        expect(useAuthStore.getState().isLoading).toBe(false);

        mockGetItemAsync.mockClear();
        await ensureCredentialsHydrated();
        expect(mockGetItemAsync).not.toHaveBeenCalled();
      });

      it('settles when the read throws, so a failure is not retried forever', async () => {
        mockGetItemAsync.mockRejectedValue(new Error('keychain locked'));

        await ensureCredentialsHydrated();
        expect(useAuthStore.getState().isLoading).toBe(false);

        mockGetItemAsync.mockClear();
        await ensureCredentialsHydrated();
        expect(mockGetItemAsync).not.toHaveBeenCalled();
      });
    });

    /**
     * Scenario: a library holds an intervals.icu account signed in by key and a
     * Garmin key, and the athlete removes intervals.icu from it. Another library
     * holds only imported files, and the athlete removes that source too.
     *
     * Expected behaviour: the intervals.icu credential goes, the athlete id that
     * names the library stays, the engine marks the source removed, and the
     * session lives on as the Garmin session, opening as the kept library at the
     * next launch. A library with no source left is still the session.
     */

    describe('authStoreRemoveSource', () => {
      beforeEach(() => {
        jest.clearAllMocks();
        keychain({});
        library = undefined;
        jest
          .mocked(settings.getLibrarySources)
          .mockImplementation(() => library?.map((s) => ({ ...s })));
        jest.mocked(settings.removeLibrarySource).mockImplementation(async (kind) => {
          const held = library?.find((s) => s.kind === kind && s.enabled);
          if (held) held.enabled = false;
          return { removed: held !== undefined, ridesLeftUnheld: 0, stillConnected: [] };
        });
        jest.mocked(settings.addLibrarySource).mockReturnValue(FfiSourceAdd.Unchanged.new());
      });

      describe('recordSessionSource()', () => {
        beforeAll(async () => {
          await initialiseI18n('en-GB');
        });

        const signedInAs = (athleteId: string) =>
          useAuthStore.setState({
            apiKey: 'invented-api-key',
            accessToken: null,
            athleteId,
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: false,
            authMethod: 'apiKey',
          });

        it('tells the athlete once what stayed when the engine replaced another account', () => {
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
          jest
            .mocked(settings.addLibrarySource)
            .mockReturnValue(FfiSourceAdd.Replaced.new({ previousAccount: 'i1', ridesKept: 12 }));
          signedInAs('i2');

          recordSessionSource();

          expect(alert).toHaveBeenCalledTimes(1);
          expect(String(alert.mock.calls[0][1])).toContain('12 activities');
          expect(settings.addLibrarySource).toHaveBeenCalledWith(
            FfiSourceKind.Intervals,
            FfiSourceScheme.ApiKey,
            'i2'
          );
        });

        it('says nothing when the account is unchanged', () => {
          const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
          signedInAs('i2');

          recordSessionSource();

          expect(alert).not.toHaveBeenCalled();
        });
      });

      it('keeps the notification switch on for an API key beside a source that announces rides', async () => {
        jest.mocked(settings.getLibraryState).mockReturnValue({
          capabilities: [{ kind: FfiDataKind.LocalNotify, availability: FfiAvailability.Supplied }],
        } as unknown as FfiLibraryState);
        useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });

        await useAuthStore.getState().setCredentials('key', 'i12345');

        expect(useNotificationPreferences.getState().enabled).toBe(true);
        jest.mocked(settings.getLibraryState).mockReturnValue(undefined);
      });

      describe('setGarminCredentials()', () => {
        it('keeps a carried-over notification switch on, since a Garmin pull posts locally', async () => {
          useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
          await useAuthStore.getState().setGarminCredentials('invented-garmin-key', 'g1');
          expect(useAuthStore.getState().authMethod).toBe('garmin');
          expect(useNotificationPreferences.getState().enabled).toBe(true);
        });
      });

      it('keeps the Garmin session when intervals.icu is removed beside a Garmin key', async () => {
        library = [
          source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
          source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey),
        ];
        keychain({ [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' });
        useAuthStore.setState({
          apiKey: 'invented-api-key',
          accessToken: null,
          athleteId: 'i4242',
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'apiKey',
        });

        await useAuthStore.getState().removeSource(FfiSourceKind.Intervals);

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'garmin',
          athleteId: 'i4242',
          apiKey: null,
          accessToken: null,
        });
        expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
        expect(deletedKeys()).toEqual([
          'intervals_access_token',
          'intervals_api_key',
          'intervals_api_key_athlete_id',
        ]);
        // The intervals.icu credential is gone: the engine holds none.
        expect(mockSync.setSyncCredentials.mock.calls).toEqual([['none', '', '']]);
        await expect(readFilesSession()).resolves.toBe(true);
      });

      it('stops the engine source before it deletes a credential and keeps a library that holds files', async () => {
        library = [
          source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
          source(FfiSourceKind.Files),
        ];
        useAuthStore.setState({
          apiKey: 'invented-api-key',
          accessToken: null,
          athleteId: 'i4242',
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'apiKey',
        });
        const clear = jest.fn();
        mockGetEngine.mockReturnValue({ clear } as unknown as ReturnType<typeof getEngine>);
        const order: string[] = [];
        jest.mocked(settings.removeLibrarySource).mockImplementationOnce(async () => {
          order.push('engine');
          return { removed: true, ridesLeftUnheld: 0, stillConnected: [FfiSourceKind.Files] };
        });
        mockDeleteItemAsync.mockImplementation(async () => {
          order.push('keychain');
        });

        await useAuthStore.getState().removeSource(FfiSourceKind.Intervals);

        expect(order[0]).toBe('engine');
        expect(order).toContain('keychain');
        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
        });
        expect(clear).not.toHaveBeenCalled();
        mockGetEngine.mockReset();
      });

      it('keeps a library with no source left as the session', async () => {
        library = [source(FfiSourceKind.Files)];
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: null,
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'files',
        });

        await useAuthStore.getState().removeSource(FfiSourceKind.Files);

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'files',
        });
        expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Files);
        expect(deletedKeys()).toEqual([]);
      });

      it('cancels a Health Connect read still running when its source is removed', async () => {
        library = [source(FfiSourceKind.HealthConnect), source(FfiSourceKind.Files)];
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: null,
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'files',
        });
        const storeSession = jest.fn(async () => 'stored');
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const read = runHealthRead(async (ticket) => {
          const engine = guarded({ storeHealthSession: storeSession }, ticket, [
            'storeHealthSession',
          ]);
          await gate;
          return engine.storeHealthSession();
        });
        const outcome = read.then(
          () => 'stored',
          (error: unknown) => error
        );

        const removal = useAuthStore.getState().removeSource(FfiSourceKind.HealthConnect);
        release();
        await removal;

        expect(await outcome).toBeInstanceOf(HealthReadCancelled);
        expect(storeSession).not.toHaveBeenCalled();
        expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.HealthConnect);
      });

      it('forgets the Health Connect sync state when its source is removed', async () => {
        library = [source(FfiSourceKind.HealthConnect), source(FfiSourceKind.Files)];
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: null,
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'files',
        });
        await AsyncStorage.setItem('health_connect_sync_state', '{"token":"kept"}');

        await useAuthStore.getState().removeSource(FfiSourceKind.HealthConnect);

        expect(await AsyncStorage.getItem('health_connect_sync_state')).toBeNull();
      });

      describe('signOut()', () => {
        const oauthSession = () =>
          useAuthStore.setState({
            apiKey: null,
            accessToken: 'invented-token',
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: false,
            authMethod: 'oauth',
          });

        it('removes intervals.icu and keeps the session of a library that holds files', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();

          await useAuthStore.getState().signOut();

          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: true,
            authMethod: 'files',
            accessToken: null,
          });
          expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
          expect(deletedKeys()).toContain('intervals_access_token');
          expect(mockHold).toHaveBeenCalled();
          expect(unregisterPushToken).toHaveBeenCalled();
        });

        it('leaves a Garmin session when a Garmin key sits beside intervals.icu', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
            source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey),
          ];
          keychain({ [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' });
          useAuthStore.setState({
            apiKey: 'invented-api-key',
            accessToken: null,
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            authMethod: 'apiKey',
          });

          await useAuthStore.getState().signOut();

          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: true,
            authMethod: 'garmin',
          });
          expect(mockDisconnect).not.toHaveBeenCalled();
        });

        it('ends at the login screen when intervals.icu is the only source, and disables its row', async () => {
          library = [source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth)];
          oauthSession();

          await useAuthStore.getState().signOut();

          expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: false,
            authMethod: null,
          });
        });

        it('ends a files session as before, with no source removed', async () => {
          library = [source(FfiSourceKind.Files)];
          useAuthStore.setState({
            athleteId: null,
            isLoading: false,
            isAuthenticated: true,
            authMethod: 'files',
          });

          await useAuthStore.getState().signOut();

          expect(settings.removeLibrarySource).not.toHaveBeenCalled();
          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: false,
            authMethod: null,
          });
        });
      });

      /**
       * Scenario: the athlete ends a source in each way the app offers, then the
       * app is closed and opened again.
       *
       * Expected behaviour: the next launch lands where the session said it would
       * on screen, from the keychain and the library alone.
       */
      describe('the next launch after a source ends', () => {
        const relaunch = async () => {
          unhydrated();
          await useAuthStore.getState().initialise();
          // The library opens after the credentials are read and names the source.
          await useAuthStore.getState().settleWithLibrary();
          const { isAuthenticated, authMethod, sessionExpired } = useAuthStore.getState();
          return { isAuthenticated, authMethod, sessionExpired };
        };

        const signedInKeychain = (extra: Record<string, string> = {}) => {
          const held: Record<string, string> = {
            [API_KEY_STORAGE_KEY]: 'invented-api-key',
            [ATHLETE_ID_STORAGE_KEY]: 'i4242',
            [API_KEY_ATHLETE_STORAGE_KEY]: 'i4242',
            ...extra,
          };
          mockGetItemAsync.mockImplementation(async (key: string) => held[key] ?? null);
          mockDeleteItemAsync.mockImplementation(async (key: string) => {
            delete held[key];
          });
          useAuthStore.setState({
            apiKey: 'invented-api-key',
            accessToken: null,
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: false,
            authMethod: 'apiKey',
          });
        };

        beforeEach(async () => {
          await AsyncStorage.clear();
          await AsyncStorage.setItem('install_marker', '1');
        });

        const ways: {
          name: string;
          sources: () => FfiLibrarySourceEntry[];
          end: () => Promise<unknown>;
          expected: Record<string, unknown>;
        }[] = [
          {
            name: 'removing intervals.icu beside files',
            sources: () => [
              source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
              source(FfiSourceKind.Files),
            ],
            end: () => useAuthStore.getState().removeSource(FfiSourceKind.Intervals),
            expected: { isAuthenticated: true, authMethod: 'files', sessionExpired: null },
          },
          {
            name: 'removing intervals.icu beside a Garmin key',
            sources: () => [
              source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
              source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey),
            ],
            end: () => useAuthStore.getState().removeSource(FfiSourceKind.Intervals),
            expected: { isAuthenticated: true, authMethod: 'garmin', sessionExpired: null },
          },
          {
            name: 'signing out beside files',
            sources: () => [
              source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
              source(FfiSourceKind.Files),
            ],
            end: () => useAuthStore.getState().signOut(),
            expected: { isAuthenticated: true, authMethod: 'files', sessionExpired: null },
          },
          {
            name: 'signing out with intervals.icu the only source',
            sources: () => [source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey)],
            end: () => useAuthStore.getState().signOut(),
            expected: { isAuthenticated: false, authMethod: null, sessionExpired: null },
          },
          {
            name: 'a rejected key beside files',
            sources: () => [
              source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
              source(FfiSourceKind.Files),
            ],
            end: () => useAuthStore.getState().handleSessionExpired(),
            expected: { isAuthenticated: true, authMethod: 'files', sessionExpired: null },
          },
          {
            name: 'a rejected key with intervals.icu the only source',
            sources: () => [source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey)],
            end: () => useAuthStore.getState().handleSessionExpired(),
            expected: { isAuthenticated: false, authMethod: null, sessionExpired: 'key_rejected' },
          },
          {
            name: 'disconnecting intervals.icu from Connect beside files',
            sources: () => [
              source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
              source(FfiSourceKind.Files),
            ],
            end: () =>
              useAuthStore
                .getState()
                .removeSource(FfiSourceKind.Intervals, { endRemoteAccess: true }),
            expected: { isAuthenticated: true, authMethod: 'files', sessionExpired: null },
          },
        ];

        it.each(ways)(
          'opens as the session says after $name',
          async ({ sources, end, expected }) => {
            library = sources();
            signedInKeychain(
              library.some((s) => s.kind === FfiSourceKind.Garmin)
                ? { [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' }
                : {}
            );
            jest
              .mocked(settings.disconnectIntervalsApp)
              .mockResolvedValue({ tag: FfiDisconnectApp_Tags.Ended } as never);

            await end();

            await expect(relaunch()).resolves.toEqual(expected);
          }
        );
      });

      describe('ending the remote link', () => {
        const oauthSession = () =>
          useAuthStore.setState({
            apiKey: null,
            accessToken: 'invented-token',
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            isDemoMode: false,
            authMethod: 'oauth',
          });

        it('asks intervals.icu after the push release and before the row and token go', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();
          const order: string[] = [];
          jest.mocked(unregisterPushToken).mockImplementationOnce(async () => {
            order.push('push');
            return true;
          });
          jest.mocked(settings.disconnectIntervalsApp).mockImplementationOnce(async () => {
            order.push('disconnect');
            return { tag: FfiDisconnectApp_Tags.Ended } as never;
          });
          jest.mocked(settings.removeLibrarySource).mockImplementationOnce(async () => {
            order.push('row');
            return { removed: true, ridesLeftUnheld: 0, stillConnected: [FfiSourceKind.Files] };
          });
          mockDeleteItemAsync.mockImplementation(async () => {
            order.push('keychain');
          });

          const result = await useAuthStore
            .getState()
            .removeSource(FfiSourceKind.Intervals, { endRemoteAccess: true });

          expect(order.slice(0, 3)).toEqual(['push', 'disconnect', 'row']);
          expect(order).toContain('keychain');
          expect(result.remoteAccessEnded).toBe(true);
        });

        it('still removes the row and deletes the token when the call fails, and says so', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();
          jest.mocked(settings.disconnectIntervalsApp).mockResolvedValueOnce({
            tag: FfiDisconnectApp_Tags.Failed,
            inner: { reason: 0, message: 'offline' },
          } as never);

          const result = await useAuthStore
            .getState()
            .removeSource(FfiSourceKind.Intervals, { endRemoteAccess: true });

          expect(result.remoteAccessEnded).toBe(false);
          expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
          expect(deletedKeys()).toContain('intervals_access_token');
          expect(useAuthStore.getState().accessToken).toBeNull();
        });

        it('still removes the row when the call throws', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();
          jest.mocked(settings.disconnectIntervalsApp).mockRejectedValueOnce(new Error('boom'));

          const result = await useAuthStore
            .getState()
            .removeSource(FfiSourceKind.Intervals, { endRemoteAccess: true });

          expect(result.remoteAccessEnded).toBe(false);
          expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Intervals);
          expect(deletedKeys()).toContain('intervals_access_token');
        });

        it('sends nothing for an API key source and reports no failure', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.ApiKey),
            source(FfiSourceKind.Files),
          ];
          useAuthStore.setState({
            apiKey: 'invented-api-key',
            accessToken: null,
            athleteId: 'i4242',
            isAuthenticated: true,
            authMethod: 'apiKey',
          });
          jest.mocked(settings.disconnectIntervalsApp).mockResolvedValueOnce({
            tag: FfiDisconnectApp_Tags.NoOAuthToken,
          } as never);

          const result = await useAuthStore
            .getState()
            .removeSource(FfiSourceKind.Intervals, { endRemoteAccess: true });

          expect(result.remoteAccessEnded).toBe(true);
        });

        it('is not asked for by a removal that does not name it', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();

          await useAuthStore.getState().removeSource(FfiSourceKind.Intervals);

          expect(settings.disconnectIntervalsApp).not.toHaveBeenCalled();
        });

        it('is not asked for by a sign-out, with or without another source', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();
          await useAuthStore.getState().signOut();

          library = [source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth)];
          oauthSession();
          await useAuthStore.getState().signOut();

          expect(settings.disconnectIntervalsApp).not.toHaveBeenCalled();
        });

        it('is not asked for by clearCredentials or a rejected session', async () => {
          library = [source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth)];
          oauthSession();
          await useAuthStore.getState().clearCredentials();

          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          oauthSession();
          await useAuthStore.getState().handleSessionExpired();

          expect(settings.disconnectIntervalsApp).not.toHaveBeenCalled();
        });
      });

      describe('a rejected intervals.icu credential', () => {
        it('keeps the source row and the session of a library holding files', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          useAuthStore.setState({
            accessToken: 'invented-dead-token',
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            authMethod: 'oauth',
          });

          await useAuthStore.getState().handleSessionExpired();

          expect(settings.removeLibrarySource).not.toHaveBeenCalled();
          await expect(readFilesSession()).resolves.toBe(true);
          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: true,
            authMethod: 'files',
            athleteId: 'i4242',
            accessToken: null,
            sessionExpired: null,
          });
          expect(deletedKeys()).toEqual(['intervals_access_token']);
          expect(mockSync.setSyncCredentials).toHaveBeenLastCalledWith('none', '', '');
        });

        it('is still signed in at the next launch', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          useAuthStore.setState({
            accessToken: 'invented-dead-token',
            athleteId: 'i4242',
            isLoading: false,
            isAuthenticated: true,
            authMethod: 'oauth',
          });
          await useAuthStore.getState().handleSessionExpired();
          useAuthStore.setState({ isAuthenticated: false, authMethod: null, isLoading: true });

          await useAuthStore.getState().initialise();

          expect(useAuthStore.getState().isAuthenticated).toBe(true);
          expect(useAuthStore.getState().accessToken).toBeNull();
        });

        it('takes the expiry path when intervals.icu is the only source', async () => {
          library = [source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth)];
          useAuthStore.setState({
            accessToken: 'invented-dead-token',
            athleteId: 'i4242',
            isAuthenticated: true,
            authMethod: 'oauth',
          });

          await useAuthStore.getState().handleSessionExpired();

          expect(settings.removeLibrarySource).not.toHaveBeenCalled();
          expect(useAuthStore.getState()).toMatchObject({
            isAuthenticated: false,
            authMethod: null,
            athleteId: null,
            sessionExpired: 'signed_out',
          });
        });

        it('changes nothing on a second rejection while the source is disabled', async () => {
          library = [
            source(FfiSourceKind.Intervals, FfiSourceScheme.Oauth),
            source(FfiSourceKind.Files),
          ];
          useAuthStore.setState({
            accessToken: 'invented-dead-token',
            athleteId: 'i4242',
            isAuthenticated: true,
            authMethod: 'oauth',
          });
          await useAuthStore.getState().handleSessionExpired();
          const after = useAuthStore.getState();
          jest.mocked(settings.removeLibrarySource).mockClear();

          await useAuthStore.getState().handleSessionExpired();

          expect(settings.removeLibrarySource).not.toHaveBeenCalled();
          expect(useAuthStore.getState()).toBe(after);
        });
      });

      it('removes nothing while the library is closed', async () => {
        useAuthStore.setState({
          apiKey: 'invented-api-key',
          athleteId: 'i4242',
          isAuthenticated: true,
          authMethod: 'apiKey',
        });

        await expect(
          useAuthStore.getState().removeSource(FfiSourceKind.Intervals)
        ).rejects.toThrow();

        expect(deletedKeys()).toEqual([]);
        expect(settings.removeLibrarySource).not.toHaveBeenCalled();
        expect(useAuthStore.getState()).toMatchObject({
          authMethod: 'apiKey',
          isAuthenticated: true,
        });
      });

      it('settles a kept library on its Garmin source once the engine is open', async () => {
        library = [source(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey)];
        keychain({ [GARMIN_KEY_STORAGE_KEY]: 'invented-garmin-key' });
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: 'i4242',
          isLoading: false,
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'files',
        });

        await useAuthStore.getState().settleWithLibrary();

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          authMethod: 'garmin',
        });
      });
    });

    /**
     * Scenario: a 401 signs the phone out with rides still queued, they are held
     * rather than demoted, and someone else signs in on the same phone.
     *
     * Expected behaviour: the auth store holds every ride the incoming athlete did
     * not record as soon as they are signed in, with nothing mounted to do it, and
     * holds nothing while nobody is.
     */

    describe('authStoreSignInHold', () => {
      beforeEach(() => {
        useAuthStore.setState({ athleteId: null, isAuthenticated: false, authMethod: null });
        jest.clearAllMocks();
      });

      it('holds what the athlete signing in did not record', async () => {
        await useAuthStore.getState().setCredentials('key-one', 'i1001');

        expect(mockHold).toHaveBeenCalledTimes(1);
        expect(mockHold).toHaveBeenCalledWith('i1001');
      });

      it('holds nothing on a sign-out, which is not a decision it can take', async () => {
        useAuthStore.setState({ athleteId: 'i1001', isAuthenticated: true, authMethod: 'apiKey' });
        mockHold.mockClear();

        await useAuthStore.getState().clearCredentials();

        expect(mockHold).not.toHaveBeenCalled();
      });

      it('survives a hold the engine refuses', async () => {
        mockHold.mockRejectedValueOnce(new Error('Engine not initialised'));

        await expect(
          useAuthStore.getState().setCredentials('key-one', 'i1001')
        ).resolves.toBeUndefined();
      });
    });

    /**
     * Scenario: an athlete keeps a library filled from files, with no account, and
     * relaunches the app. Later they sign in, or delete everything.
     *
     * Expected behaviour: the choice survives a relaunch and reads as a files
     * session with no credential and no athlete id. A sign-in, a sign-out and
     * leaving the source each end it, and the engine holds no credential while it
     * lasts.
     */

    describe('a files session', () => {
      function reset() {
        useAuthStore.setState({
          apiKey: null,
          accessToken: null,
          athleteId: null,
          isLoading: true,
          isAuthenticated: false,
          isDemoMode: false,
          authMethod: null,
          sessionExpired: null,
        });
      }

      beforeEach(async () => {
        jest.clearAllMocks();
        mockReadyFollowsEngine = true;
        mockGetItemAsync.mockResolvedValue(null);
        mockGetEngine.mockReturnValue(null);
        reset();
        await useAuthStore.getState().exitFilesMode();
        jest.clearAllMocks();
      });

      it('is a session with no credential and no athlete id', () => {
        useAuthStore.getState().enterFilesMode();

        expect(useAuthStore.getState()).toMatchObject({
          isAuthenticated: true,
          isDemoMode: false,
          authMethod: 'files',
          athleteId: null,
          apiKey: null,
          accessToken: null,
        });
      });

      it('tells the engine the session has no account, so a backup can be imported', () => {
        useAuthStore.getState().enterFilesMode();

        expect(mockSync.setSyncCredentials.mock.calls).toEqual([['none', '', '']]);
        expect(mockSync.clearSyncCredentials).not.toHaveBeenCalled();
      });

      it('survives a relaunch', async () => {
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();
        reset();

        await useAuthStore.getState().initialise();

        expect(useAuthStore.getState()).toMatchObject({
          isLoading: false,
          isAuthenticated: true,
          authMethod: 'files',
          athleteId: null,
        });
      });

      it('is not a session on a device that never chose it', async () => {
        await useAuthStore.getState().initialise();

        expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });
      });

      it('ends when the athlete leaves it for the sign-in screen', async () => {
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();

        await useAuthStore.getState().exitFilesMode();

        expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });
        expect(await readFilesSession()).toBe(false);
      });

      it('holds a ride of the library before the files session ends', async () => {
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();

        await useAuthStore.getState().exitFilesMode();

        expect(holdRecordingOnSignOut).toHaveBeenCalledWith('lib-9');
      });

      it('ends at a sign-in, so a later relaunch reads that account', async () => {
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();

        await useAuthStore.getState().setCredentials('key', 'i1');

        expect(await readFilesSession()).toBe(false);
        expect(useAuthStore.getState()).toMatchObject({ authMethod: 'apiKey', athleteId: 'i1' });
      });

      it('ends at a sign-out that deletes the data', async () => {
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();

        await useAuthStore.getState().clearCredentials();

        expect(await readFilesSession()).toBe(false);
        expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });
      });

      it('clears an intervals.icu credential it is asked to leave, not only the files flag', async () => {
        useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
        useAuthStore.setState({
          authMethod: 'oauth',
          athleteId: 'i12345',
          accessToken: 'token',
          isAuthenticated: true,
        });

        await useAuthStore.getState().exitFilesMode();

        expect(unregisterPushToken).toHaveBeenCalledWith('i12345');
        expect(mockDeleteItemAsync).toHaveBeenCalledWith(
          ACCESS_TOKEN_STORAGE_KEY,
          expect.anything()
        );
        expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });
      });

      it('refuses to start a files session over an intervals.icu credential', () => {
        useAuthStore.setState({
          authMethod: 'oauth',
          athleteId: 'i12345',
          accessToken: 'token',
          isAuthenticated: true,
        });

        useAuthStore.getState().enterFilesMode();

        expect(useAuthStore.getState()).toMatchObject({ authMethod: 'oauth', athleteId: 'i12345' });
      });

      it('leaves the library count for the sign-in screen when the athlete leaves it', async () => {
        const engine = {
          getStats: () => ({ activityCount: 120, libraryCount: 300 }),
        };
        mockGetEngine.mockReturnValue(engine as never);
        useAuthStore.getState().enterFilesMode();
        await Promise.resolve();

        await useAuthStore.getState().exitFilesMode();

        expect(await readStoredActivityCountMirror()).toBe(300);
      });
    });
  });

  describe('authStoreRecordingGate', () => {
    beforeAll(() => {
      useVariant('@/features/recording/lib/holdRecordingOnSignOut', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
      useVariant('veloqrs', 1);
      useVariant('@/features/recording/lib/storage/recordingLibrary', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a signed-out athlete taps record on a widget, a launcher shortcut,
     * the Quick Settings tile or the iOS control. Before the one-tap surfaces those
     * taps landed on the picker, which is gated. They now land on the recording
     * screen, which was not.
     *
     * Expected behaviour: nothing records without an account. The screen gates
     * rather than starting, `useCanRecord` says sign-in rather than scope, and the
     * snapshot hands the surfaces no URL that starts a ride while signed out, so a
     * stale shortcut cannot get past the gate either.
     */

    describe('useCanRecord separates a missing account from a missing scope', () => {
      it('says not signed in when there is no account at all', async () => {
        useAuthStore.setState({ authMethod: null });
        const { result } = await renderHook(() => useCanRecord());
        expect(result.current).toEqual({ canRecord: false, reason: 'not_signed_in' });
      });

      it('still says no permission for an OAuth account without write', async () => {
        useAuthStore.setState({ authMethod: 'oauth' });
        useUploadPermissionStore.setState({ hasWritePermission: false });
        const { result } = await renderHook(() => useCanRecord());
        expect(result.current).toEqual({ canRecord: false, reason: 'no_permission' });
      });

      it.each(['apiKey', 'demo'] as const)('lets a %s account record', async (authMethod) => {
        useAuthStore.setState({ authMethod });
        const { result } = await renderHook(() => useCanRecord());
        expect(result.current.canRecord).toBe(true);
      });
    });

    describe('the recording screen starts nothing it is not allowed to start', () => {
      beforeEach(() => {
        jest.spyOn(useRecordingStore.getState(), 'startRecording').mockImplementation(jest.fn());
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it('does not start when the athlete cannot record', async () => {
        await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, false));
        expect(useRecordingStore.getState().startRecording).not.toHaveBeenCalled();
      });

      it('starts when the athlete can', async () => {
        await renderHook(() => useInitRecordingEffect('idle', 'Ride', undefined, true));
        expect(useRecordingStore.getState().startRecording).toHaveBeenCalledWith(
          'Ride',
          'gps',
          undefined
        );
      });
    });

    describe('the surfaces are handed no ride-starting URL while signed out', () => {
      // An engine with nothing in it still answers. Handing back undefined models
      // a shape the FFI never produces: it returns the payload or it throws.
      // The engine copies the shortcuts off the context it is handed, so the
      // context is what these read.
      const mockEngine = {
        composeWidgetSnapshot: jest.fn((_context: { recordShortcuts: { type: string }[] }) => '{}'),
        setWidgetContext: jest.fn(() => true),
      };
      const handed = () => mockEngine.composeWidgetSnapshot.mock.calls.at(-1)![0];

      beforeEach(() => {
        jest.resetModules();
        jest.doMock('@/shared/native/engine', () => ({
          getEngine: () => mockEngine,
          isEngineReady: () => true,
        }));
        jest.doMock('veloqrs', () =>
          require('@/__tests__/__shared__/veloqrsStub').withOverrides(
            require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() => mockEngine)
          )
        );
      });

      afterEach(() => {
        jest.dontMock('@/shared/native/engine');
        jest.dontMock('veloqrs');
      });

      function gather() {
        const { setRecentRecordingTypes } = require('@/features/recording/light');
        setRecentRecordingTypes(['Ride']);
        const { gatherWidgetSnapshot } = require('@/features/home/lib/widgetSnapshot');
        gatherWidgetSnapshot({ locale: 'en-AU', isMetric: true, now: new Date(0) });
        return handed();
      }

      it('gathers no shortcuts when there is no account, so a stale one is cleared', () => {
        require('@/shared/app/AuthStore').useAuthStore.setState({ authMethod: null });
        expect(gather().recordShortcuts).toEqual([]);
      });

      it('gathers them again once there is one', () => {
        require('@/shared/app/AuthStore').useAuthStore.setState({ authMethod: 'apiKey' });
        expect(gather().recordShortcuts).toHaveLength(1);
      });
    });
  });
});

describe('garminOnlySession', () => {
  beforeAll(() => {
    useVariant('@/features/recording/lib/holdRecordingOnSignOut', 0);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('veloqrs', 1);
    useVariant('@/features/recording/lib/storage/recordingLibrary', 1);
    useVariant('@/features/settings/lib/garmin/garminConnector', 1);
    useVariant('@/features/recording', 1);
    useVariant('@/features/recording/light', 1);
    useVariant('@/features/auth/lib/pendingSignIn', 1);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 1);
  });

  /**
   * Scenario: an athlete with no intervals.icu account signs in with a Garmin
   * key. The keychain then holds the key and the library identity
   * `garmin:<id>`, and nothing from intervals.icu.
   *
   * Expected behaviour: the next launch reads that as a signed-in session, an
   * intervals.icu sign-in or sign-out never deletes the key, and signing out of
   * a Garmin-only session disconnects Garmin so the device is signed out.
   */

  beforeEach(() => {
    keychainGarminOnlySession.clear();
    mockDisconnect.mockClear();
    (SecureStore.getItemAsync as jest.Mock).mockImplementation(async (key: string) => {
      return keychainGarminOnlySession.get(key) ?? null;
    });
    (SecureStore.setItemAsync as jest.Mock).mockImplementation(
      async (key: string, value: string) => {
        keychainGarminOnlySession.set(key, value);
      }
    );
    (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (key: string) => {
      keychainGarminOnlySession.delete(key);
    });
    useAuthStore.setState({
      apiKey: null,
      accessToken: null,
      athleteId: null,
      isAuthenticated: false,
      isDemoMode: false,
      authMethod: null,
      isLoading: true,
      sessionExpired: null,
    });
  });

  describe('signing out of a Garmin session', () => {
    afterEach(async () => {
      await forgetFilesSession();
      jest.mocked(settings.getLibrarySources).mockImplementation(() => undefined);
      jest.mocked(settings.removeLibrarySource).mockImplementation(async () => ({
        removed: false,
        ridesLeftUnheld: 0,
        stillConnected: [],
      }));
    });

    it('removes Garmin and leaves a files session when phone is also connected', async () => {
      const entry = (kind: FfiSourceKind, scheme?: FfiSourceScheme) => ({
        kind,
        enabled: true,
        state: FfiSourceState.Connected,
        addedAt: 1_765_000_000,
        needsAccess: false,
        run: FfiSourceRun.Idle.new(),
        ...(scheme === undefined ? {} : { scheme }),
      });
      const held = [
        entry(FfiSourceKind.Garmin, FfiSourceScheme.PersonalKey),
        entry(FfiSourceKind.Phone),
      ];
      jest.mocked(settings.getLibrarySources).mockImplementation(() => held.map((e) => ({ ...e })));
      jest.mocked(settings.removeLibrarySource).mockImplementation(async (kind) => {
        const source = held.find((e) => e.kind === kind);
        if (source) source.enabled = false;
        return { removed: source !== undefined, ridesLeftUnheld: 0, stillConnected: [] };
      });
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');
      useAuthStore.setState({
        athleteId: 'garmin:8841',
        isLoading: false,
        isAuthenticated: true,
        authMethod: 'garmin',
      });

      await useAuthStore.getState().signOut();

      expect(settings.removeLibrarySource).toHaveBeenCalledWith(FfiSourceKind.Garmin);
      expect(mockDisconnect).toHaveBeenCalled();
      expect(useAuthStore.getState()).toMatchObject({
        isAuthenticated: true,
        authMethod: 'files',
      });
    });
  });

  describe('launch with a Garmin key', () => {
    it('signs the Garmin identity in when no intervals.icu credential is stored', async () => {
      keychainGarminOnlySession.set('intervals_athlete_id', 'garmin:8841');
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');

      await useAuthStore.getState().initialise();

      const state = useAuthStore.getState();
      expect(state.isAuthenticated).toBe(true);
      expect(state.authMethod).toBe('garmin');
      expect(state.athleteId).toBe('garmin:8841');
      expect(state.sessionExpired).toBeNull();
    });

    it('signs nobody in on a key left behind by an intervals.icu sign-out', async () => {
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');

      await useAuthStore.getState().initialise();

      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().authMethod).toBeNull();
    });

    it('keeps the intervals.icu session when a key sits beside its credential', async () => {
      keychainGarminOnlySession.set('intervals_api_key', 'icu-key');
      keychainGarminOnlySession.set('intervals_athlete_id', 'i77');
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');

      await useAuthStore.getState().initialise();

      expect(useAuthStore.getState().authMethod).toBe('apiKey');
      expect(useAuthStore.getState().athleteId).toBe('i77');
    });
  });

  describe('signing in with a Garmin key', () => {
    it('keeps the key and the identity, and drops any intervals.icu credential', async () => {
      keychainGarminOnlySession.set('intervals_api_key', 'icu-key');
      keychainGarminOnlySession.set('intervals_api_key_athlete_id', 'i77');
      keychainGarminOnlySession.set('intervals_access_token', 'token');

      await useAuthStore.getState().setGarminCredentials('pasted-key', '8841');

      expect(keychainGarminOnlySession.get(GARMIN_KEY_STORAGE_KEY)).toBe('pasted-key');
      expect(keychainGarminOnlySession.get('intervals_athlete_id')).toBe('garmin:8841');
      expect(keychainGarminOnlySession.has('intervals_api_key')).toBe(false);
      expect(keychainGarminOnlySession.has('intervals_api_key_athlete_id')).toBe(false);
      expect(keychainGarminOnlySession.has('intervals_access_token')).toBe(false);
      const state = useAuthStore.getState();
      expect([state.isAuthenticated, state.authMethod, state.athleteId]).toEqual([
        true,
        'garmin',
        'garmin:8841',
      ]);
    });

    it('refuses a blank key or account id and writes nothing', async () => {
      await useAuthStore.getState().setGarminCredentials('  ', '8841');
      await useAuthStore.getState().setGarminCredentials('pasted-key', ' ');
      expect(keychainGarminOnlySession.size).toBe(0);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });
  });

  describe('the Garmin key and the intervals.icu credential', () => {
    it('survives an API-key sign-in', async () => {
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');

      await useAuthStore.getState().setCredentials('icu-key', 'i77');

      expect(keychainGarminOnlySession.get(GARMIN_KEY_STORAGE_KEY)).toBe('pasted-key');
    });

    it('survives an intervals.icu sign-out, which disconnects nothing', async () => {
      keychainGarminOnlySession.set(GARMIN_KEY_STORAGE_KEY, 'pasted-key');
      await useAuthStore.getState().setCredentials('icu-key', 'i77');

      await useAuthStore.getState().clearCredentials();

      expect(keychainGarminOnlySession.get(GARMIN_KEY_STORAGE_KEY)).toBe('pasted-key');
      expect(mockDisconnect).not.toHaveBeenCalled();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });

    it('is disconnected by signing out of a Garmin-only session, so a sign-out signs out', async () => {
      await useAuthStore.getState().setGarminCredentials('pasted-key', '8841');

      await useAuthStore.getState().clearCredentials();

      expect(mockDisconnect).toHaveBeenCalledTimes(1);
      expect(keychainGarminOnlySession.has('intervals_athlete_id')).toBe(false);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().authMethod).toBeNull();
    });

    it('is not signed out by a rejected key, which is not an intervals.icu 401', async () => {
      await useAuthStore.getState().setGarminCredentials('pasted-key', '8841');

      await useAuthStore.getState().handleSessionExpired();

      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().sessionExpired).toBeNull();
      expect(keychainGarminOnlySession.get(GARMIN_KEY_STORAGE_KEY)).toBe('pasted-key');
    });
  });
});
