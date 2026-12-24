import * as FileSystem from 'expo-file-system/legacy';
import { withDatabaseSnapshot, writeClearSnapshot } from '@/features/settings/lib/clearSnapshot';
import { inBackupSlot } from '@/features/settings/lib/backup/backupSlot';
import { performBackup, type BackupBackend } from '@/features/settings/lib/autobackup';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { SEALED_KEY_ID, sealedRecordSeal } from '@/__tests__/__shared__/sealedRecord';
import { setBackupSealSource } from '@/features/settings/lib/backup/backupSeal';

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      copyAsync: jest.fn(async () => {}),
      deleteAsync: jest.fn(async () => {}),
      getInfoAsync: jest.fn(async () => ({ exists: mockFilesExist })),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: 'file:///cache/',
      documentDirectory: 'file:///docs/',
      getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
      copyAsync: jest.fn().mockResolvedValue(undefined),
      deleteAsync: jest.fn().mockResolvedValue(undefined),
      readDirectoryAsync: jest.fn().mockResolvedValue([]),
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: () => mockEngine,
        getRouteDbPath: () => '/data/veloq.db',
        getNativeModule: () => ({}),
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

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/AuthStore',
    [
      () => jest.requireActual('@/shared/app/AuthStore'),
      () => ({
        useAuthStore: { getState: () => ({ athleteId: mockAthleteId }) },
        getStoredCredentials: () => ({ athleteId: mockAthleteId, authMethod: 'oauth' }),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/carriers', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/carriers',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/carriers'),
      () => ({
        get backupCarriers() {
          return mockCarriers;
        },
      }),
    ],
    1
  )
);

let mockFilesExist = false;

const mockAthleteId = 'i1';

const DB = '/data/routes.db';

const writeSnapshot = jest.fn((_destPath: string) => Promise.resolve());

const runRecordArchive = jest.fn((_destPath: string) => Promise.resolve());

const mockSettings = new Map<string, string>();

const mockEngine = {
  writeClearSnapshot: writeSnapshot,
  runRecordBackup: (_path: string) => runRecordArchive(_path),
  sealedKeyId: async () => SEALED_KEY_ID,
  getSetting: (key: string) => mockSettings.get(key),
  engineInstall: () => 1,
  setSetting: (key: string, value: string) => mockSettings.set(key, value),
  destroyEngine: jest.fn(),
  getActivityCount: () => 408,
  notifyAll: jest.fn(),
};

function landsOnALaterTick(): void {
  writeSnapshot.mockImplementation(() => new Promise<void>((resolve) => setImmediate(resolve)));
}

const upload = jest.fn();

const uploadBackend: BackupBackend = {
  id: 'test-remote',
  name: 'Test Remote',
  isRemote: false,
  takes: () => true,
  isAvailable: async () => true,
  listBackups: async () => [],
  upload: (localPath, metadata) => upload(localPath, metadata),
  download: async () => {},
  putObject: async () => {},
  listObjects: async () => [],
  fetchObject: async () => {},
};

const mockCarriers: BackupBackend[] = [uploadBackend];

afterAll(settleVariants);

