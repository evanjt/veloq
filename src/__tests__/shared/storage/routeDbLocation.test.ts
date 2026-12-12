import { excludeExistingFromBackup } from '@/shared/native/backupExclusion';
import {
  openLibrary,
  openLibraryAsync,
  ROUTE_DB_FILES,
  routeDbDirectory,
  routeDbFilePaths,
  migrateRouteDb,
} from '@/shared/storage/routeDbLocation';

jest.mock('@/shared/native/backupExclusion', () => ({
  excludeExistingFromBackup: jest.fn(),
}));

jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockExisting.has(this.uri);
    }
    create() {
      mockCreated.push(this.uri);
      mockExisting.add(this.uri);
    }
  },
}));

const mockCreated: string[] = [];

let mockExisting = new Set<string>();

const DB = '/var/mobile/Shared/AppGroup/ABC/routes.db';

const mark = excludeExistingFromBackup as jest.Mock;

const PANIC = '/var/mobile/Shared/AppGroup/ABC/veloq_panic.log';

const DOCS = '/var/mobile/Documents/';

const GROUP = '/var/mobile/Shared/AppGroup/ABC/';

const STAMP = '20261001T080000Z';

const DISPLACED = `${GROUP}routes.db.displaced-${STAMP}`;

interface FakeDisk {
  [path: string]: number;
}

function fileSystem(disk: FakeDisk, failOn?: string, free: number | null = null) {
  return {
    freeBytes: async () => free,
    size: async (path: string) => disk[path] ?? null,
    copy: async (from: string, to: string) => {
      if (from === failOn) throw new Error('copy failed');
      if (disk[from] === undefined) throw new Error(`missing ${from}`);
      disk[to] = disk[from];
    },
    remove: async (path: string) => {
      delete disk[path];
    },
    move: async (from: string, to: string) => {
      if (disk[from] === undefined) throw new Error(`missing ${from}`);
      if (disk[to] !== undefined) throw new Error(`exists ${to}`);
      disk[to] = disk[from];
      delete disk[from];
    },
  };
}

describe('openLibrary', () => {
  /**
   * Scenario: the engine opens the library after launch, on a first sign-in, after
   * an identity wipe and after a snapshot rollback. Each open can create the
   * database or a sidecar, and an unmarked file rides the iOS device backup.
   *
   * Expected behaviour: every open goes through `openLibrary`, which marks the
   * database and both sidecars once the engine reports it opened.
   */

  beforeEach(() => {
    mockCreated.length = 0;
    mockExisting = new Set();
    mark.mockReset();
    mark.mockReturnValue(true);
  });

  describe('openLibrary', () => {
    it('marks the database, its sidecars and its journal after the engine opened', () => {
      const order: string[] = [];
      const engine = {
        initWithPath: jest.fn(() => {
          order.push('open');
          return true;
        }),
      };
      mark.mockImplementation(() => {
        order.push('mark');
        return true;
      });

      expect(openLibrary(engine, DB)).toBe(true);

      expect(engine.initWithPath).toHaveBeenCalledWith(DB);
      expect(mark.mock.calls.map(([path]) => path)).toEqual([
        DB,
        `${DB}-wal`,
        `${DB}-shm`,
        `${DB}-journal`,
        PANIC,
      ]);
      expect(order).toEqual(['open', 'mark', 'mark', 'mark', 'mark', 'mark']);
    });

    vaultIt(
      'leaves an empty panic log in place before marking it, so the hook keeps the marked file',
      () => {
        expect(openLibrary({ initWithPath: () => true }, DB)).toBe(true);

        expect(mockCreated).toEqual([`file://${PANIC}`]);
      }
    );

    vaultIt('keeps a panic log already there rather than recreating it', () => {
      mockExisting.add(`file://${PANIC}`);

      expect(openLibrary({ initWithPath: () => true }, DB)).toBe(true);

      expect(mockCreated).toEqual([]);
      expect(mark.mock.calls.map(([path]) => path)).toContain(PANIC);
    });

    it('marks nothing when the engine did not open', () => {
      const engine = { initWithPath: jest.fn(() => false) };

      expect(openLibrary(engine, DB)).toBe(false);

      expect(mark).not.toHaveBeenCalled();
      expect(mockCreated).toEqual([]);
    });

    vaultIt('warns on a mark that did not take and still returns the open result', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      mark.mockImplementation((path: string) => path !== `${DB}-wal`);

      expect(openLibrary({ initWithPath: () => true }, DB)).toBe(true);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0].join(' ')).toContain(`${DB}-wal`);
      warn.mockRestore();
    });

    vaultIt('leaves a file the platform has nothing to mark, without a warning', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      mark.mockReturnValue(null);

      expect(openLibrary({ initWithPath: () => true }, DB)).toBe(true);

      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('openLibraryAsync', () => {
    vaultIt('marks the same files as openLibrary once the open has resolved', async () => {
      const order: string[] = [];
      const engine = {
        openWithPath: jest.fn(async () => {
          order.push('open');
          return true;
        }),
      };
      mark.mockImplementation(() => {
        order.push('mark');
        return true;
      });

      await expect(openLibraryAsync(engine, DB)).resolves.toBe(true);

      expect(engine.openWithPath).toHaveBeenCalledWith(DB);
      expect(mark.mock.calls.map(([path]) => path)).toEqual([
        DB,
        `${DB}-wal`,
        `${DB}-shm`,
        `${DB}-journal`,
        PANIC,
      ]);
      expect(order[0]).toBe('open');
    });

    vaultIt('marks nothing when the open failed', async () => {
      const engine = { openWithPath: jest.fn(async () => false) };

      await expect(openLibraryAsync(engine, DB)).resolves.toBe(false);

      expect(mark).not.toHaveBeenCalled();
      expect(mockCreated).toEqual([]);
    });
  });
});

