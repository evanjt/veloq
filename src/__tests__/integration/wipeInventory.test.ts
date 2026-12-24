import '@/composition/lifecycleRegistrations';
import fs from 'fs';
import path from 'path';
import type { TFunction } from 'i18next';
import {
  WIPE_INVENTORY,
  wipeConfirmMessage,
  wipeLineText,
  wipeLines,
  clearAccountData,
  clearAuthOnly,
} from '@/shared/storage';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { getEngine, getRouteDbPath, isEngineReady } from '@/shared/native/engine';
import { getSetting, setSetting } from '@/shared/storage/settingsStorage';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import {
  readInsightFingerprint,
  writeInsightFingerprint,
} from '@/features/insights/lib/insightFingerprint';
import { useInsightsStore } from '@/features/insights/store';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { getWebdavConfig, setWebdavConfig } from '@/features/settings/lib/autobackup/webdavConfig';
import { isAutoBackupEnabled } from '@/features/settings/lib/autobackup/autoBackup';
import { useAuthStore } from '@/shared/app/AuthStore';
import { registerPushToken } from '@/features/settings/lib/notifications/pushTokenRegistration';
import * as SecureStore from 'expo-secure-store';
import { readPendingApiKey, savePendingApiKey } from '@/features/auth/lib/pendingSignIn';
import { accountChangeAction } from '@/features/auth/lib/accountChange';
import { demoEntryAction, readLibraryOnDevice } from '@/features/auth/lib/storedActivityCount';
import { readDemoLibraryMirror, rememberDemoLibrary } from '@/shared/storage/libraryMirror';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage/settingsStorage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage/settingsStorage',
    [
      () => jest.requireActual('@/shared/storage/settingsStorage'),
      () => ({
        getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
        setSetting: jest.fn(async (key: string, value: string) => {
          mockSettings.set(key, value);
        }),
        removeSetting: jest.fn(async (key: string) => {
          mockSettings.delete(key);
        }),
      }),
    ],
    1
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => jest.requireActual('expo-file-system/legacy'),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        documentDirectory: '/mock/docs/',
        getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
        makeDirectoryAsync: jest.fn(async () => {}),
        writeAsStringAsync: jest.fn(async () => {}),
        readAsStringAsync: jest.fn(async () => {
          throw new Error('File not found');
        }),
        deleteAsync: jest.fn(async () => {}),
        readDirectoryAsync: jest.fn(async () => []),
      }),
    ],
    1
  )
);

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@react-native-async-storage/async-storage',
    [
      () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
      () => ({
        __esModule: true,
        default: {
          removeItem: jest.fn(async () => {}),
          getItem: jest.fn(async () => null),
          setItem: jest.fn(async () => {}),
        },
      }),
      () => ({
        __esModule: true,
        default: {
          removeItem: jest.fn(async (key: string) => {
            mockAsyncStorage.delete(key);
          }),
          getItem: jest.fn(async (key: string) => mockAsyncStorage.get(key) ?? null),
          setItem: jest.fn(async (key: string, value: string) => {
            mockAsyncStorage.set(key, value);
          }),
        },
      }),
      () => ({
        __esModule: true,
        default: { removeItem: jest.fn(async () => undefined) },
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        getEngine: jest.fn(() => mockEngine),
        isEngineReady: jest.fn(() => false),
        getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
      }),
      () => ({
        getEngine: jest.fn(() => null),
        getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
        isEngineReady: jest.fn(() => false),
      }),
      () => ({
        isEngineReady: () => true,
        getEngine: jest.fn(() => null),
        getRouteDbPath: jest.fn(() => '/mock/docs/routes.db'),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => jest.requireActual('@/features/settings/lib/notifications/pushTokenRegistration'),
      () => ({
        registerPushToken: jest.fn(async () => true),
        unregisterPushToken: jest.fn(async () => true),
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          ).settings,
        }),
    ],
    1
  )
);

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

function translator(locale: string): TFunction {
  const bundle = resolvedLocale(locale) as unknown as Record<string, unknown>;
  const rules = new Intl.PluralRules(locale.replace(/_/g, '-'));
  const find = (key: string): unknown => {
    let node: unknown = bundle;
    for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
    return node;
  };
  return ((key: string, options?: { count?: number }) => {
    const count = options?.count;
    const node =
      count === undefined
        ? find(key)
        : (find(`${key}_${rules.select(count)}`) ?? find(`${key}_other`));
    if (typeof node !== 'string') return key;
    return count === undefined ? node : node.replace('{{count}}', String(count));
  }) as unknown as TFunction;
}

