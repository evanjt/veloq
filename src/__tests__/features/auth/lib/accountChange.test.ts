import { Alert, Platform, type AlertOptions } from 'react-native';
import { initialiseI18n, i18n } from '@/i18n';
import {
  confirmAccountChange,
  promptAccountMismatch,
  accountChangeAction,
  getLibraryId,
} from '@/features/auth/lib/accountChange';
import type { TFunction } from 'i18next';
import { wipeLines, wipeLineText } from '@/shared/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { garminAthleteId } from '@/shared/app/storedSession';
import {
  forgetLibraryIdMirror,
  readLibraryIdMirror,
  readCachedAthleteIdMirror,
  rememberCachedAthleteId,
} from '@/shared/storage/cachedAthleteId';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => null,
      isEngineReady: () => false,
    }),
    () => ({
      getEngine: () => mockEngine,
      isEngineReady: () => mockEngineReady,
    }),
    () => ({
      getEngine: () => mockEngineAccountChangeAccountMismatchWipeOrder,
      getRouteDbPath: () => '/data/routes.db',
      isEngineReady: () => true,
    }),
    () => ({
      getEngine: () => mockEngineAccountChangeRestoredBackupIdentity,
      getRouteDbPath: () => '/data/veloq.db',
      isEngineReady: () => true,
    }),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      DEMO_ATHLETE_ID: 'demo',
      useAuthStore: { getState: () => ({ clearCredentials: mockClearCredentials }) },
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
    () => ({
      DEMO_ATHLETE_ID: 'demo',
      useAuthStore: { getState: () => ({ clearCredentials: jest.fn() }) },
    }),
    () => ({
      DEMO_ATHLETE_ID: 'demo',
      useAuthStore: { getState: () => ({ clearCredentials: mockClearCredentials }) },
      releasePushRegistration: jest.fn(async () => undefined),
    }),
    () => ({
      DEMO_ATHLETE_ID: 'demo',
      useAuthStore: {
        getState: () => ({ athleteId: mockAthleteId, clearCredentials: mockClearCredentials }),
      },
      releasePushRegistration: jest.fn(async () => undefined),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides(
          require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          )
        ),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          ).settings,
          decodeCoords: (buf: ArrayBuffer) =>
            (buf as unknown as { points?: { latitude: number; longitude: number }[] }).points ?? [],
        }),
    ],
    1
  )
);

jest.mock('@/i18n', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/i18n',
    [
      () => jest.requireActual('@/i18n'),
      () => ({
        i18n: { t: (key: string) => key },
        getCurrentLanguage: () => 'en-GB',
      }),
    ],
    1
  )
);

