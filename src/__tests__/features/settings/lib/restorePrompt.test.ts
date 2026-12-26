import { Platform } from 'react-native';
import {
  answerRestorePrompt,
  findNewestBackup,
  restorePromptDue,
  offerRestorePrompt,
} from '@/features/settings/lib/backup/restorePrompt';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides(
        require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        )
      ),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/storage/platformRecord', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage/platformRecord', [
    () => ({ platformRecordUri: () => null }),
    () => ({
      platformRecordUri: (sealed = false) =>
        sealed ? 'file:///docs/veloq-decisions.sealed' : 'file:///docs/veloq-decisions.zip',
    }),
  ])
);

jest.mock('@/features/settings/lib/autobackup/webdavConfig', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/webdavConfig',
    [
      () => ({
        initWebdavConfig: async () => {},
        getWebdavConfig: () => null,
      }),
      () => ({
        initWebdavConfig: async () => {},
        getWebdavConfig: () =>
          mockWebdavConfigured ? { url: 'https://example.invalid/dav' } : null,
      }),
    ]
  )
);

jest.mock('@/features/settings/lib/autobackup/backends', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends',
    [
      () => {
        const { Platform: platform } = jest.requireActual('react-native');
        return {
          webdavBackend: { listBackups: async () => [] },
          googleDriveBackend: { isAvailable: async () => false, listBackups: async () => [] },
          icloudBackend: { listBackups: () => mockIcloudList() },
          isIcloudSupported: () => platform.OS === 'ios',
        };
      },
      () => ({
        webdavBackend: { id: 'webdav', listBackups: async () => mockWebdav },
        googleDriveBackend: {
          id: 'google-drive',
          isAvailable: async () => true,
          listBackups: async () => mockDrive,
        },
        icloudBackend: { id: 'icloud', listBackups: async () => [] },
        isIcloudSupported: () => false,
      }),
    ]
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({
        getSetting: (key: string) => mockSettings.get(key) ?? null,
        setSetting: (key: string, value: string) => mockSettings.set(key, value),
        sealedKeyId: async () => new Uint8Array([9, 9, 9, 9]).buffer,
      }),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => ({ getSetting: () => null, setSetting: () => {} }),
    }),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => jest.requireActual('expo-file-system/legacy'),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      getInfoAsync: async (uri: string) =>
        uri.endsWith('.sealed') ? mockSealedRecord : mockRecord,
    }),
  ])
);

jest.mock('@/features/settings/lib/backup/backup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/backup/backup',
    [
      () => jest.requireActual('@/features/settings/lib/backup/backup'),
      () => ({
        checkRecordBackup: async (uri: string) => {
          mockCheckedUris.push(uri);
          if (mockRecordRefused) throw new Error('another athlete');
          const { FfiRecordAccount, FfiSourceKind } = require('veloqrs');
          return {
            writtenAt: mockRecordWrittenAt,
            account: FfiRecordAccount.Matched,
            accountKinds: [FfiSourceKind.Intervals],
            names: 0,
            settings: 0,
            decisions: 0,
          };
        },
      }),
    ]
  )
);

const mockSettings = new Map<string, string>();

const mockIcloudList = jest.fn(async (): Promise<unknown[]> => []);

const os = Platform.OS;

let mockRecord: { exists: boolean; size?: number; modificationTime?: number } = { exists: false };

let mockSealedRecord: { exists: boolean; size?: number; modificationTime?: number } = {
  exists: false,
};

const mockCheckedUris: string[] = [];

let mockRecordRefused = false;

let mockRecordWrittenAt: string | null = null;

let mockWebdav: unknown[] = [];

let mockDrive: unknown[] = [];

let mockWebdavConfigured = true;

const entry = (id: string, timestamp: string) => ({
  id,
  timestamp,
  sizeBytes: 2_400_000,
  appVersion: '0.4.0',
});

afterAll(settleVariants);