describe('routeDbLocation', () => {
  /**
   * Scenario: an iOS Notification Service Extension is a separate process and
   * cannot open anything under the app's Documents, so `routes.db` has to live
   * in the App Group container. Every released build put it in Documents.
   *
   * Expected behaviour: the database moves once, on upgrade, and the old copy
   * stays authoritative until a verified copy exists at the new location. A
   * library already at the new location is moved aside under a dated name and
   * never deleted, since the App Group container is shared by both app
   * identities and a library there is not this move's to overwrite.
   */

  describe('routeDbDirectory', () => {
    it('prefers the App Group container when there is one', () => {
      expect(routeDbDirectory(GROUP, DOCS)).toBe(GROUP);
    });

    it('falls back to documents when no App Group is available', () => {
      expect(routeDbDirectory(null, DOCS)).toBe(DOCS);
    });
  });

  describe('migrateRouteDb free space', () => {
    const library = () => ({
      [`${DOCS}routes.db`]: 4096,
      [`${DOCS}routes.db-wal`]: 512,
    });

    it('starts no copy when the volume cannot hold the set, and opens the old location', async () => {
      const disk: FakeDisk = library();
      const copy = jest.fn();
      const fs = { ...fileSystem(disk, undefined, 4607), copy };
      await expect(migrateRouteDb(DOCS, GROUP, fs)).resolves.toBe(DOCS);
      expect(copy).not.toHaveBeenCalled();
      expect(disk).toEqual(library());
    });

    it('does not move a library already at the target aside when the copy cannot fit', async () => {
      const disk: FakeDisk = { ...library(), [`${GROUP}routes.db`]: 77 };
      await expect(
        migrateRouteDb(DOCS, GROUP, fileSystem(disk, undefined, 10), STAMP)
      ).resolves.toBe(DOCS);
      expect(disk[`${GROUP}routes.db`]).toBe(77);
      expect(disk[DISPLACED]).toBeUndefined();
    });

    it('copies when the volume holds exactly the set', async () => {
      const disk: FakeDisk = library();
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk, undefined, 4608))).resolves.toBe(
        GROUP
      );
    });

    it('copies when the free space cannot be read', async () => {
      const disk: FakeDisk = library();
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk, undefined, null))).resolves.toBe(
        GROUP
      );
    });
  });

  describe('migrateRouteDb', () => {
    it('does nothing when the two directories are the same', async () => {
      const disk: FakeDisk = { [`${DOCS}routes.db`]: 100 };
      const fs = fileSystem(disk);
      await expect(migrateRouteDb(DOCS, DOCS, fs)).resolves.toBe(DOCS);
      expect(disk).toEqual({ [`${DOCS}routes.db`]: 100 });
    });

    it('does nothing when there is no database to move', async () => {
      const disk: FakeDisk = {};
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk))).resolves.toBe(GROUP);
      expect(disk).toEqual({});
    });

    it('carries the sidecars across and deletes the originals', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
        [`${DOCS}routes.db-shm`]: 32,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk))).resolves.toBe(GROUP);
      expect(disk).toEqual({
        [`${GROUP}routes.db`]: 4096,
        [`${GROUP}routes.db-wal`]: 512,
        [`${GROUP}routes.db-shm`]: 32,
      });
    });

    it('carries a rollback journal across and deletes it with the original', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-journal`]: 256,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk))).resolves.toBe(GROUP);
      expect(disk).toEqual({
        [`${GROUP}routes.db`]: 4096,
        [`${GROUP}routes.db-journal`]: 256,
      });
    });

    it('copies the journal before the main file, so a copy of the main file never lacks its journal', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-journal`]: 256,
      };
      const base = fileSystem(disk);
      const copied: string[] = [];
      const fs = {
        ...base,
        copy: async (from: string, to: string) => {
          copied.push(to);
          return base.copy(from, to);
        },
      };
      await migrateRouteDb(DOCS, GROUP, fs);
      expect(copied).toEqual([`${GROUP}routes.db-journal`, `${GROUP}routes.db`]);
    });

    it('keeps the original when the copy fails, and reports the old directory', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
      };
      const fs = fileSystem(disk, `${DOCS}routes.db`);
      await expect(migrateRouteDb(DOCS, GROUP, fs)).resolves.toBe(DOCS);
      expect(disk[`${DOCS}routes.db`]).toBe(4096);
      expect(disk[`${DOCS}routes.db-wal`]).toBe(512);
    });

    it('keeps the original when a sidecar fails to copy', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
      };
      const fs = fileSystem(disk, `${DOCS}routes.db-wal`);
      await expect(migrateRouteDb(DOCS, GROUP, fs)).resolves.toBe(DOCS);
      expect(disk[`${DOCS}routes.db`]).toBe(4096);
    });

    it('keeps Documents authoritative when removing its main file fails', async () => {
      const disk: FakeDisk = { [`${DOCS}routes.db`]: 4096 };
      const fs = {
        ...fileSystem(disk),
        remove: async (path: string) => {
          if (path === `${DOCS}routes.db`) throw new Error('delete failed');
          delete disk[path];
        },
      };

      await expect(migrateRouteDb(DOCS, GROUP, fs)).resolves.toBe(DOCS);
      expect(disk[`${GROUP}routes.db`]).toBeUndefined();
      disk[`${DOCS}routes.db`] = 8192;
      disk[`${GROUP}routes.db`] = 5000;
      await expect(migrateRouteDb(DOCS, GROUP, fs, STAMP)).resolves.toBe(DOCS);
      // The rejected copy is gone, and what sat at the target before is back.
      expect(disk[`${GROUP}routes.db`]).toBe(5000);
      expect(disk[DISPLACED]).toBeUndefined();
      expect(disk[`${DOCS}routes.db`]).toBe(8192);
    });

    it('does not delete the original until the copy reads back at the same size', async () => {
      const disk: FakeDisk = { [`${DOCS}routes.db`]: 4096 };
      const fs = {
        ...fileSystem(disk),
        copy: async (from: string, to: string) => {
          disk[to] = 1; // a truncated write
          void from;
        },
      };
      await expect(migrateRouteDb(DOCS, GROUP, fs)).resolves.toBe(DOCS);
      expect(disk[`${DOCS}routes.db`]).toBe(4096);
    });

    it('moves a half-finished earlier attempt aside rather than trusting it', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 12,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk), STAMP)).resolves.toBe(GROUP);
      expect(disk[`${GROUP}routes.db`]).toBe(4096);
      expect(disk[DISPLACED]).toBe(12);
      expect(disk[`${DOCS}routes.db`]).toBeUndefined();
    });

    it('moves a library already at the target aside, sidecars and all, before the copy', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
        [`${GROUP}routes.db`]: 9000,
        [`${GROUP}routes.db-wal`]: 700,
        [`${GROUP}routes.db-shm`]: 32,
        [`${GROUP}routes.db-journal`]: 64,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk), STAMP)).resolves.toBe(GROUP);
      expect(disk).toEqual({
        [`${GROUP}routes.db`]: 4096,
        [`${GROUP}routes.db-wal`]: 512,
        [DISPLACED]: 9000,
        [`${DISPLACED}-wal`]: 700,
        [`${DISPLACED}-shm`]: 32,
        [`${DISPLACED}-journal`]: 64,
      });
    });

    it('puts the target library back when the source cannot be removed', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
        [`${GROUP}routes.db-wal`]: 700,
      };
      const fs = {
        ...fileSystem(disk),
        remove: async (path: string) => {
          if (path === `${DOCS}routes.db`) throw new Error('delete failed');
          delete disk[path];
        },
      };
      await expect(migrateRouteDb(DOCS, GROUP, fs, STAMP)).resolves.toBe(DOCS);
      expect(disk).toEqual({
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
        [`${GROUP}routes.db-wal`]: 700,
      });
    });

    it('puts the target library back when the copy fails', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
        [`${GROUP}routes.db`]: 9000,
      };
      const fs = fileSystem(disk, `${DOCS}routes.db-wal`);
      await expect(migrateRouteDb(DOCS, GROUP, fs, STAMP)).resolves.toBe(DOCS);
      expect(disk).toEqual({
        [`${DOCS}routes.db`]: 4096,
        [`${DOCS}routes.db-wal`]: 512,
        [`${GROUP}routes.db`]: 9000,
      });
    });

    it('keeps Documents and touches nothing at the target when the move aside fails', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
      };
      const fs = {
        ...fileSystem(disk),
        move: async () => {
          throw new Error('move failed');
        },
      };
      await expect(migrateRouteDb(DOCS, GROUP, fs, STAMP)).resolves.toBe(DOCS);
      expect(disk).toEqual({
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
      });
    });

    it('opens the old location and restores the rest when one displaced file will not move back', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
        [`${GROUP}routes.db-wal`]: 300,
      };
      const base = fileSystem(disk, `${DOCS}routes.db`);
      const fs = {
        ...base,
        move: async (from: string, to: string) => {
          if (to === `${GROUP}routes.db-wal`) throw new Error('restore failed');
          return base.move(from, to);
        },
      };
      await expect(migrateRouteDb(DOCS, GROUP, fs, STAMP)).resolves.toBe(DOCS);
      expect(disk[`${GROUP}routes.db`]).toBe(9000);
    });

    it('does nothing on a second call after the move landed', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db`]: 9000,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk), STAMP)).resolves.toBe(GROUP);
      const landed = { ...disk };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk), 'later')).resolves.toBe(GROUP);
      expect(disk).toEqual(landed);
    });

    it('leaves a stale sidecar from an abandoned attempt behind, not beside the new copy', async () => {
      const disk: FakeDisk = {
        [`${DOCS}routes.db`]: 4096,
        [`${GROUP}routes.db-wal`]: 999,
        [`${GROUP}routes.db-journal`]: 77,
      };
      await expect(migrateRouteDb(DOCS, GROUP, fileSystem(disk))).resolves.toBe(GROUP);
      expect(disk[`${GROUP}routes.db-wal`]).toBeUndefined();
      expect(disk[`${GROUP}routes.db-journal`]).toBeUndefined();
    });

    it('names the main file first, so a reader knows which one is authoritative', () => {
      expect(ROUTE_DB_FILES[0]).toBe('routes.db');
      expect(ROUTE_DB_FILES).toEqual([
        'routes.db',
        'routes.db-wal',
        'routes.db-shm',
        'routes.db-journal',
      ]);
    });
  });

  describe('routeDbFilePaths', () => {
    it('names the database and its sidecars and journal beside it', () => {
      expect(routeDbFilePaths(`${GROUP}routes.db`)).toEqual([
        `${GROUP}routes.db`,
        `${GROUP}routes.db-wal`,
        `${GROUP}routes.db-shm`,
        `${GROUP}routes.db-journal`,
      ]);
    });
  });
});