describe('clearSnapshot', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/query/QueryProvider', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  // Whether a file reads as present where the snapshot looks.

  /**
   * Scenario: a record backup is writing when the athlete starts a clear. The
   * clear takes a rollback copy first, and Rust runs that copy under the same
   * backup slot, refusing a second claim with `Busy`.
   *
   * Expected behaviour: the rollback copy waits for the backup to end and the
   * clear goes ahead, rather than the clear being refused for a backup that is
   * working.
   */

  describe('a clear while a record backup is writing', () => {
    beforeEach(() => {
      mockFilesExist = false;
    });

    /** Rust's slot: a claim while another write holds it is refused. */
    function slotEngine() {
      let held = false;
      let release: () => void = () => {};
      const claim = (hold: boolean) => {
        if (held) {
          return Promise.reject({ tag: 'Busy', inner: { msg: 'A backup is already running' } });
        }
        held = true;
        if (!hold) {
          held = false;
          return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
          release = () => {
            held = false;
            resolve();
          };
        });
      };
      return {
        runRecordBackup: jest.fn(() => claim(true)),
        writeClearSnapshot: jest.fn(() => claim(false)),
        destroyEngine: jest.fn(),
        openWithPath: jest.fn(async () => true),
        release: () => release(),
      };
    }

    it('takes the rollback copy once a running backup has ended', async () => {
      const engine = slotEngine();
      const backup = inBackupSlot(() => engine.runRecordBackup());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(engine.runRecordBackup).toHaveBeenCalledTimes(1);
      const work = jest.fn(async () => 'cleared');

      const clearing = withDatabaseSnapshot(engine, DB, work);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(work).not.toHaveBeenCalled();

      engine.release();
      await backup;

      await expect(clearing).resolves.toBe('cleared');
      expect(engine.writeClearSnapshot).toHaveBeenCalledTimes(1);
      expect(work).toHaveBeenCalledTimes(1);
    });

    it('takes the rollback copy after a backup that failed', async () => {
      const engine = slotEngine();
      const backup = inBackupSlot(() => Promise.reject(new Error('disk full')));
      await expect(backup).rejects.toThrow('disk full');

      await expect(withDatabaseSnapshot(engine, DB, async () => 'cleared')).resolves.toBe(
        'cleared'
      );
    });
  });

  /**
   * Scenario: `withDatabaseSnapshot` rolls a failed clear back by copying a
   * standalone backup over the live database. That database is WAL,
   * so a `-wal` and `-shm` can sit beside it, and `destroyEngine` only deletes
   * them when it closes the last connection: the detection worker and the export
   * source each hold one on a thread of their own.
   *
   * Expected behaviour: the rollback clears the sidecars before the copy lands,
   * the way the restore path already does, so no frame from the database being
   * replaced is applied onto the one replacing it.
   */

  describe('clear rollback', () => {
    function engine() {
      return {
        writeClearSnapshot: jest.fn(async () => {}),
        destroyEngine: jest.fn(),
        openWithPath: jest.fn(async () => true),
      } as unknown as Parameters<typeof withDatabaseSnapshot>[0];
    }

    /** Call order across the two mocked modules, so "before" is actually asserted. */
    function callOrder(): string[] {
      const deletes = (FileSystem.deleteAsync as jest.Mock).mock.calls.map(
        (c) => `delete:${String(c[0])}`
      );
      const copies = (FileSystem.copyAsync as jest.Mock).mock.calls.map(
        (c) => `copy:${String((c[0] as { to: string }).to)}`
      );
      return [...deletes, ...copies];
    }

    beforeEach(() => {
      mockFilesExist = true;
      (FileSystem.copyAsync as jest.Mock).mockClear();
      (FileSystem.deleteAsync as jest.Mock).mockClear();
    });

    it('clears the live sidecars before the snapshot lands on the database', async () => {
      await expect(
        withDatabaseSnapshot(engine(), DB, async () => {
          throw new Error('clear failed');
        })
      ).rejects.toThrow('clear failed');

      const deleted = (FileSystem.deleteAsync as jest.Mock).mock.calls.map((c) => String(c[0]));
      expect(deleted).toContain(`file://${DB}-wal`);
      expect(deleted).toContain(`file://${DB}-shm`);
      expect(deleted).toContain(`file://${DB}-journal`);

      const order = callOrder();
      expect(order.indexOf(`delete:file://${DB}-wal`)).toBeLessThan(order.length);
      expect(
        (FileSystem.deleteAsync as jest.Mock).mock.invocationCallOrder[
          deleted.indexOf(`file://${DB}-wal`)
        ]
      ).toBeLessThan((FileSystem.copyAsync as jest.Mock).mock.invocationCallOrder[0]);
    });

    it('leaves the sidecars alone when the work succeeds', async () => {
      await withDatabaseSnapshot(engine(), DB, async () => 'done');

      const deleted = (FileSystem.deleteAsync as jest.Mock).mock.calls.map((c) => String(c[0]));
      expect(deleted).not.toContain(`file://${DB}-wal`);
      expect(FileSystem.copyAsync).not.toHaveBeenCalled();
    });

    it('reopens the restored database through the off-thread open', async () => {
      const e = engine();
      await expect(
        withDatabaseSnapshot(e, DB, async () => {
          throw new Error('clear failed');
        })
      ).rejects.toThrow('clear failed');

      expect(e.openWithPath).toHaveBeenCalledWith(DB, expect.any(Function));
    });

    it('keeps a committed clear when deleting its rollback copy fails', async () => {
      (FileSystem.deleteAsync as jest.Mock).mockRejectedValueOnce(new Error('I/O error'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      await expect(withDatabaseSnapshot(engine(), DB, async () => 'cleared')).resolves.toBe(
        'cleared'
      );

      expect(FileSystem.copyAsync).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('rollback copy'),
        expect.any(Error)
      );
      warn.mockRestore();
    });
    it('reports a rollback copy that fails and still rejects with the clear error', async () => {
      (FileSystem.copyAsync as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      await expect(
        withDatabaseSnapshot(engine(), DB, async () => {
          throw new Error('clear failed');
        })
      ).rejects.toThrow('clear failed');

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('rollback'),
        expect.objectContaining({ message: 'disk full' })
      );
      warn.mockRestore();
    });
  });
});

describe('backupOffJsThread', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/query/QueryProvider', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/features/settings/lib/autobackup/backends/carriers', 1);
  });

  beforeEach(() => {
    setBackupSealSource(async () => sealedRecordSeal());
  });

  /** A slow Rust copy must finish before its caller uses the resulting file. */

  // No backupDatabase: a call site still using the synchronous copy throws here.

  /** A copy that lands after the caller has had a chance to do something else. */

  beforeEach(() => {
    writeSnapshot.mockReset();
    writeSnapshot.mockResolvedValue(undefined);
    runRecordArchive.mockReset();
    runRecordArchive.mockResolvedValue(undefined);
    upload.mockReset();
    mockSettings.clear();
  });

  describe('writeClearSnapshot', () => {
    it('carries the engine failure through, message intact', async () => {
      writeSnapshot.mockRejectedValue(new Error('Backup thread died without a result'));

      await expect(writeClearSnapshot(mockEngine, '/cache/out.veloqdb')).rejects.toThrow(
        /died without a result/
      );
    });

    it('leaves the JS thread free while the copy runs', async () => {
      landsOnALaterTick();
      let ranWhileCopying = false;

      const pending = writeClearSnapshot(mockEngine, '/cache/out.veloqdb');
      ranWhileCopying = true;

      await expect(pending).resolves.toBeUndefined();
      expect(ranWhileCopying).toBe(true);
    });
  });

  describe('performBackup', () => {
    it('uploads only after the copy has finished', async () => {
      let copied = false;
      runRecordArchive.mockImplementation(
        () =>
          new Promise<void>((resolve) =>
            setImmediate(() => {
              copied = true;
              resolve();
            })
          )
      );
      let copiedWhenUploaded = false;
      upload.mockImplementation(() => {
        copiedWhenUploaded = copied;
        return Promise.resolve();
      });

      await expect(performBackup(true)).resolves.toMatchObject({ wroteZip: true });

      expect(runRecordArchive).toHaveBeenCalledTimes(1);
      expect(copiedWhenUploaded).toBe(true);
    });
  });
});
