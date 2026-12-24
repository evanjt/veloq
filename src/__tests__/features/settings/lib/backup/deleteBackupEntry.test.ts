/**
 * Scenario: the history lists a destination's backups, and the athlete may
 * delete one.
 *
 * Expected behaviour: a plain record zip, as well as a whole-database snapshot
 * naming no athlete, gets a delete action on a carrier that can delete. A
 * sealed copy gets none. Confirming calls the carrier's delete with the id.
 */

import type { TFunction } from 'i18next';

import type { BackupEntry, RestoreSource } from '@/features/settings/lib/autobackup/backends';
import { deleteActionFor } from '@/features/settings/lib/backup/deleteBackupEntry';
import { confirmAction } from '@/shared/ui/dialog';

jest.mock('@/shared/ui/dialog', () => ({ confirmAction: jest.fn(), inform: jest.fn() }));

const t = ((key: string) => key) as unknown as TFunction;

function entry(id: string, extra: Partial<BackupEntry> = {}): BackupEntry {
  return {
    id,
    timestamp: '2026-03-14T07:30:05.000Z',
    sizeBytes: 10,
    appVersion: '0.4.0',
    ...extra,
  };
}

function carrier(deleteBackup?: (id: string) => Promise<void>): RestoreSource {
  return { id: 'webdav', name: 'Example server', deleteBackup } as unknown as RestoreSource;
}

describe('deleteActionFor', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers delete on a plain record zip and deletes it by id once confirmed', async () => {
    const deleteBackup = jest.fn(async () => {});
    const onDeleted = jest.fn();
    const id = 'veloq-backup-2026-03-14-073005.zip';
    const action = deleteActionFor(carrier(deleteBackup), entry(id), t, onDeleted);
    expect(action).toBeDefined();
    action!();
    const options = (confirmAction as jest.Mock).mock.calls[0][0];
    expect(options.message).toBe('backup.deletePlainEntryMessage');
    await options.onConfirm();
    expect(deleteBackup).toHaveBeenCalledWith(id);
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it('offers no delete on a sealed copy', () => {
    const action = deleteActionFor(
      carrier(jest.fn()),
      entry('veloq-backup-2026-03-14-073005.sealed'),
      t,
      jest.fn()
    );
    expect(action).toBeUndefined();
  });

  it('offers no delete on a carrier that cannot delete', () => {
    const action = deleteActionFor(
      carrier(undefined),
      entry('veloq-backup-2026-03-14-073005.zip'),
      t,
      jest.fn()
    );
    expect(action).toBeUndefined();
  });

  it('still offers delete on a snapshot that names no athlete', () => {
    const action = deleteActionFor(carrier(jest.fn()), entry('library.veloqdb'), t, jest.fn());
    expect(action).toBeDefined();
  });
});
