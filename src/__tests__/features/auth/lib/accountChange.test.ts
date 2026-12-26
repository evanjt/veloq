import { Alert, Platform, type AlertOptions } from 'react-native';
import { initialiseI18n, i18n } from '@/i18n';
import {
  confirmAccountChange,
  accountChangeAction,
  getLibraryId,
} from '@/features/auth/lib/accountChange';
import type { TFunction } from 'i18next';
import { wipeLines, wipeLineText } from '@/shared/storage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { garminAthleteId } from '@/shared/app/storedSession';
import { forgetLibraryIdMirror, readLibraryIdMirror } from '@/shared/storage/libraryMirror';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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
     * Scenario: an athlete entering demo mode sees the prompt that the
     * cached library will be deleted, and presses Android back or taps outside it.
     *
     * Expected behaviour: the dismissal is a refusal. The confirm resolves false,
     * so the entry stops and nothing is deleted, rather than hanging on a Promise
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
        const answer = confirmAccountChange();
        dismissLastAlert();
        await expect(answer).resolves.toBe(false);
      });
    });

    /**
     * Scenario: an athlete entering demo mode over a real library reads
     * the confirm that says what this device deletes. Imported activities were
     * never sent to intervals.icu, so they do not come back at the next sign-in,
     * and the confirm has to name them with the other data deleted for good.
     *
     * Expected behaviour: the demo confirm carries every line of the
     * wipe's deleted list under its heading, the same list Delete library reads.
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

      it('the demo account change names every deleted line', () => {
        void confirmAccountChange();

        const message = shownMessage();
        expect(message).toContain(i18n.t('alerts.wipeList.deleted'));
        for (const line of deletedLinesAsShown()) expect(message).toContain(line);
      });
    });

    describe('accountChangeTitle', () => {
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

      it('titles the demo confirm for the library on the phone, not for another account', () => {
        void confirmAccountChange();

        const title = (Alert.alert as jest.Mock).mock.calls.at(-1)?.[0];
        expect(title).toBe('Your library is on this phone');
        expect(shownMessage()).toContain(
          'Demo mode permanently deletes it. To keep it, go back and open it first.'
        );
        expect(shownMessage()).not.toContain('another account');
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
       * Scenario: a library is on the device, as the login screen finds it: its
       * own id, its count and, for demo fixtures, the demo marker, with no
       * athlete id beside them.
       *
       * Expected behaviour: any source adopts a library with its own id with
       * nothing asked, and one the device cannot identify is asked about when
       * it holds activities. Try Demo asks before it replaces a full real
       * library and keeps a demo one. A real sign-in clears demo fixtures
       * without asking.
       */

      const real = (storedActivityCount: number, libraryId: string | null = LIBRARY) => ({
        demo: false,
        libraryId,
        storedActivityCount,
      });
      const demo = { demo: true, libraryId: LIBRARY, storedActivityCount: 40 };

      describe('a library with its own id', () => {
        it('is adopted by an intervals.icu athlete signing in', () => {
          expect(accountChangeAction(real(40), 'i-b')).toBe('adopt');
        });

        it('is adopted by a Garmin account signing in', () => {
          expect(accountChangeAction(real(40), garminAthleteId('8841'))).toBe('adopt');
        });

        it('is adopted when it is empty too', () => {
          expect(accountChangeAction(real(0), 'i-b')).toBe('adopt');
        });

        it('still asks before Try Demo replaces a full one', () => {
          expect(accountChangeAction(real(40), 'demo')).toBe('confirm-then-wipe');
        });

        it('lets Try Demo over an empty one go ahead without asking', () => {
          expect(accountChangeAction(real(0), 'demo')).toBe('keep');
        });

        it('asks before Try Demo replaces one that holds only a plan line or a saved workout', () => {
          expect(accountChangeAction({ ...real(0), holdsAthleteData: true }, 'demo')).toBe(
            'confirm-then-wipe'
          );
        });
      });

      describe('a demo library', () => {
        it('is cleared silently when a real athlete signs in', () => {
          expect(accountChangeAction(demo, 'i-b')).toBe('wipe');
          expect(accountChangeAction(demo, garminAthleteId('8841'))).toBe('wipe');
        });

        it('is kept by Try Demo', () => {
          expect(accountChangeAction(demo, 'demo')).toBe('keep');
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
  });
});

describe('accountChange.restoredBackupIdentity', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 2);
    useVariant('@/shared/app/AuthStore', 3);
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
    const unnamed = (storedActivityCount: number) => ({
      demo: false,
      libraryId: null,
      storedActivityCount,
    });

    it('is confirmed before a wipe, on the count alone', () => {
      expect(accountChangeAction(unnamed(80), 'demo')).toBe('confirm-then-wipe');
      expect(accountChangeAction(unnamed(80), 'athlete-9')).toBe('confirm-then-wipe');
    });

    it('is kept silently when there is nothing on the device', () => {
      expect(accountChangeAction(unnamed(0), 'demo')).toBe('keep');
      expect(accountChangeAction(unnamed(0), 'athlete-9')).toBe('keep');
    });
  });
});
