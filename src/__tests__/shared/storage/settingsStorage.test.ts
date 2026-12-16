import {
  setSetting,
  getSetting,
  removeSetting,
  flushSettingWrites,
} from '@/shared/storage/settingsStorage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        setSettings: mockSetSettings,
        getSetting: mockGetSetting,
        deleteSetting: mockDeleteSetting,
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () =>
        mockEngineAbsent
          ? null
          : {
              getSetting: mockGetSetting,
              setSetting: jest.fn(),
              setSettings: jest.fn(),
              deleteSetting: jest.fn(),
            },
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngineSettingsStorageColdStart,
    }),
  ])
);

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@react-native-async-storage/async-storage',
    [
      () => ({
        setItem: jest.fn().mockResolvedValue(undefined),
        getItem: jest.fn().mockResolvedValue(null),
        removeItem: jest.fn().mockResolvedValue(undefined),
      }),
      () => ({
        setItem: jest.fn().mockResolvedValue(undefined),
        getItem: (...args: string[]) => mockGetItem(...args),
        removeItem: jest.fn().mockResolvedValue(undefined),
      }),
      () => ({
        setItem: (...args: string[]) => mockSetItem(...args),
        getItem: (...args: string[]) => mockGetItem(...args),
        removeItem: (...args: string[]) => mockRemoveItem(...args),
      }),
    ]
  )
);

jest.mock('@/shared/native/backupExclusion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/backupExclusion',
    [
      () => jest.requireActual('@/shared/native/backupExclusion'),
      () => ({
        excludeExistingFromBackup: jest.fn(() => true),
      }),
    ],
    1
  )
);

jest.mock('expo-file-system', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system',
    [
      () => jest.requireActual('expo-file-system'),
      () => ({
        File: class {
          uri: string;
          constructor(uri: string) {
            this.uri = uri;
          }
          get exists() {
            return false;
          }
          create() {}
        },
      }),
    ],
    1
  )
);

const mockSetSettings = jest.fn().mockReturnValue(3);

const mockGetSetting = jest.fn().mockReturnValue(undefined);

const mockDeleteSetting = jest.fn();

const mockGetItem = jest.fn().mockResolvedValue(null);

let mockEngineAbsent = false;

const SENTINEL = '__settings_migrated';

function loadStorage(): typeof import('@/shared/storage/settingsStorage') {
  let mod!: typeof import('@/shared/storage/settingsStorage');
  jest.isolateModules(() => {
    mod = require('@/shared/storage/settingsStorage');
  });
  return mod;
}

function migrated(done: boolean): void {
  mockGetSetting.mockImplementation((key: string) => (key === SENTINEL && done ? '1' : undefined));
}

const DB = '/library/routes.db';

let mockSentinelPresent = false;

const mockEngine = {
  getSetting: jest.fn((key: string) => (key === SENTINEL && mockSentinelPresent ? '1' : undefined)),
  setSetting: jest.fn(),
  setSettings: jest.fn(),
  deleteSetting: jest.fn(),
  initWithPath: jest.fn(() => true),
};

function load(): {
  storage: typeof import('@/shared/storage/settingsStorage');
  library: typeof import('@/shared/storage/routeDbLocation');
} {
  let mods!: {
    storage: typeof import('@/shared/storage/settingsStorage');
    library: typeof import('@/shared/storage/routeDbLocation');
  };
  jest.isolateModules(() => {
    mods = {
      storage: require('@/shared/storage/settingsStorage'),
      library: require('@/shared/storage/routeDbLocation'),
    };
  });
  return mods;
}

const mockSetSettingsSettingsStorageColdStart = jest.fn();

const mockSetItem = jest.fn().mockResolvedValue(undefined);

const mockRemoveItem = jest.fn().mockResolvedValue(undefined);

let mockEngineSettingsStorageColdStart: Record<string, unknown> | null = null;

afterAll(settleVariants);