describe('restorePrompt', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage/platformRecord', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
    useVariant('@/features/settings/lib/autobackup/backends', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/features/settings/lib/backup/backup', 0);
  });

  /**
   * Scenario: an athlete signs in to an empty library on a phone with no device
   * backup, or whose device-backup record zip the engine refused. Their backups
   * may be in a file or on a WebDAV server, and nothing else tells them so.
   *
   * Expected behaviour: the first signed-in launch on an empty library offers a
   * restore once, and only when a backup was found, which on iPhone includes
   * Veloq's own iCloud Drive folder after a reinstall. With none found nothing
   * opens. A library that holds
   * activities, a record already applied or answered, and a prompt that was
   * dismissed are never offered it again.
   */

  beforeEach(() => {
    mockSettings.clear();
    mockIcloudList.mockReset();
    mockIcloudList.mockResolvedValue([]);
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  });

  describe('the restore prompt on an empty library', () => {
    it('is due when the library is empty, a backup was found and nothing has answered it', () => {
      expect(restorePromptDue(0, true)).toBe(true);
    });

    it('is not due on a first launch where no backup was found', () => {
      expect(restorePromptDue(0, false)).toBe(false);
    });

    it('is not due on a library that holds activities', () => {
      expect(restorePromptDue(1, true)).toBe(false);
    });

    it('is not due once a platform record was applied or this library wrote one', () => {
      mockSettings.set('__platform_record_answered', '1');
      expect(restorePromptDue(0, true)).toBe(false);
    });

    it('is not due on a library that holds activities, whatever sealed record waits on the phone', () => {
      expect(restorePromptDue(40, true)).toBe(false);
    });

    it('never returns once it is dismissed', () => {
      expect(restorePromptDue(0, true)).toBe(true);
      answerRestorePrompt();
      expect(restorePromptDue(0, true)).toBe(false);
      expect(restorePromptDue(0, true)).toBe(false);
    });
  });

  describe('the offer on the feed', () => {
    const drive = [entry('veloq-2026-12-24.zip', '2026-12-24T13:50:00.000Z')];

    beforeEach(() => {
      useVariant('@/features/settings/lib/autobackup/backends', 1);
      useVariant('@/shared/storage/platformRecord', 1);
      mockDrive = drive;
      useWhatsNewStore.getState().setRestoreOffer(null);
    });

    afterEach(() => {
      useVariant('@/features/settings/lib/autobackup/backends', 0);
      useVariant('@/shared/storage/platformRecord', 0);
      mockDrive = [];
    });

    const offered = () => useWhatsNewStore.getState().restoreOffer;

    it('names nothing on a library in use, though a sealed record from another library waits', async () => {
      mockSealedRecord = { exists: true, size: 900, modificationTime: 1_700_000_000 };
      await offerRestorePrompt(40, () => true);
      expect(offered()).toBeNull();
    });

    it('names nothing when the launch could not count the library', async () => {
      await offerRestorePrompt(null, () => true);
      expect(offered()).toBeNull();
    });

    it('names the Drive backup on an empty library', async () => {
      await offerRestorePrompt(0, () => true);
      expect(offered()).toMatchObject({ source: 'googleDrive' });
    });
  });

  describe('a backup found after a reinstall on iPhone', () => {
    const zip = { id: 'veloq-2026-06-10T08-00-00-000Z.zip', timestamp: '2026-06-10T08:00:00.000Z' };

    it('is found in Veloq’s iCloud Drive folder with nothing set up', async () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      mockIcloudList.mockResolvedValue([zip]);
      await expect(findNewestBackup()).resolves.toMatchObject({ source: 'icloud', entry: zip });
    });

    it('is not found in an empty folder, or when iCloud cannot be reached', async () => {
      Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
      await expect(findNewestBackup()).resolves.toBeNull();
      mockIcloudList.mockRejectedValue(new Error('iCloud is not available'));
      await expect(findNewestBackup()).resolves.toBeNull();
    });

    it('is never looked for on Android', async () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
      mockIcloudList.mockResolvedValue([zip]);
      await expect(findNewestBackup()).resolves.toBeNull();
      expect(mockIcloudList).not.toHaveBeenCalled();
    });
  });
});

