import * as FileSystem from 'expo-file-system/legacy';

import { withDatabaseSnapshot } from '@/features/settings/lib/clearSnapshot';
import { inBackupSlot } from '@/features/settings/lib/backupSlot';

// Whether a file reads as present where the snapshot looks.
let mockFilesExist = false;

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  copyAsync: jest.fn(async () => {}),
  deleteAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(async () => ({ exists: mockFilesExist })),
}));

const DB = '/data/routes.db';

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
      initWithPath: jest.fn(() => true),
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

    await expect(withDatabaseSnapshot(engine, DB, async () => 'cleared')).resolves.toBe('cleared');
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
      initWithPath: jest.fn(() => true),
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

  it('keeps a committed clear when deleting its rollback copy fails', async () => {
    (FileSystem.deleteAsync as jest.Mock).mockRejectedValueOnce(new Error('I/O error'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(withDatabaseSnapshot(engine(), DB, async () => 'cleared')).resolves.toBe(
      'cleared'
    );

    expect(FileSystem.copyAsync).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('rollback copy'), expect.any(Error));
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