describe('settingsStorage', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('expo-file-system', 1);
  });

  describe('settingsCoalescing', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@react-native-async-storage/async-storage', 0);
      useVariant('@/shared/native/backupExclusion', 0);
      useVariant('expo-file-system', 0);
    });

    /**
     * Scenario: a launch restores a dozen stores, each persisting what it just
     * read, and every write is its own durable commit on the thread that asked.
     *
     * Expected behaviour: writes issued in the same tick reach the engine as one
     * batch, each key keeps its last value, and a caller that awaits its write
     * still knows when the value is stored.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      mockSetSettings.mockReturnValue(3);
    });

    describe('settings written in one tick', () => {
      vaultIt('reach the engine as a single batch', async () => {
        await Promise.all([
          setSetting('theme', 'dark'),
          setSetting('units', 'metric'),
          setSetting('sport', 'Ride'),
        ]);

        expect(mockSetSettings).toHaveBeenCalledTimes(1);
        expect(mockSetSettings).toHaveBeenCalledWith([
          { key: 'theme', value: 'dark' },
          { key: 'units', value: 'metric' },
          { key: 'sport', value: 'Ride' },
        ]);
      });

      it('keep the last value written for a key', async () => {
        await Promise.all([setSetting('theme', 'dark'), setSetting('theme', 'light')]);

        expect(mockSetSettings).toHaveBeenCalledWith([{ key: 'theme', value: 'light' }]);
      });

      vaultIt('do not leak into the next tick', async () => {
        await setSetting('theme', 'dark');
        await setSetting('units', 'metric');

        expect(mockSetSettings).toHaveBeenCalledTimes(2);
      });

      it('resolve their callers even when the engine throws', async () => {
        mockSetSettings.mockImplementation(() => {
          throw new Error('database is locked');
        });

        await expect(setSetting('theme', 'dark')).resolves.toBe(false);
      });

      it('are all on disk once the flush is awaited', async () => {
        const pending = setSetting('theme', 'dark');
        await flushSettingWrites();

        expect(mockSetSettings).toHaveBeenCalledTimes(1);
        await pending;
      });

      it('are readable before the batch has been committed', async () => {
        const pending = setSetting('theme', 'dark');

        await expect(getSetting('theme')).resolves.toBe('dark');
        await pending;
      });

      it('do not resurrect a key removed in the same tick', async () => {
        const pending = setSetting('theme', 'dark');
        await removeSetting('theme');
        await pending;

        expect(mockSetSettings).not.toHaveBeenCalledWith([{ key: 'theme', value: 'dark' }]);
        expect(mockDeleteSetting).toHaveBeenCalledWith('theme');
      });
    });
  });

  describe('settingsStorageAbsentKey', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@react-native-async-storage/async-storage', 1);
      useVariant('@/shared/native/backupExclusion', 0);
      useVariant('expo-file-system', 0);
    });

    /**
     * Scenario: a launch restores seventeen stores, each reading its key through
     * `getSetting`. Most keys have never been written on a fresh install.
     *
     * Expected behaviour: once the one-time AsyncStorage to SQLite migration has
     * run, an absent key is absent. Consulting AsyncStorage for it is an async
     * bridge round trip per key per launch that can never find anything.
     */

    /** Fresh module state per case: the sentinel is cached once it is seen. */

    /** The engine answers the sentinel and nothing else. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockEngineAbsent = false;
      mockGetItem.mockResolvedValue(null);
    });

    describe('an absent setting after the migration', () => {
      vaultIt('does not reach AsyncStorage', async () => {
        migrated(true);
        const { getSetting } = loadStorage();

        await expect(getSetting('veloq-debug-mode')).resolves.toBeNull();
        expect(mockGetItem).not.toHaveBeenCalled();
      });

      vaultIt('costs one sentinel read however many keys a launch asks for', async () => {
        migrated(true);
        const { getSetting } = loadStorage();

        for (const key of ['a', 'b', 'c', 'd', 'e']) await getSetting(key);

        const sentinelReads = mockGetSetting.mock.calls.filter(([key]) => key === SENTINEL).length;
        expect(sentinelReads).toBe(1);
      });

      it('still reads AsyncStorage before the migration has run', async () => {
        migrated(false);
        mockGetItem.mockResolvedValue('dark');
        const { getSetting } = loadStorage();

        await expect(getSetting('veloq-theme-preference')).resolves.toBe('dark');
        expect(mockGetItem).toHaveBeenCalledWith('veloq-theme-preference');
      });

      vaultIt(
        'stops reaching AsyncStorage as soon as the migration lands mid-session',
        async () => {
          migrated(false);
          const { getSetting } = loadStorage();
          await getSetting('veloq-debug-mode');
          expect(mockGetItem).toHaveBeenCalledTimes(1);

          migrated(true);
          await getSetting('veloq-debug-mode');

          expect(mockGetItem).toHaveBeenCalledTimes(1);
        }
      );

      /** A stored value is a stored value, and the sentinel never gets a look in. */
      it('answers a key the engine holds without consulting the sentinel', async () => {
        mockGetSetting.mockImplementation((key: string) => (key === SENTINEL ? '1' : 'stored'));
        const { getSetting } = loadStorage();

        await expect(getSetting('veloq-unit-preference')).resolves.toBe('stored');
        expect(mockGetSetting).toHaveBeenCalledTimes(1);
      });

      /** With no engine at all there is nothing to trust, so the fallback stands. */
      it('reads AsyncStorage when the engine is not open', async () => {
        mockEngineAbsent = true;
        mockGetItem.mockResolvedValue('en-AU');
        const { getSetting } = loadStorage();

        await expect(getSetting('veloq-language-preference')).resolves.toBe('en-AU');
      });
    });
  });

  describe('settingsStorageLatchAfterReopen', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 2);
      useVariant('@react-native-async-storage/async-storage', 1);
      useVariant('@/shared/native/backupExclusion', 1);
      useVariant('expo-file-system', 1);
    });

    /**
     * Scenario: the library is reopened in the same process, by a wipe, a snapshot
     * rollback or an identity change. The engine handle is the same singleton, but
     * the database under it is a different file, and the new one has never run the
     * AsyncStorage to SQLite migration.
     *
     * Expected behaviour: once a reopen lands on a library with no migration
     * sentinel, an absent preference is asked of AsyncStorage again, as it is on a
     * fresh install. A migrated library keeps the cached answer.
     */

    /** Both modules come from one registry, so the reopen reaches the same latch the read consults. */

    beforeEach(() => {
      jest.clearAllMocks();
      mockGetItem.mockResolvedValue(null);
      mockSentinelPresent = false;
    });

    describe('a preference read after the library is reopened', () => {
      it('is asked of AsyncStorage when the new library has no migration sentinel', async () => {
        mockSentinelPresent = true;
        const { storage, library } = load();
        await storage.getSetting('veloq-debug-mode');

        mockSentinelPresent = false;
        library.openLibrary(mockEngine, DB);
        mockGetItem.mockResolvedValueOnce('dark');

        await expect(storage.getSetting('veloq-theme-preference')).resolves.toBe('dark');
        expect(mockGetItem).toHaveBeenCalledWith('veloq-theme-preference');
      });

      it('stops reaching AsyncStorage once the migration lands on the reopened library', async () => {
        mockSentinelPresent = true;
        const { storage, library } = load();
        await storage.getSetting('veloq-debug-mode');

        mockSentinelPresent = false;
        library.openLibrary(mockEngine, DB);
        await storage.getSetting('veloq-theme-preference');
        expect(mockGetItem).toHaveBeenCalledTimes(1);

        mockSentinelPresent = true;
        await storage.getSetting('veloq-unit-preference');

        expect(mockGetItem).toHaveBeenCalledTimes(1);
      });

      it('keeps the cached answer across a reopen of a library already migrated', async () => {
        mockSentinelPresent = true;
        const { storage, library } = load();
        await storage.getSetting('veloq-debug-mode');

        library.openLibrary(mockEngine, DB);
        await storage.getSetting('veloq-theme-preference');

        expect(mockGetItem).not.toHaveBeenCalled();
      });
    });
  });
});