describe('findNewestBackup', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/storage/platformRecord', 1);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 1);
    useVariant('@/features/settings/lib/autobackup/backends', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('@/features/settings/lib/backup/backup', 1);
  });

  /**
   * Scenario: an empty library on a phone where backups can be seen in several
   * places at once: the device backup's record zip, a WebDAV server and Google
   * Drive.
   *
   * Expected behaviour: the offer names the one backup it would restore, the
   * newest of all of them, with where it was found, so the card can say what it
   * found rather than that nothing was. With nothing anywhere it finds nothing.
   */

  beforeEach(() => {
    mockRecord = { exists: true, size: 1_200_000, modificationTime: Date.UTC(2026, 5, 1) / 1000 };
    mockSealedRecord = { exists: false };
    mockCheckedUris.length = 0;
    mockRecordRefused = false;
    mockRecordWrittenAt = null;
    mockWebdav = [
      entry('dav-new.zip', '2026-06-08T06:30:00.000Z'),
      entry('dav-old.zip', '2026-05-01T06:30:00.000Z'),
    ];
    mockDrive = [entry('drive.zip', '2026-06-04T18:10:00.000Z')];
    mockWebdavConfigured = true;
  });

  describe('the newest backup the restore offer names', () => {
    it('is the newest across the record zip, WebDAV and Google Drive, with its source', async () => {
      const found = await findNewestBackup();
      expect(found?.source).toBe('webdav');
      expect(found?.entry.id).toBe('dav-new.zip');
      expect(found?.backend?.id).toBe('webdav');
    });

    it('names Google Drive when its backup is the newest', async () => {
      mockDrive = [entry('drive.zip', '2026-06-09T18:10:00.000Z')];
      const found = await findNewestBackup();
      expect(found?.source).toBe('googleDrive');
      expect(found?.entry.id).toBe('drive.zip');
    });

    it('names the device backup when its record zip is the newest, with its size and time', async () => {
      mockRecord = { exists: true, size: 1_200_000, modificationTime: Date.UTC(2026, 6, 1) / 1000 };
      mockRecordWrittenAt = '2026-07-01T00:00:00.000Z';
      const found = await findNewestBackup();
      expect(found?.source).toBe('device');
      expect(found?.backend).toBeNull();
      expect(found?.entry.sizeBytes).toBe(1_200_000);
      expect(found?.entry.timestamp).toBe('2026-07-01T00:00:00.000Z');
    });

    it('dates the device backup from the time its record says it was written', async () => {
      // The platform's restore rewrites the file time: the original seconds read
      // as milliseconds, a date in January 1970.
      mockRecord = { exists: true, size: 1_200_000, modificationTime: 1_790_856 };
      mockRecordWrittenAt = '2026-10-01T12:00:00.000Z';
      mockWebdav = [entry('dav.zip', '2026-09-30T06:30:00.000Z')];
      mockDrive = [];
      const found = await findNewestBackup();
      expect(found?.source).toBe('device');
      expect(found?.entry.timestamp).toBe('2026-10-01T12:00:00.000Z');
    });

    it('names no date for a record that carries no time of its own', async () => {
      mockRecord = { exists: true, size: 1_200_000, modificationTime: Date.UTC(2026, 6, 1) / 1000 };
      mockRecordWrittenAt = null;
      const found = await findNewestBackup();
      expect(found?.source).toBe('device');
      expect(found?.entry.timestamp).toBe('');
      expect(found?.entry.sizeBytes).toBe(1_200_000);
    });

    describe('a record with no time of its own, whose file time the platform scrambled', () => {
      // 1,790,856,000 s, 2026-10-01T12:00Z, read back as milliseconds.
      const scrambled = { exists: true, size: 1_200_000, modificationTime: 1_790_856 };

      beforeEach(() => {
        mockRecord = scrambled;
        mockRecordWrittenAt = null;
        mockDrive = [];
      });

      it('names no 1970 date', async () => {
        mockWebdav = [];
        const found = await findNewestBackup();
        expect(found?.source).toBe('device');
        expect(found?.entry.timestamp).toBe('');
      });

      it('ranks above a dated backup from an earlier day', async () => {
        mockWebdav = [entry('dav.zip', '2026-09-30T23:30:00.000Z')];
        const found = await findNewestBackup();
        expect(found?.source).toBe('device');
      });

      it('ranks below a dated backup from the same day, even one written earlier that day', async () => {
        mockWebdav = [entry('dav.zip', '2026-10-01T00:00:00.000Z')];
        const found = await findNewestBackup();
        expect(found?.source).toBe('webdav');
      });

      it('ranks below any dated backup when its file time cannot be read back', async () => {
        mockRecord = { exists: true, size: 1_200_000, modificationTime: 12 };
        mockWebdav = [entry('dav.zip', '2025-01-01T00:00:00.000Z')];
        const found = await findNewestBackup();
        expect(found?.source).toBe('webdav');
      });

      it('is still offered when it is the only backup and its time cannot be read back', async () => {
        mockRecord = { exists: true, size: 1_200_000 };
        mockWebdav = [];
        const found = await findNewestBackup();
        expect(found?.source).toBe('device');
        expect(found?.entry.timestamp).toBe('');
      });
    });

    describe('a sealed device record', () => {
      const sealedUri = 'file:///docs/veloq-decisions.sealed';

      beforeEach(() => {
        mockRecord = { exists: false };
        mockSealedRecord = {
          exists: true,
          size: 1_200_000,
          modificationTime: Date.UTC(2026, 6, 1) / 1000,
        };
        mockWebdav = [];
        mockDrive = [];
      });

      it('is offered when it is the only record on the phone', async () => {
        const found = await findNewestBackup();
        expect(found?.source).toBe('device');
        expect(found?.backend).toBeNull();
        expect(found?.entry.id).toBe(sealedUri);
        expect(found?.entry.sizeBytes).toBe(1_200_000);
      });

      it('is dated from its file time, since the time it names is sealed inside it', async () => {
        const found = await findNewestBackup();
        expect(found?.entry.timestamp).toBe('');
        expect(found?.rankedAt).toBe(Date.UTC(2026, 6, 1) - 1);
      });

      it('is not opened to build the offer, so no recovery key is asked for', async () => {
        await findNewestBackup();
        expect(mockCheckedUris).not.toContain(sealedUri);
      });

      it('is preferred to a plain zip left beside it', async () => {
        mockRecord = { exists: true, size: 900_000, modificationTime: Date.UTC(2026, 5, 1) / 1000 };
        const found = await findNewestBackup();
        expect(found?.entry.id).toBe(sealedUri);
      });

      it('is not offered when its file is empty', async () => {
        mockSealedRecord = { exists: true, size: 0, modificationTime: Date.UTC(2026, 6, 1) / 1000 };
        await expect(findNewestBackup()).resolves.toBeNull();
      });
    });

    it('skips a record zip the engine would refuse to restore', async () => {
      mockWebdav = [];
      mockDrive = [];
      mockRecord = { exists: true, size: 1_200_000, modificationTime: Date.UTC(2026, 6, 1) / 1000 };
      mockRecordRefused = true;
      await expect(findNewestBackup()).resolves.toBeNull();
    });

    it('is null when nothing is found anywhere', async () => {
      mockRecord = { exists: false };
      mockWebdav = [];
      mockDrive = [];
      await expect(findNewestBackup()).resolves.toBeNull();
    });

    it('still finds Drive when WebDAV is not set up', async () => {
      mockWebdavConfigured = false;
      mockRecord = { exists: false };
      const found = await findNewestBackup();
      expect(found?.source).toBe('googleDrive');
    });
  });
});
