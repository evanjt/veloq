import * as FileSystem from 'expo-file-system/legacy';
import { excludeExistingFromBackup, excludeFromBackup } from '@/shared/native/backupExclusion';
import { excludeSetAsideCopies } from '@/features/settings/lib/backup/databaseSidecars';
import { captureQuarantineReport } from '@/features/settings/lib/backup/quarantineReport';
import { excludeLocalBackupsFromDeviceBackup } from '@/features/settings/lib/autobackup/backends/localBackend';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/backupExclusion', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/backupExclusion', [
    () => ({
      excludeFromBackup: jest.fn(() => true),
      excludeExistingFromBackup: jest.fn(() => true),
    }),
    () => jest.requireActual('@/shared/native/backupExclusion'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      getEngine: () => ({ takeQuarantineReport: () => mockTake() }),
      getRouteDbPath: () => '/group/routes.db',
      isEngineReady: () => true,
    }),
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-file-system/legacy',
    [
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        documentDirectory: 'file:///docs/',
        cacheDirectory: 'file:///cache/',
        getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
        makeDirectoryAsync: jest.fn(async () => undefined),
        writeAsStringAsync: jest.fn(async () => undefined),
        readAsStringAsync: jest.fn(async () => ''),
        readDirectoryAsync: jest.fn(async () => []),
        deleteAsync: jest.fn(async () => undefined),
        copyAsync: jest.fn(async () => undefined),
        moveAsync: jest.fn(async () => undefined),
        downloadAsync: jest.fn(),
        uploadAsync: jest.fn(),
      }),
      () => ({
        ...jest.requireActual('expo-file-system/legacy'),
        getInfoAsync: jest.fn(),
        readAsStringAsync: jest.fn(),
        deleteAsync: jest.fn(),
        writeAsStringAsync: jest.fn(),
      }),
    ],
    1
  )
);

const mockTake = jest.fn();

const fs = FileSystem as jest.Mocked<typeof FileSystem>;

const mark = excludeFromBackup as jest.Mock;

const markFile = excludeExistingFromBackup as jest.Mock;

const marked = () => mark.mock.calls.map(([path]: [string]) => path);

const markedFiles = () => markFile.mock.calls.map(([path]: [string]) => path);

const BESIDE_DB = [
  'routes.db',
  'routes.db-wal',
  'routes.db-shm',
  'routes.db.corrupt-1759219200',
  'routes.db.corrupt-1759219200-wal',
  'routes.db.corrupt-1759219200-shm',
  'routes.db.snapshot',
  'veloq_panic.log',
];

const KEY = 'veloq-crash-log';

type Recovery = typeof import('@/features/settings/lib/backup/databaseSidecars');

function freshRecovery(): Recovery {
  let loaded: Recovery | undefined;
  jest.isolateModules(() => {
    loaded = require('@/features/settings/lib/backup/databaseSidecars');
  });
  return loaded!;
}

async function stored(): Promise<{ ts: number; message: string }[]> {
  return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
}

const FIRST = '2026-03-04T05:06:07.123456+00:00 [worker] panic at a.rs:1:2: assertion failed';

const LEFT = '  left: 1';

const RIGHT = ' right: 2';

const SECOND = '2026-03-04T06:00:00+00:00 [main] panic at b.rs:3:4: boom';

afterAll(settleVariants);