jest.mock('@/shared/query/QueryProvider', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/query/QueryProvider',
    [
      () => jest.requireActual('@/shared/query/QueryProvider'),
      () => ({
        queryClient: { invalidateQueries: jest.fn() },
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/shareFile', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/shareFile',
    [
      () => jest.requireActual('@/shared/native/shareFile'),
      () => ({
        shareFile: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/ThemeProvider', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/ThemeProvider',
    [
      () => jest.requireActual('@/shared/app/ThemeProvider'),
      () => ({
        initialiseTheme: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/LanguageStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/LanguageStore',
    [
      () => jest.requireActual('@/shared/app/LanguageStore'),
      () => ({
        initialiseLanguage: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/UnitPreferenceStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/UnitPreferenceStore',
    [
      () => jest.requireActual('@/shared/app/UnitPreferenceStore'),
      () => ({
        initialiseUnitPreference: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/fitness/stores', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/fitness/stores',
    [
      () => jest.requireActual('@/features/fitness/stores'),
      () => ({
        initialiseSportPreference: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/summaryCardPreferences', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/summaryCardPreferences',
    [
      () => jest.requireActual('@/features/settings/stores/summaryCardPreferences'),
      () => ({
        initialiseDashboardPreferences: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/insights/store', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/store',
    [
      () => jest.requireActual('@/features/insights/store'),
      () => ({
        initialiseInsightsStore: jest.fn().mockResolvedValue(undefined),
        useInsightsStore: { getState: () => ({ reset: jest.fn() }) },
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/storage/tileCacheSettings', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/tileCacheSettings',
    [
      () => jest.requireActual('@/features/maps/lib/storage/tileCacheSettings'),
      () => ({
        initialiseTileCacheSettings: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/recording/stores/RecordingPreferencesStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/recording/stores/RecordingPreferencesStore',
    [
      () => jest.requireActual('@/features/recording/stores/RecordingPreferencesStore'),
      () => ({
        initialiseRecordingPreferences: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        initialiseRouteSettings: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/DebugStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/DebugStore',
    [
      () => jest.requireActual('@/features/settings/stores/DebugStore'),
      () => ({
        initialiseDebugStore: jest.fn().mockResolvedValue(undefined),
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
        initialiseNotificationPreferences: jest.fn().mockResolvedValue(undefined),
        useNotificationPreferences: { getState: () => ({ reset: jest.fn() }) },
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/NotificationPromptStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/NotificationPromptStore',
    [
      () => jest.requireActual('@/features/settings/stores/NotificationPromptStore'),
      () => ({
        initialiseNotificationPrompt: jest.fn().mockResolvedValue(undefined),
        useNotificationPrompt: { getState: () => ({ reset: jest.fn() }) },
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/SupportStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/SupportStore',
    [
      () => jest.requireActual('@/shared/app/SupportStore'),
      () => ({
        initialiseSupportStore: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/stores/WhatsNewStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/WhatsNewStore',
    [
      () => jest.requireActual('@/features/settings/stores/WhatsNewStore'),
      () => ({
        initialiseWhatsNewStore: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/storage/mapCameraState', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/mapCameraState',
    [
      () => jest.requireActual('@/features/maps/lib/storage/mapCameraState'),
      () => ({
        reloadMapCameraState: jest.fn().mockResolvedValue(undefined),
        forgetMapCameraState: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

jest.mock('@/features/maps/lib/storage/terrainCameraOverrides', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainCameraOverrides',
    [
      () => jest.requireActual('@/features/maps/lib/storage/terrainCameraOverrides'),
      () => ({
        reloadCameraOverrides: jest.fn().mockResolvedValue(undefined),
        forgetCameraOverrides: jest.fn().mockResolvedValue(undefined),
      }),
    ],
    1
  )
);

const mockClearCredentials = jest.fn();

function dismissLastAlert() {
  const options = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[3] as AlertOptions | undefined;
  expect(options?.cancelable).toBe(true);
  options?.onDismiss?.();
}

const originalOs = Platform.OS;

function shownMessage(): string {
  return (Alert.alert as jest.Mock).mock.calls.at(-1)?.[1] as string;
}

function deletedLinesAsShown(): string[] {
  const t = i18n.t.bind(i18n) as unknown as TFunction;
  return wipeLines('deleted').map((line) => `• ${wipeLineText(line, t)}`);
}

const mockEngine = {
  getAthleteProfile: jest.fn(),
  getSetting: jest.fn(),
};

let mockEngineReady = true;

const LIBRARY = '0f6c2e1a-5b7d-4c3e-9a8b-1d2e3f405162';

function promptBody(activityCount: number): string {
  void promptAccountMismatch({
    storedAthleteId: 'i123456',
    credentialsAthleteId: 'i654321',
    activityCount,
  });
  const calls = (Alert.alert as jest.Mock).mock.calls;
  return calls[calls.length - 1][1] as string;
}

let trace: string[] = [];

let wipeSettles: () => void = () => {};

const mockEngineAccountChangeAccountMismatchWipeOrder = {
  clear: jest.fn(),
  setSetting: jest.fn(),
  setSettings: jest.fn(),
  getSetting: jest.fn(),
  deleteSetting: jest.fn(),
  getAthleteProfile: jest.fn().mockReturnValue(null),
};

function press(label: 'cancel' | 'clear') {
  (Alert.alert as jest.Mock).mockImplementation((_title, _body, buttons) => {
    const button = buttons?.find((b: { style?: string }) =>
      label === 'cancel' ? b.style === 'cancel' : b.style === 'destructive'
    );
    button?.onPress?.();
  });
}

const mockEngineAccountChangeRestoredBackupIdentity = {
  destroyEngine: jest.fn(),
  getActivityCount: jest.fn().mockReturnValue(80),
  notifyAll: jest.fn(),
  getSetting: jest.fn().mockReturnValue(null),
  setSetting: jest.fn(),
  deleteSetting: jest.fn(),
  clear: jest.fn(),
  getStats: jest.fn().mockReturnValue({ activityCount: 0, newestDate: null }),
};

let mockAthleteId: string | null = null;

afterAll(settleVariants);

describe('accountChange', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('veloqrs', 1);
    useVariant('@/i18n', 1);
    useVariant('@/shared/query/QueryProvider', 0);
    useVariant('@/shared/native/shareFile', 0);
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('@/shared/app/LanguageStore', 0);
    useVariant('@/shared/app/UnitPreferenceStore', 0);
    useVariant('@/features/fitness/stores', 0);
    useVariant('@/features/settings/stores/summaryCardPreferences', 0);
    useVariant('@/features/insights/store', 0);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 0);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
    useVariant('@/features/settings/stores/DebugStore', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
    useVariant('@/features/settings/stores/NotificationPromptStore', 0);
    useVariant('@/shared/app/SupportStore', 0);
    useVariant('@/features/settings/stores/WhatsNewStore', 0);
    useVariant('@/features/maps/lib/storage/mapCameraState', 0);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('accountChange', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/app/AuthStore', 0);
      useVariant('veloqrs', 0);
      useVariant('@/i18n', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /** The message the most recent confirm handed to the dialog. */

    /**
     * Scenario: an athlete signing in as another account sees the prompt that the
     * cached library will be deleted, and presses Android back or taps outside it.
     *
     * Expected behaviour: the dismissal is a refusal. The confirm resolves false,
     * so the login stops and nothing is deleted, rather than hanging on a Promise
     * only the buttons settle.
     */

    describe('accountChangeDismissal', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(() => {
        Platform.OS = 'android';
        mockClearCredentials.mockClear();
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      afterEach(() => {
        Platform.OS = originalOs;
        jest.restoreAllMocks();
      });

      it('resolves an account change refused by a dismissal to false', async () => {
        const answer = confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'login' });
        dismissLastAlert();
        await expect(answer).resolves.toBe(false);
      });

      it('signs out when the library mismatch prompt is dismissed, as Cancel does', async () => {
        const answer = promptAccountMismatch({
          storedAthleteId: 'i123456',
          credentialsAthleteId: 'i654321',
          activityCount: 12,
        });
        dismissLastAlert();
        await expect(answer).resolves.toBe(false);
        expect(mockClearCredentials).toHaveBeenCalledTimes(1);
      });
    });

    /**
     * Scenario: an athlete signing in as another account, or into demo mode, reads
     * the confirm that says what this device deletes. Imported activities were
     * never sent to intervals.icu, so they do not come back at the next sign-in,
     * and the confirm has to name them with the other data deleted for good.
     *
     * Expected behaviour: each account-change confirm carries every line of the
     * wipe's deleted list under its heading, the same list Sign out and delete
     * data reads.
     */

    describe('accountChangeWipeList', () => {
      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(() => {
        Platform.OS = 'android';
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      afterEach(() => {
        Platform.OS = originalOs;
        jest.restoreAllMocks();
      });

      it('the sign-in account change names every deleted line', () => {
        void confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'login' });

        const message = shownMessage();
        expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
        for (const line of deletedLinesAsShown()) expect(message).toContain(line);
      });

      it('the demo account change names every deleted line', () => {
        void confirmAccountChange({ cachedAthleteId: 'i123456', incomingKind: 'demo' });

        const message = shownMessage();
        expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
        for (const line of deletedLinesAsShown()) expect(message).toContain(line);
      });

      it('the library mismatch prompt names every deleted line', () => {
        void promptAccountMismatch({
          storedAthleteId: 'i123456',
          credentialsAthleteId: 'i654321',
          activityCount: 12,
        });

        const message = shownMessage();
        expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
        for (const line of deletedLinesAsShown()) expect(message).toContain(line);
      });
    });
  });

  describe('libraryIdentity', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/app/AuthStore', 2);
      useVariant('veloqrs', 1);
      useVariant('@/i18n', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    describe('libraryIdentity', () => {
      beforeAll(() => {
        useVariant('veloqrs', 1);
        useVariant('@/shared/native/engine', 1);
        useVariant('@/shared/app/AuthStore', 1);
      });

      /**
       * Scenario: a library with its own id and no athlete id is on the device, as a
       * library filled from files leaves it, and a source signs in over it.
       *
       * Expected behaviour: any source adopts it with nothing asked, and only a
       * library already named for another athlete, or Try Demo over a full one,
       * asks before a wipe. The id is read from the engine while it is open and
       * from the device mirror while it is closed, as the login screen finds it.
       */

      describe('a library with its own id and no athlete id', () => {
        it('is adopted by an intervals.icu athlete signing in', () => {
          expect(accountChangeAction(null, 'i-b', 40, LIBRARY)).toBe('adopt');
        });

        it('is adopted by a Garmin account signing in', () => {
          expect(accountChangeAction(null, garminAthleteId('8841'), 40, LIBRARY)).toBe('adopt');
        });

        it('is adopted when it is empty too', () => {
          expect(accountChangeAction(null, 'i-b', 0, LIBRARY)).toBe('adopt');
        });

        it('still asks before Try Demo replaces a full one', () => {
          expect(accountChangeAction(null, 'demo', 40, LIBRARY)).toBe('confirm-then-wipe');
        });
      });

      describe('a library already named for an athlete', () => {
        it('asks before another intervals.icu athlete replaces it, library id or not', () => {
          expect(accountChangeAction('i-a', 'i-b', 40, LIBRARY)).toBe('confirm-then-wipe');
        });

        it('keeps the same athlete', () => {
          expect(accountChangeAction('i-b', 'i-b', 40, LIBRARY)).toBe('keep');
        });

        it('is adopted from a Garmin account as before', () => {
          expect(accountChangeAction(garminAthleteId('8841'), 'i-b', 40, LIBRARY)).toBe('adopt');
        });
      });

      describe('getLibraryId', () => {
        beforeEach(async () => {
          mockEngineReady = true;
          mockEngine.getSetting.mockReset().mockReturnValue(undefined);
          await AsyncStorage.clear();
        });

        it('reads the id the engine minted and mirrors it for a closed engine', async () => {
          mockEngine.getSetting.mockImplementation((key: string) =>
            key === '__library_id' ? LIBRARY : undefined
          );
          await expect(getLibraryId()).resolves.toBe(LIBRARY);
          await expect(readLibraryIdMirror()).resolves.toBe(LIBRARY);
        });

        it('reads the mirror while the engine is closed, and never the engine', async () => {
          mockEngine.getSetting.mockImplementation((key: string) =>
            key === '__library_id' ? LIBRARY : undefined
          );
          await getLibraryId();
          mockEngineReady = false;
          mockEngine.getSetting.mockClear();
          await expect(getLibraryId()).resolves.toBe(LIBRARY);
          expect(mockEngine.getSetting).not.toHaveBeenCalled();
        });

        it('answers null for a closed engine with no mirror', async () => {
          mockEngineReady = false;
          await expect(getLibraryId()).resolves.toBeNull();
        });

        it('answers null once a wipe has forgotten the mirror', async () => {
          mockEngine.getSetting.mockReturnValue(LIBRARY);
          await getLibraryId();
          await forgetLibraryIdMirror();
          mockEngineReady = false;
          await expect(getLibraryId()).resolves.toBeNull();
        });

        it('falls back to the mirror when the engine read throws', async () => {
          mockEngine.getSetting.mockReturnValue(LIBRARY);
          await getLibraryId();
          mockEngine.getSetting.mockImplementation(() => {
            throw new Error('database is locked');
          });
          await expect(getLibraryId()).resolves.toBe(LIBRARY);
        });
      });
    });

    describe('accountMismatchNamesTheLibrary', () => {
      beforeAll(() => {
        useVariant('veloqrs', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('@/shared/app/AuthStore', 2);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: the engine holds athlete A's library of 500 activities and
       * athlete B signs in. The prompt's Clear & Sync deletes A's library.
       *
       * Expected behaviour: the prompt names whose library it is, how many
       * activities it holds and that clearing deletes them permanently. It says
       * nothing of a restore, because it opens for any library the engine holds.
       */

      beforeAll(async () => {
        await initialiseI18n('en-GB');
      });

      beforeEach(() => {
        jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      });

      describe('the account mismatch prompt', () => {
        vaultIt('titles the on-device library without calling it a backup', () => {
          promptBody(500);
          const title = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[0] as string;
          expect(title).toMatch(/library.*device/i);
          expect(title).not.toMatch(/backup/i);
        });

        it('names the athlete whose library it deletes', () => {
          expect(promptBody(500)).toContain('i123456');
        });

        it('names how many activities it deletes', () => {
          expect(promptBody(500)).toContain('500 activities');
        });

        vaultIt('counts a single activity in the singular', () => {
          expect(promptBody(1)).toContain('1 activity ');
        });

        vaultIt('says the deletion is permanent', () => {
          expect(promptBody(500)).toMatch(/permanently/);
        });

        vaultIt('does not call the library restored', () => {
          expect(promptBody(500)).not.toMatch(/restored/i);
        });
      });
    });
  });

  describe('accountChange.accountMismatchWipeOrder', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 2);
      useVariant('@/shared/app/AuthStore', 3);
      useVariant('veloqrs', 1);
      useVariant('@/i18n', 1);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: the engine holds athlete A's library, athlete B signs in, and B
     * takes `Clear & Sync` on the mismatch prompt.
     *
     * Expected behaviour: the new athlete id is written after the wipe has
     * finished, not while it is running. `EngineClient.clear()` starts the wipe on
     * a Rust thread, then destroys and re-opens the handle, so a `setSetting` that
     * overlaps it is wiped twice over and the fresh library ends up named by
     * nobody. The wipe takes the files the library left as well as its tables:
     * the decisions zip names athlete A and the device backup would carry it.
     */

    /** What the engine did, in the order it happened. */

    // No locale is loaded here, so the translator answers with the key it was asked.

    /** Press the prompt's destructive or cancelling button. */

    beforeEach(() => {
      trace = [];
      jest.mocked(FileSystem.deleteAsync).mockClear();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      mockClearCredentials.mockReset();
      mockEngineAccountChangeAccountMismatchWipeOrder.setSetting
        .mockReset()
        .mockImplementation((key: string) => trace.push(`set ${key}`));
      mockEngineAccountChangeAccountMismatchWipeOrder.setSettings
        .mockReset()
        .mockImplementation((pairs: { key: string }[]) =>
          pairs.forEach(({ key }) => trace.push(`set ${key}`))
        );
      // The real clear() returns at its first await with the wipe still running on
      // a Rust thread, and only then destroys and re-opens the handle.
      mockEngineAccountChangeAccountMismatchWipeOrder.clear.mockReset().mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            trace.push('wipe started');
            wipeSettles = () => {
              trace.push('wipe finished');
              resolve();
            };
          })
      );
    });

    describe('Clear & Sync on the account mismatch prompt', () => {
      it('writes the new athlete id only after the wipe has finished', async () => {
        press('clear');

        const resolved = promptAccountMismatch({
          storedAthleteId: 'athlete-a',
          credentialsAthleteId: 'athlete-b',
          activityCount: 500,
        });
        // The wipe is in flight. Nothing may be written into a database being
        // emptied, and nothing may be written into the handle it is about to drop.
        await new Promise((resolve) => setImmediate(resolve));
        expect(trace).toEqual(['wipe started']);

        wipeSettles();
        await expect(resolved).resolves.toBe(true);

        // The wipe resets the notification consent and the unit system the
        // previous profile chose once the handle is back.
        expect(trace).toEqual([
          'wipe started',
          'wipe finished',
          'set veloq-notification-preferences',
          'set veloq-resolved-unit-system',
          'set __athlete_id',
        ]);
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.setSetting).toHaveBeenCalledWith(
          '__athlete_id',
          'athlete-b'
        );
        await expect(readCachedAthleteIdMirror()).resolves.toBe('athlete-b');
      });

      it("deletes the previous athlete's decisions zip with the library", async () => {
        press('clear');
        mockEngineAccountChangeAccountMismatchWipeOrder.clear
          .mockReset()
          .mockResolvedValue(undefined);

        await expect(
          promptAccountMismatch({
            storedAthleteId: 'athlete-a',
            credentialsAthleteId: 'athlete-b',
            activityCount: 500,
          })
        ).resolves.toBe(true);

        expect(FileSystem.deleteAsync).toHaveBeenCalledWith('file:///docs/veloq-decisions.zip', {
          idempotent: true,
        });
      });

      it("forgets the previous athlete's backups and where they went", async () => {
        press('clear');
        mockEngineAccountChangeAccountMismatchWipeOrder.clear
          .mockReset()
          .mockResolvedValue(undefined);
        mockEngineAccountChangeAccountMismatchWipeOrder.deleteSetting.mockReset();

        await expect(
          promptAccountMismatch({
            storedAthleteId: 'athlete-a',
            credentialsAthleteId: 'athlete-b',
            activityCount: 500,
          })
        ).resolves.toBe(true);

        expect(FileSystem.deleteAsync).toHaveBeenCalledWith('file:///docs/backups/', {
          idempotent: true,
        });
        expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('veloq-webdav-password');
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.deleteSetting).toHaveBeenCalledWith(
          '__backup_backend'
        );
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.deleteSetting).toHaveBeenCalledWith(
          '__auto_backup_enabled'
        );
      });

      it('signs the athlete out and touches nothing when the prompt is cancelled', async () => {
        press('cancel');

        await expect(
          promptAccountMismatch({
            storedAthleteId: 'athlete-a',
            credentialsAthleteId: 'athlete-b',
            activityCount: 500,
          })
        ).resolves.toBe(false);

        expect(mockClearCredentials).toHaveBeenCalled();
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.clear).not.toHaveBeenCalled();
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.setSetting).not.toHaveBeenCalled();
        expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
      });

      it('signs the athlete out, says so, and settles false when the wipe fails', async () => {
        press('clear');
        mockEngineAccountChangeAccountMismatchWipeOrder.clear
          .mockReset()
          .mockRejectedValue(new Error('Engine wipe did not finish in time'));
        await rememberCachedAthleteId('athlete-a');

        await expect(
          promptAccountMismatch({
            storedAthleteId: 'athlete-a',
            credentialsAthleteId: 'athlete-b',
            activityCount: 500,
          })
        ).resolves.toBe(false);

        expect(Alert.alert).toHaveBeenCalledWith(
          'alerts.clearFailedTitle',
          'alerts.failedToClear',
          undefined,
          expect.objectContaining({ cancelable: true })
        );
        expect(mockClearCredentials).toHaveBeenCalledTimes(1);
        expect(mockEngineAccountChangeAccountMismatchWipeOrder.setSetting).not.toHaveBeenCalled();
        await expect(readCachedAthleteIdMirror()).resolves.toBe('athlete-a');
      });
    });
  });
});

describe('accountChange.restoredBackupIdentity', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 3);
    useVariant('@/shared/app/AuthStore', 4);
    useVariant('veloqrs', 2);
    useVariant('@/i18n', 0);
    useVariant('@/shared/query/QueryProvider', 1);
    useVariant('@/shared/native/shareFile', 1);
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('@/shared/app/LanguageStore', 1);
    useVariant('@/shared/app/UnitPreferenceStore', 1);
    useVariant('@/features/fitness/stores', 1);
    useVariant('@/features/settings/stores/summaryCardPreferences', 1);
    useVariant('@/features/insights/store', 1);
    useVariant('@/features/maps/lib/storage/tileCacheSettings', 1);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 1);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
    useVariant('@/features/settings/stores/DebugStore', 1);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 1);
    useVariant('@/features/settings/stores/NotificationPromptStore', 1);
    useVariant('@/shared/app/SupportStore', 1);
    useVariant('@/features/settings/stores/WhatsNewStore', 1);
    useVariant('@/features/maps/lib/storage/mapCameraState', 1);
    useVariant('@/features/maps/lib/storage/terrainCameraOverrides', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /** Account change protection for a library with saved activities. */

  // The maps barrel reaches the engine binding, which registers a TurboModule at
  // import time, so the graph this renders cannot load without the stub.

  beforeEach(async () => {
    mockAthleteId = null;
    mockClearCredentials.mockReset();
    mockEngineAccountChangeRestoredBackupIdentity.setSetting.mockReset();
    mockEngineAccountChangeRestoredBackupIdentity.clear.mockReset();
    // A restore from the login screen lands on a fresh install, which holds
    // nothing and is never asked to confirm the trade.
    mockEngineAccountChangeRestoredBackupIdentity.getActivityCount.mockReset().mockReturnValue(0);
    mockEngineAccountChangeRestoredBackupIdentity.getSetting.mockReset().mockReturnValue(null);
    await AsyncStorage.clear();
  });

  describe('a library nothing has named', () => {
    it('is confirmed before a wipe, on the count alone', () => {
      expect(accountChangeAction(null, 'demo', 80)).toBe('confirm-then-wipe');
    });

    it('is kept silently when there is nothing on the device', () => {
      expect(accountChangeAction(null, 'demo', 0)).toBe('keep');
    });

    it('does not ask when the incoming athlete is the cached one', () => {
      expect(accountChangeAction('athlete-9', 'athlete-9', 80)).toBe('keep');
    });

    it('still wipes leftover demo fixtures without asking', () => {
      expect(accountChangeAction('demo', 'athlete-9', 80)).toBe('wipe');
    });
  });

  describe('the restored-identity prompt', () => {
    function press(label: 'cancel' | 'destructive') {
      (Alert.alert as jest.Mock).mockImplementation((_t, _m, buttons) => {
        const button = buttons.find((b: { style?: string }) =>
          label === 'cancel' ? b.style === 'cancel' : b.style === 'destructive'
        );
        button.onPress();
      });
    }

    beforeEach(() => {
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    });

    it('clears nothing until the athlete accepts', async () => {
      press('cancel');

      const cleared = await promptAccountMismatch({
        storedAthleteId: 'athlete-9',
        credentialsAthleteId: 'athlete-1',
        activityCount: 500,
      });

      expect(cleared).toBe(false);
      expect(mockEngineAccountChangeRestoredBackupIdentity.clear).not.toHaveBeenCalled();
      expect(mockClearCredentials).toHaveBeenCalled();
    });

    it('clears and re-stamps once the athlete accepts', async () => {
      press('destructive');

      const cleared = await promptAccountMismatch({
        storedAthleteId: 'athlete-9',
        credentialsAthleteId: 'athlete-1',
        activityCount: 500,
      });

      expect(cleared).toBe(true);
      expect(mockEngineAccountChangeRestoredBackupIdentity.clear).toHaveBeenCalled();
      expect(mockEngineAccountChangeRestoredBackupIdentity.setSetting).toHaveBeenCalledWith(
        '__athlete_id',
        'athlete-1'
      );
      await expect(readCachedAthleteIdMirror()).resolves.toBe('athlete-1');
    });
  });
});