describe('settingsStorageColdStart', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 3);
    useVariant('@react-native-async-storage/async-storage', 2);
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('expo-file-system', 0);
  });

  /**
   * Scenario: a signed-out launch, a failed open or an unloaded native module
   * leaves the engine unopened, so preference reads and writes have no SQLite.
   * The handle may be null, or the singleton whose `getSetting` answers
   * `undefined` and whose `setSettings` returns 0.
   *
   * Expected behaviour: AsyncStorage answers those reads and keeps those writes.
   * Treating the fallback as transitional would empty every preference on those
   * launches with nothing failing loudly to say so.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockEngineSettingsStorageColdStart = null;
  });

  describe('a preference read before the engine exists', () => {
    it('is answered by AsyncStorage', async () => {
      mockGetItem.mockResolvedValueOnce('dark');
      const storage = loadStorage();

      await expect(storage.getSetting('theme')).resolves.toBe('dark');
      expect(mockGetItem).toHaveBeenCalledWith('theme');
    });

    vaultIt('is answered as absent when AsyncStorage has nothing either', async () => {
      const storage = loadStorage();
      await expect(storage.getSetting('theme')).resolves.toBeNull();
    });
  });

  describe('a preference write before the engine exists', () => {
    it('is kept by AsyncStorage, though SQLite drops it', async () => {
      const storage = loadStorage();

      await storage.setSetting('theme', 'dark');

      expect(mockSetItem).toHaveBeenCalledWith('theme', 'dark');
      expect(mockSetSettingsSettingsStorageColdStart).not.toHaveBeenCalled();
    });

    it('is readable back in the same session once the engine arrives empty', async () => {
      const storage = loadStorage();
      await storage.setSetting('units', 'metric');

      mockEngineSettingsStorageColdStart = {
        getSetting: () => undefined,
        setSettings: mockSetSettingsSettingsStorageColdStart,
      };
      mockGetItem.mockResolvedValueOnce('metric');

      await expect(storage.getSetting('units')).resolves.toBe('metric');
    });

    it('is removed from AsyncStorage even with no engine to remove it from', async () => {
      const storage = loadStorage();
      await storage.removeSetting('theme');
      expect(mockRemoveItem).toHaveBeenCalledWith('theme');
    });
  });

  describe('an engine handle that has not opened', () => {
    it('answers reads from AsyncStorage when getSetting is undefined', async () => {
      mockEngineSettingsStorageColdStart = { getSetting: () => undefined, setSettings: () => 0 };
      mockGetItem.mockResolvedValueOnce('dark');
      const storage = loadStorage();

      await expect(storage.getSetting('theme')).resolves.toBe('dark');
    });

    it('says when the library refused a write', async () => {
      mockEngineSettingsStorageColdStart = {
        getSetting: () => undefined,
        setSettings: () => {
          throw new Error('database is locked');
        },
      };
      const storage = loadStorage();

      const written = storage.setSetting('theme', 'dark');
      await expect(storage.flushSettingWrites()).resolves.toBe(false);
      await expect(written).resolves.toBe(false);
    });

    it('tells the screen once and leaves the mirror as it was', async () => {
      mockEngineSettingsStorageColdStart = {
        getSetting: () => undefined,
        setSettings: () => {
          throw new Error('database is locked');
        },
      };
      const storage = loadStorage();
      const refused = jest.fn();
      storage.onSettingRefused(refused);

      await Promise.all([
        storage.setSetting('theme', 'dark'),
        storage.setSetting('units', 'metric'),
      ]);

      expect(refused).toHaveBeenCalledTimes(1);
      expect(mockSetItem).not.toHaveBeenCalled();
    });

    it('keeps a write in AsyncStorage when setSettings returns 0', async () => {
      mockEngineSettingsStorageColdStart = {
        getSetting: () => undefined,
        setSettings: mockSetSettingsSettingsStorageColdStart.mockReturnValue(0),
      };
      const storage = loadStorage();

      await storage.setSetting('theme', 'dark');

      expect(mockSetItem).toHaveBeenCalledWith('theme', 'dark');
      expect(mockSetSettingsSettingsStorageColdStart).toHaveBeenCalledWith([
        { key: 'theme', value: 'dark' },
      ]);
    });
  });
});