describe('databaseSidecars.duplicateCopiesLeaveTheDeviceBackup', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-file-system/legacy', 0);
  });

  /**
   * Scenario: on iOS everything in Documents and the App Group container rides in
   * the iCloud device backup unless it carries the exclusion attribute. The local
   * backup carrier keeps older generations of the record zip under `backups/`,
   * where an older build also left whole-database copies, and the quarantine
   * keeps a whole damaged library beside the database.
   *
   * Expected behaviour: every one of those copies is marked excluded, at creation
   * and on the next open, while the latest record zip the platform backup carries
   * is never marked.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockTake.mockReturnValue(null);
    fs.readDirectoryAsync.mockImplementation(async (uri: string) =>
      uri === 'file:///group/' ? BESIDE_DB : []
    );
    fs.getInfoAsync.mockImplementation(async (uri: string) => ({
      exists: false,
      uri,
      isDirectory: false,
    }));
  });

  describe('quarantined copies', () => {
    it('marks every quarantined generation and its pair, and nothing else', async () => {
      await excludeSetAsideCopies('/group/routes.db');

      expect(mark).not.toHaveBeenCalled();
      expect(markedFiles().sort()).toEqual([
        'file:///group/routes.db.corrupt-1759219200',
        'file:///group/routes.db.corrupt-1759219200-shm',
        'file:///group/routes.db.corrupt-1759219200-wal',
      ]);
    });

    it('marks a library the App Group move set aside, and its pair', async () => {
      fs.readDirectoryAsync.mockResolvedValue([
        'routes.db',
        'routes.db.displaced-20261001T080000',
        'routes.db.displaced-20261001T080000-wal',
      ]);

      await excludeSetAsideCopies('/group/routes.db');

      expect(markedFiles().sort()).toEqual([
        'file:///group/routes.db.displaced-20261001T080000',
        'file:///group/routes.db.displaced-20261001T080000-wal',
      ]);
    });

    it('marks the copy an upgrade took before migrating, and its pair', async () => {
      fs.readDirectoryAsync.mockResolvedValue([
        'routes.db',
        'routes.db.pre-upgrade-12',
        'routes.db.pre-upgrade-12-wal',
      ]);

      await excludeSetAsideCopies('/group/routes.db');

      expect(markedFiles().sort()).toEqual([
        'file:///group/routes.db.pre-upgrade-12',
        'file:///group/routes.db.pre-upgrade-12-wal',
      ]);
    });

    it('marks the rollback copy a killed clear leaves, and its pair', async () => {
      fs.readDirectoryAsync.mockResolvedValue([
        'routes.db',
        'routes.db.clear-bak',
        'routes.db.clear-bak-wal',
      ]);

      await excludeSetAsideCopies('/group/routes.db');

      expect(markedFiles().sort()).toEqual([
        'file:///group/routes.db.clear-bak',
        'file:///group/routes.db.clear-bak-wal',
      ]);
    });

    it('marks nothing when no quarantine has happened', async () => {
      fs.readDirectoryAsync.mockResolvedValue(['routes.db', 'routes.db-wal']);

      await excludeSetAsideCopies('/group/routes.db');

      expect(markFile).not.toHaveBeenCalled();
    });

    it('settles quietly when the directory cannot be read', async () => {
      fs.readDirectoryAsync.mockRejectedValue(new Error('no such directory'));

      await expect(excludeSetAsideCopies('/group/routes.db')).resolves.toBeUndefined();
      expect(markFile).not.toHaveBeenCalled();
    });

    it('marks the copies after every open, including one an older build left', async () => {
      captureQuarantineReport();
      await new Promise(setImmediate);

      expect(markedFiles()).toContain('file:///group/routes.db.corrupt-1759219200');
    });

    it('marks the copies on the open that made them', async () => {
      mockTake.mockReturnValue({ history: 3 });

      captureQuarantineReport();
      await new Promise(setImmediate);

      expect(markedFiles()).toContain('file:///group/routes.db.corrupt-1759219200');
    });
    it('marks a copy an older build left in Documents, before the database moved', async () => {
      fs.readDirectoryAsync.mockImplementation(async (uri: string) =>
        uri === 'file:///docs/' ? ['routes.db.corrupt-1700000000', 'veloq-decisions.zip'] : []
      );

      captureQuarantineReport();
      await new Promise(setImmediate);

      expect(markedFiles()).toEqual(['file:///docs/routes.db.corrupt-1700000000']);
    });
  });

  describe('the local backup directory', () => {
    it('is marked on its own, for a directory an older build made', () => {
      excludeLocalBackupsFromDeviceBackup();

      expect(marked()).toEqual(['file:///docs/backups/']);
    });

    it('never marks the latest record zip the platform backup carries', async () => {
      excludeLocalBackupsFromDeviceBackup();
      await excludeSetAsideCopies('/docs/routes.db');

      expect(
        [...marked(), ...markedFiles()].some((path) => path.endsWith('veloq-decisions.zip'))
      ).toBe(false);
    });
  });
});

describe('databaseSidecars.panicRecoveryKeepsLineTimeAndOnce', () => {
  beforeAll(() => {
    useVariant('@/shared/native/backupExclusion', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-file-system/legacy', 1);
  });

  /**
   * Scenario: the engine's panic log holds RFC 3339-stamped entries, one of which spans
   * several lines, and recovery can run twice or fail to empty the file.
   *
   * Expected behaviour: each panic is one crash entry carrying the time it was logged,
   * and the same panic is stored once however many times the file is recovered.
   */

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    fs.getInfoAsync.mockResolvedValue({ exists: true } as never);
    fs.writeAsStringAsync.mockResolvedValue(undefined as never);
  });

  describe('panic recovery entries', () => {
    it('stores a multi-line panic as one entry stamped with its logged time', async () => {
      fs.readAsStringAsync.mockResolvedValue([FIRST, LEFT, RIGHT, SECOND].join('\n'));

      await freshRecovery().recoverPanicLog('/group/routes.db');

      const entries = await stored();
      expect(entries).toHaveLength(2);
      expect(entries[0]).toMatchObject({
        ts: Date.parse('2026-03-04T05:06:07.123456+00:00'),
        message: `${FIRST}\nleft: 1\nright: 2`,
      });
      expect(entries[1]).toMatchObject({ ts: Date.parse(SECOND.split(' ')[0]!), message: SECOND });
    });

    it('stores each panic once when the file could not be emptied', async () => {
      fs.readAsStringAsync.mockResolvedValue([FIRST, LEFT, SECOND].join('\n'));
      fs.writeAsStringAsync.mockRejectedValue(new Error('read-only'));
      const recovery = freshRecovery();

      await recovery.recoverPanicLog('/group/routes.db');
      await recovery.recoverPanicLog('/group/routes.db');

      expect(await stored()).toHaveLength(2);
    });

    it('stores each panic once when two recoveries of one file overlap', async () => {
      fs.readAsStringAsync.mockResolvedValue([FIRST, SECOND].join('\n'));
      const recovery = freshRecovery();

      await Promise.all([
        recovery.recoverPanicLog('/group/routes.db'),
        recovery.recoverPanicLog('/group/routes.db'),
      ]);

      expect(await stored()).toHaveLength(2);
      expect(fs.writeAsStringAsync).toHaveBeenCalledTimes(1);
    });
  });
});