function listUnder(message: string, heading: string): string[] {
  const block = message.split('\n\n').find((part) => part.startsWith(`${heading}\n`));
  return (block ?? '').split('\n').slice(1);
}

const SECTIONS_CHANGED_KEY = 'veloq-sections-changed-dismissed';

const mockSettings = new Map<string, string>();

const mockEngine = {
  clear: jest.fn(async () => {}),
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  deleteSetting: jest.fn(),
};

const mockAsyncStorage = new Map<string, string>();

const FILES_ONLY = { intervals: false, garmin: false, healthConnect: false, appleHealth: false };
const INTERVALS = { intervals: true, garmin: false, healthConnect: false, appleHealth: false };
const GARMIN_ONLY = { intervals: false, garmin: true, healthConnect: false, appleHealth: false };

afterAll(settleVariants);

describe('wipeInventory', () => {
  beforeAll(() => {
    useVariant('@/shared/storage/settingsStorage', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the athlete reads the Delete library confirm before
   * accepting it. The wipe deletes their local backups, the backup set-up, the
   * names they gave sections and routes, their trims and pins and their paired
   * sensors, none of which intervals.icu holds.
   *
   * Expected behaviour: the confirm says which data comes back at the next
   * sign-in and which is deleted for good, in every locale, so consent is given
   * on the list the wipe carries out.
   */

  /** A `t` over one locale's resolved bundle, returning the key when it holds none. */

  /** The bullet lines under the heading `heading`, up to the next blank line. */

  describe('the wipe inventory', () => {
    it('deletes for good the data intervals.icu cannot give back', () => {
      expect(wipeLines('deleted')).toEqual(
        expect.arrayContaining(['localBackups', 'backupSetup', 'names', 'sectionEdits', 'sensors'])
      );
    });

    it('deletes for good the strength sessions, the Garmin key and the linked browsers', () => {
      expect(wipeLines('deleted')).toEqual(
        expect.arrayContaining(['strengthSessions', 'garminKey', 'linkedDevices'])
      );
    });

    it('deletes for good the edits to activities, thresholds, equipment, saved pages and heatmap choices', () => {
      expect(wipeLines('deleted')).toEqual(
        expect.arrayContaining([
          'activityEdits',
          'thresholds',
          'strengthEquipment',
          'savedViews',
          'heatmapHidden',
        ])
      );
    });

    it('deletes for good the recovery key for backups, which the wipe forgets from the phone', () => {
      expect(wipeLines('deleted')).toContain('backupKey');
    });

    it('brings back only what intervals.icu holds', () => {
      expect(wipeLines('returns')).toEqual(['wellness', 'detectedSections']);
    });

    it('deletes imported activities for good, since intervals.icu never received them', () => {
      expect(wipeLines('deleted')).toContain('importedActivities');
      expect(wipeLines('returns')).not.toContain('importedActivities');
    });

    it('gives every line exactly one fate', () => {
      const listed = [...wipeLines('returns'), ...wipeLines('deleted'), ...wipeLines('kept')];
      expect(listed.sort()).toEqual(Object.keys(WIPE_INVENTORY).sort());
    });

    describe('the fate of activities, wellness and sections follows the library sources', () => {
      const sourced = ['wellness', 'detectedSections'];

      it('deletes them for good from a files library', () => {
        expect(wipeLines('deleted', FILES_ONLY)).toEqual(expect.arrayContaining(sourced));
        expect(wipeLines('returns', FILES_ONLY)).toEqual([]);
      });

      it('brings them back while intervals.icu is connected', () => {
        expect(wipeLines('returns', INTERVALS)).toEqual(sourced);
      });

      it('brings them back for a Garmin-only library, once its key is entered again', () => {
        expect(wipeLines('returns', GARMIN_ONLY)).toEqual(sourced);
      });

      it('deletes them for good when the library has no source at all', () => {
        expect(wipeLines('deleted', { intervals: false, garmin: false })).toEqual(
          expect.arrayContaining(sourced)
        );
      });

      it('leaves every other line under its own fate whatever the sources', () => {
        expect(wipeLines('deleted', FILES_ONLY)).toEqual(
          expect.arrayContaining(['localBackups', 'garminKey', 'importedActivities'])
        );
        expect(wipeLines('kept', FILES_ONLY)).toEqual(['recordings']);
      });

      it('gives every line exactly one fate for a files library', () => {
        const listed = [
          ...wipeLines('returns', FILES_ONLY),
          ...wipeLines('deleted', FILES_ONLY),
          ...wipeLines('kept', FILES_ONLY),
        ];
        expect(listed.sort()).toEqual(Object.keys(WIPE_INVENTORY).sort());
      });
    });
  });

  describe('the confirm message', () => {
    const t = translator('en-GB');
    const message = wipeConfirmMessage(t);

    it('lists local backups, the WebDAV login, names, trims, pins and sensors as deleted for good', () => {
      const deleted = listUnder(message, t('alerts.wipeList.deleted')).join('\n');

      expect(deleted).toMatch(/[Bb]ackups stored on this phone/);
      expect(deleted).toMatch(/WebDAV login/);
      expect(deleted).toMatch(/[Nn]ames and numbers you gave sections and routes/);
      expect(deleted).toMatch(/trimmed/);
      expect(deleted).toMatch(/pinned/);
      expect(deleted).toMatch(/matched by hand/);
      expect(deleted).toMatch(/[Pp]aired sensors/);
    });

    it('says the phone forgets the recovery key, and that backups kept elsewhere need a saved copy', () => {
      const deleted = listUnder(message, t('alerts.wipeList.deleted')).join('\n');

      expect(deleted).toMatch(/[Rr]ecovery key for backups/);
      expect(deleted).toMatch(/[Bb]ackups kept elsewhere/);
      expect(deleted).toMatch(/copy you saved/);
    });

    it('lists the edits to activities, thresholds, equipment, saved pages and heatmap choices as deleted for good', () => {
      const deleted = listUnder(message, t('alerts.wipeList.deleted')).join('\n');

      expect(deleted).toMatch(/[Cc]hanges you made to activities/);
      expect(deleted).toMatch(/[Tt]hresholds, training zones/);
      expect(deleted).toMatch(/[Ss]trength equipment/);
      expect(deleted).toMatch(/[Ss]aved pages/);
      expect(deleted).toMatch(/[Hh]idden from the heatmap/);
    });

    it('lists strength sessions and saved workouts, the Garmin key and linked browsers as deleted for good', () => {
      const deleted = listUnder(message, t('alerts.wipeList.deleted')).join('\n');

      expect(deleted).toMatch(/[Ss]trength sessions and saved workouts/);
      expect(deleted).toMatch(/Garmin/);
      expect(deleted).toMatch(/[Ll]inked browsers/);
    });

    it('names imported activities under deleted for good, not under what comes back', () => {
      const deleted = listUnder(message, t('alerts.wipeList.deleted')).join('\n');
      const returns = listUnder(message, t('alerts.wipeList.returns')).join('\n');

      expect(deleted).toMatch(/[Ii]mported from files/);
      expect(returns).not.toMatch(/[Ii]mported/);
    });

    it('no longer says that everything is synced again', () => {
      const returns = listUnder(message, t('alerts.wipeList.returns')).join('\n');

      expect(message).not.toMatch(/re-synced/);
      expect(returns).toMatch(/[Ww]ellness/);
    });

    describe('with the counts the engine reads from the ride holders', () => {
      const twoAndTwo = {
        returning: 2,
        fromGarmin: 0,
        fromHealthStore: 0,
        recorded: 0,
        forGood: 2,
        imported: 1,
      };

      it('names the rides that come back and the rides deleted for good, each under its heading', () => {
        const built = wipeConfirmMessage(t, INTERVALS, twoAndTwo);
        const returns = listUnder(built, t('alerts.wipeList.returns')).join('\n');
        const deleted = listUnder(built, t('alerts.wipeList.deleted')).join('\n');

        expect(returns).toMatch(/2 activities/);
        expect(deleted).toMatch(/2 activities/);
        expect(built).not.toMatch(/synced from your account/);
      });

      it('says a Garmin-only library gets its activities back from Garmin, keeps its recordings, and deletes the rest', () => {
        const garminOnly = {
          returning: 0,
          fromGarmin: 800,
          fromHealthStore: 0,
          recorded: 5,
          forGood: 0,
          imported: 0,
        };
        const built = wipeConfirmMessage(t, GARMIN_ONLY, garminOnly);
        const returns = listUnder(built, t('alerts.wipeList.returns')).join('\n');
        const kept = listUnder(built, t('alerts.wipeList.kept')).join('\n');
        const deleted = listUnder(built, t('alerts.wipeList.deleted')).join('\n');

        expect(returns).toMatch(/800 activities from Garmin/);
        expect(returns).not.toMatch(/intervals\.icu/);
        expect(kept).toMatch(/5 activities recorded on this phone, without the edits and labels/);
        expect(deleted).not.toMatch(/\d+ activit/);
        expect(built).not.toMatch(/no connected source holds/);
      });

      it('counts rides a health store sends again as returning, with its history limit', () => {
        const built = wipeConfirmMessage(t, INTERVALS, {
          returning: 0,
          fromGarmin: 0,
          fromHealthStore: 2,
          recorded: 0,
          forGood: 0,
          imported: 0,
        });
        const returns = listUnder(built, t('alerts.wipeList.returns')).join('\n');
        const deleted = listUnder(built, t('alerts.wipeList.deleted')).join('\n');

        expect(returns).toMatch(/2 activities from Health Connect or Apple Health/);
        expect(returns).toMatch(/30 days on Health Connect without the history permission/);
        expect(deleted).not.toMatch(/\d+ activit/);
      });

      it('names no deleted activities when none is deleted for good', () => {
        const built = wipeConfirmMessage(t, INTERVALS, {
          returning: 3,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 0,
          imported: 0,
        });
        const deleted = listUnder(built, t('alerts.wipeList.deleted')).join('\n');

        expect(listUnder(built, t('alerts.wipeList.returns')).join('\n')).toMatch(/3 activities/);
        expect(deleted).not.toMatch(/\d+ activit/);
      });

      it('uses the singular for one activity', () => {
        const built = wipeConfirmMessage(t, INTERVALS, {
          returning: 1,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 1,
          imported: 0,
        });

        expect(built).toMatch(/1 activity/);
        expect(built).not.toMatch(/1 activities/);
      });

      it('names no activity line under either heading for an empty library', () => {
        const built = wipeConfirmMessage(t, FILES_ONLY, {
          returning: 0,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 0,
          imported: 0,
        });

        expect(listUnder(built, t('alerts.wipeList.returns')).join('\n')).not.toMatch(
          /\d+ activit/
        );
        expect(listUnder(built, t('alerts.wipeList.deleted')).join('\n')).not.toMatch(
          /\d+ activit/
        );
      });

      it('names the imported line only when the library holds an imported ride', () => {
        const without = wipeConfirmMessage(t, INTERVALS, {
          returning: 2,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 0,
          imported: 0,
        });
        const withOne = wipeConfirmMessage(t, INTERVALS, {
          returning: 2,
          fromGarmin: 0,
          fromHealthStore: 0,
          recorded: 0,
          forGood: 1,
          imported: 1,
        });

        expect(without).not.toMatch(/[Ii]mported from files/);
        expect(withOne).toMatch(/[Ii]mported from files/);
      });
    });

    it.each(locales)('%s names the counted activities under each heading', (locale) => {
      const tl = translator(locale);
      const built = wipeConfirmMessage(tl, INTERVALS, {
        returning: 2,
        fromGarmin: 0,
        fromHealthStore: 0,
        recorded: 0,
        forGood: 5,
        imported: 1,
      });

      expect(listUnder(built, tl('alerts.wipeList.returns')).join('\n')).toMatch(/\b2\b/);
      expect(listUnder(built, tl('alerts.wipeList.deleted')).join('\n')).toMatch(/\b5\b/);
      expect(built).not.toMatch(/alerts\./);
    });

    it.each(locales)('%s shows every line under its fate, each in its own words', (locale) => {
      const tl = translator(locale);

      for (const sources of [undefined, INTERVALS, GARMIN_ONLY, FILES_ONLY]) {
        const built = wipeConfirmMessage(tl, sources);

        for (const fate of ['returns', 'deleted', 'kept'] as const) {
          const lines = wipeLines(fate, sources).map((line) => `• ${wipeLineText(line, tl)}`);
          expect(listUnder(built, tl(`alerts.wipeList.${fate}`))).toEqual(lines);
        }
        expect(built).not.toMatch(/alerts\./);
      }
    });

    describe('with backups already saved off the phone', () => {
      it('names a WebDAV server that has received a backup under the kept heading', () => {
        const built = wipeConfirmMessage(t, INTERVALS, undefined, undefined, ['webdav']);
        const kept = listUnder(built, t('alerts.wipeList.keptElsewhere')).join('\n');

        expect(kept).toMatch(/WebDAV/);
      });

      it('names each place that holds a backup, Google Drive and iCloud Drive included', () => {
        const built = wipeConfirmMessage(t, FILES_ONLY, undefined, undefined, [
          'googleDrive',
          'icloud',
        ]);
        const kept = listUnder(built, t('alerts.wipeList.keptElsewhere')).join('\n');

        expect(kept).toMatch(/Google Drive/);
        expect(kept).toMatch(/iCloud Drive/);
      });

      it('names no kept line when no destination holds a backup', () => {
        const heading = t('alerts.wipeList.keptElsewhere');

        expect(wipeConfirmMessage(t, INTERVALS, undefined, undefined, [])).not.toContain(heading);
        expect(wipeConfirmMessage(t, INTERVALS)).not.toContain(heading);
      });

      it.each(locales)('%s names the saved places under their own heading', (locale) => {
        const tl = translator(locale);
        const built = wipeConfirmMessage(tl, INTERVALS, undefined, undefined, ['webdav', 'folder']);
        const kept = listUnder(built, tl('alerts.wipeList.keptElsewhere')).join('\n');

        expect(kept).toContain(tl('alerts.wipeList.savedWebdav'));
        expect(kept).toContain(tl('alerts.wipeList.savedFolder'));
        expect(built).not.toMatch(/alerts\./);
      });
    });
  });
});

describe('wipeAccountData', () => {
  beforeAll(() => {
    useVariant('@/shared/storage/settingsStorage', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@react-native-async-storage/async-storage', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: the account wipe runs after a sign-out, or from a login screen
   * whose engine is closed by design.
   *
   * Expected behaviour: a closed handle gets the database path so it opens the
   * real file and wipes it, a failure is carried rather than swallowed, and the
   * sections-changed dismissal is forgotten in the store and in storage.
   */

  beforeEach(() => {
    mockSettings.clear();
    jest.clearAllMocks();
    (getEngine as jest.Mock).mockReturnValue(mockEngine);
    useWhatsNewStore.setState({ sectionsChangedDismissed: [] });
  });

  describe('an account wipe from a screen whose engine is closed', () => {
    it('hands the wipe the database path, so a closed handle has one to open', async () => {
      await clearAccountData({ clear: () => {} });

      expect(mockEngine.clear).toHaveBeenCalledWith('/mock/docs/routes.db');
    });

    it('carries the failure rather than reporting a wipe that did not run', async () => {
      mockEngine.clear.mockRejectedValueOnce(new Error('database is locked'));

      await expect(clearAccountData({ clear: () => {} })).rejects.toThrow('database is locked');
    });

    it('asks for the wipe with nothing to open rather than skipping it', async () => {
      (getRouteDbPath as jest.Mock).mockReturnValueOnce(null);

      await clearAccountData({ clear: () => {} });

      expect(getEngine()).toBe(mockEngine);
      expect(mockEngine.clear).toHaveBeenCalledWith(undefined);
    });
  });

  describe('an account wipe and the sections-changed card', () => {
    beforeEach(() => {
      (getEngine as jest.Mock).mockReturnValue(null);
    });

    it('forgets a dismissal the previous athlete made, in the store and in storage', async () => {
      await useWhatsNewStore.getState().dismissSectionsChanged('owed');
      expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual(['owed']);
      expect(await getSetting(SECTIONS_CHANGED_KEY)).not.toBeNull();

      await clearAccountData({ clear: () => {} });

      expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual([]);
      expect(await getSetting(SECTIONS_CHANGED_KEY)).toBeNull();
    });

    it('lets the card return after the wipe for a dismissal made before it', async () => {
      await setSetting(SECTIONS_CHANGED_KEY, JSON.stringify(['owed', 'final']));
      await useWhatsNewStore.getState().initialise();
      expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual(['owed', 'final']);

      await clearAccountData({ clear: () => {} });
      await useWhatsNewStore.getState().initialise();

      expect(useWhatsNewStore.getState().sectionsChangedDismissed).toEqual([]);
    });
  });
});

describe('wipeInsightFingerprint', () => {
  beforeAll(() => {
    useVariant('@/shared/storage/settingsStorage', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@react-native-async-storage/async-storage', 2);
    useVariant('@/shared/native/engine', 2);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: the insight fingerprint is the set of insight ids the athlete has
   * already been shown, and several of those ids are constants rather than being
   * keyed to anything the athlete owns: `hrv_trend`, `period_comparison-volume`,
   * `fitness_milestone-ftp`, `fitness_milestone-pace`,
   * `fitness_milestone-swim-pace` and `stale_pr-group`. The account wipe clears
   * the library, the profile and the caches and leaves the fingerprint.
   *
   * Expected behaviour: the wipe clears it too, so the next athlete's constant-id
   * insights are new to them.
   */

  beforeEach(() => {
    mockSettings.clear();
    mockAsyncStorage.clear();
    (getEngine as jest.Mock).mockReturnValue(null);
    jest.mocked(isEngineReady).mockReturnValue(false);
    jest.mocked(registerPushToken).mockClear();
  });

  describe('an account wipe and the insights the next athlete has never seen', () => {
    it('forgets the fingerprint the previous athlete left', async () => {
      await writeInsightFingerprint('fitness_milestone-ftp|hrv_trend|period_comparison-volume');
      expect(await readInsightFingerprint()).not.toBe('');

      await clearAccountData({ clear: () => {} });

      expect(await readInsightFingerprint()).toBe('');
    });

    it('forgets the in-memory insight state on account deletion', async () => {
      useInsightsStore.setState({
        lastSeenFingerprint: 'hrv_trend',
        hasNewInsights: true,
      });
      await clearAccountData({ clear: () => {} });
      expect(useInsightsStore.getState().lastSeenFingerprint).toBe('');
      expect(useInsightsStore.getState().hasNewInsights).toBe(false);
    });

    it('deletes the record archive the device backup would carry', async () => {
      const FileSystem = jest.requireMock('expo-file-system/legacy');
      await clearAccountData({ clear: () => {} });
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith('/mock/docs/veloq-decisions.zip', {
        idempotent: true,
      });
    });

    it("deletes the previous athlete's local backups", async () => {
      const FileSystem = jest.requireMock('expo-file-system/legacy');
      await clearAccountData({ clear: () => {} });
      expect(FileSystem.deleteAsync).toHaveBeenCalledWith('/mock/docs/backups/', {
        idempotent: true,
      });
    });

    it("removes the previous athlete's WebDAV credentials", async () => {
      await setWebdavConfig('https://example.com/dav', 'athlete-a', 'secret');
      expect(getWebdavConfig()?.username).toBe('athlete-a');
      await clearAccountData({ clear: () => {} });
      expect(getWebdavConfig()).toBeNull();
      for (const key of [
        'veloq-webdav-url',
        'veloq-webdav-username',
        'veloq-webdav-password',
        'veloq-webdav-plain-lan',
      ]) {
        expect(await SecureStore.getItemAsync(key)).toBeNull();
      }
    });

    it('deletes a key queued offline, so a reconnect cannot sign its owner in', async () => {
      // Items live in an access group. A read or delete that names none matches every group, one
      // that names a group matches only that group, as the iOS keychain does.
      const SHARED = 'group.com.veloq.app';
      const APP = 'app-own';
      const keychain = new Map<string, string>();
      const slot = (group: string, key: string) => `${group}\u0000${key}`;
      const groupsFor = (options?: { accessGroup?: string }) =>
        options?.accessGroup ? [options.accessGroup] : [SHARED, APP];
      jest
        .mocked(SecureStore.setItemAsync)
        .mockImplementation(async (key, value, options?: { accessGroup?: string }) => {
          keychain.set(slot(options?.accessGroup ?? APP, key), value);
        });
      jest
        .mocked(SecureStore.getItemAsync)
        .mockImplementation(async (key, options?: { accessGroup?: string }) => {
          for (const group of groupsFor(options)) {
            const value = keychain.get(slot(group, key));
            if (value !== undefined) return value;
          }
          return null;
        });
      jest
        .mocked(SecureStore.deleteItemAsync)
        .mockImplementation(async (key, options?: { accessGroup?: string }) => {
          for (const group of groupsFor(options)) keychain.delete(slot(group, key));
        });
      await savePendingApiKey('queued-key');
      expect(await readPendingApiKey()).toBe('queued-key');

      await clearAccountData({ clear: () => {} });

      expect(await readPendingApiKey()).toBeNull();
      jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
      jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
      jest.mocked(SecureStore.deleteItemAsync).mockResolvedValue(undefined);
    });

    it('leaves backup unconfigured after deleting the account', async () => {
      const engineSettings = new Map([
        ['__backup_backend', 'webdav'],
        ['__auto_backup_enabled', '1'],
      ]);
      (getEngine as jest.Mock).mockReturnValue({
        clear: jest.fn(async () => {}),
        getSetting: (key: string) => engineSettings.get(key) ?? null,
        setSetting: (key: string, value: string) => engineSettings.set(key, value),
        deleteSetting: (key: string) => engineSettings.delete(key),
      });
      try {
        await clearAccountData({ clear: () => {} });
        expect(engineSettings.has('__backup_backend')).toBe(false);
        expect(isAutoBackupEnabled()).toBe(false);
      } finally {
        (getEngine as jest.Mock).mockReturnValue(null);
      }
    });

    it('resets consent while keeping an owed unregister', async () => {
      useNotificationPreferences.setState({
        enabled: true,
        privacyAccepted: true,
        pendingUnregister: true,
        pendingUnregisterAthleteId: 'athlete-a',
      });
      await clearAccountData({ clear: () => {} });
      const state = useNotificationPreferences.getState();
      expect(state.enabled).toBe(false);
      expect(state.privacyAccepted).toBe(false);
      expect(state.pendingUnregister).toBe(true);
      expect(state.pendingUnregisterAthleteId).toBe('athlete-a');
    });

    it('does not register the next athlete without their consent', async () => {
      useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
      await clearAccountData({ clear: () => {} });
      await useAuthStore.getState().setOAuthCredentials('token-b', 'athlete-b');
      expect(registerPushToken).not.toHaveBeenCalled();
      expect(useNotificationPreferences.getState().privacyAccepted).toBe(false);
    });

    it('leaves no account change prompt after deleting an open library', async () => {
      const engineSettings = new Map([['__demo_library', '1']]);
      let count = 24;
      const engine = {
        clear: jest.fn(async () => {
          engineSettings.delete('__demo_library');
          count = 0;
        }),
        getAthleteProfile: () => null,
        getActivityCount: () => 0,
        getStats: () => ({ activityCount: 0, libraryCount: count }),
        getSetting: (key: string) => engineSettings.get(key) ?? null,
        setSetting: (key: string, value: string) => engineSettings.set(key, value),
        deleteSetting: (key: string) => engineSettings.delete(key),
      };
      (getEngine as jest.Mock).mockReturnValue(engine);
      jest.mocked(isEngineReady).mockReturnValue(true);
      await rememberDemoLibrary();

      await clearAccountData({ clear: () => {} });

      expect(engine.clear).toHaveBeenCalled();
      expect(await readDemoLibraryMirror()).toBe(false);
      expect(await demoEntryAction()).toBe('keep');
      expect(accountChangeAction(await readLibraryOnDevice(), 'athlete-b')).toBe('keep');
      jest.mocked(isEngineReady).mockReturnValue(false);
      expect(await demoEntryAction()).toBe('keep');
      expect(accountChangeAction(await readLibraryOnDevice(), 'athlete-b')).toBe('keep');
    });
  });
});

describe('wipeLegacyStorageKey', () => {
  beforeAll(() => {
    useVariant('@/shared/storage/settingsStorage', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@react-native-async-storage/async-storage', 3);
    useVariant('@/shared/native/engine', 3);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: sign-out and the account wipe awaited an AsyncStorage removal of a
   * key nothing writes.
   *
   * Expected behaviour: neither path touches AsyncStorage.
   */

  describe('sign-out storage', () => {
    beforeEach(() => jest.clearAllMocks());

    it('clearAuthOnly removes nothing from AsyncStorage', async () => {
      await clearAuthOnly({ clear: jest.fn() });
      expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    });

    it('clearAccountData removes nothing from AsyncStorage', async () => {
      await clearAccountData({ clear: jest.fn() }).catch(() => undefined);
      expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
    });
  });
});
