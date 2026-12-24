/**
 * Scenario: the athlete opens the backup history on a phone with WebDAV set up,
 * a folder, earlier iCloud Drive backups and only the older backups kept on this
 * device.
 *
 * Expected behaviour: each carrier's restore points come back newest first,
 * with an entry that records no time last. A set-up destination is listed even
 * when it holds nothing. A destination that cannot be reached gives no group
 * and is reported once. The device's own older copies appear only when there
 * are any, and an iCloud Drive listing that fails is not reported.
 */

import type { TFunction } from 'i18next';

import {
  listRestorePoints,
  plainCopiesBesideSealed,
} from '@/features/settings/lib/backup/restorePoints';
import type { BackupEntry, RestoreSource } from '@/features/settings/lib/autobackup/backends';

const t = ((key: string) => key) as unknown as TFunction;

function entry(id: string, timestamp: string): BackupEntry {
  return { id, timestamp, sizeBytes: 1024, appVersion: '0.4.0' };
}

function carrier(
  id: string,
  options: {
    entries?: BackupEntry[];
    available?: boolean;
    listing?: () => Promise<BackupEntry[]>;
  } = {}
): RestoreSource {
  return {
    id,
    name: id,
    isAvailable: async () => options.available ?? true,
    listBackups: options.listing ?? (async () => options.entries ?? []),
    download: async () => {},
  } as unknown as RestoreSource;
}

describe('listRestorePoints', () => {
  it('lists each carrier newest first, with an entry that records no time last', async () => {
    const webdav = carrier('webdav', {
      entries: [
        entry('morning.zip', '2026-09-30T06:30:00.000Z'),
        entry('undated.zip', ''),
        entry('evening.zip', '2026-09-30T18:10:00.000Z'),
      ],
    });

    const { groups } = await listRestorePoints([{ backend: webdav, quiet: false }], { t });

    expect(groups).toHaveLength(1);
    expect(groups[0].backend).toBe(webdav);
    expect(groups[0].entries.map((listed) => listed.id)).toEqual([
      'evening.zip',
      'morning.zip',
      'undated.zip',
    ]);
  });

  it('keeps a set-up destination with nothing in it, and an unreachable one out with its error', async () => {
    const empty = carrier('folder');
    const unreachable = carrier('webdav', { available: false });

    const listing = await listRestorePoints(
      [
        { backend: empty, quiet: false },
        { backend: unreachable, quiet: false },
      ],
      { t }
    );

    expect(listing.groups.map((group) => group.backend.id)).toEqual(['folder']);
    expect(listing.groups[0].entries).toEqual([]);
    expect(listing.setUpDestination).toBe(true);
    expect(listing.firstError).toBeInstanceOf(Error);
    expect((listing.firstError as Error).message).toBe('backup.destinationUnavailable');
  });

  it('lists the device copy only when it holds backups, and never reports it unreachable', async () => {
    const device = carrier('local', { available: false });
    const deviceWithBackups = carrier('local', {
      entries: [entry('older.zip', '2026-03-01T10:00:00.000Z')],
    });

    const none = await listRestorePoints([{ backend: device, quiet: false }], { t });
    const some = await listRestorePoints([{ backend: deviceWithBackups, quiet: false }], { t });

    expect(none.groups).toEqual([]);
    expect(none.firstError).toBeNull();
    expect(none.setUpDestination).toBe(false);
    expect(some.groups.map((group) => group.entries.map((listed) => listed.id))).toEqual([
      ['older.zip'],
    ]);
  });

  it('lists the read-only iCloud Drive folder and never reports its failure', async () => {
    const failing = async (): Promise<BackupEntry[]> => {
      throw new Error('iCloud is not available');
    };
    const icloud = carrier('icloud', { available: false, listing: failing });
    const earlier = carrier('icloud', {
      entries: [entry('older.zip', '2026-03-01T10:00:00.000Z')],
    });

    const failed = await listRestorePoints([{ backend: icloud, quiet: true }], { t });
    const listed = await listRestorePoints([{ backend: earlier, quiet: true }], { t });

    expect(failed.firstError).toBeNull();
    expect(listed.groups.map((group) => group.entries.map((e) => e.id))).toEqual([['older.zip']]);
  });
});

describe('plainCopiesBesideSealed', () => {
  const group = (id: string, ids: string[]) => ({
    backend: carrier(id),
    entries: ids.map((name) => entry(name, '2026-03-14T07:30:05.000Z')),
  });

  it('counts the plain copies at a destination that also lists a sealed one', () => {
    const counts = plainCopiesBesideSealed([
      group('webdav', ['a.sealed', 'b.zip', 'c.zip']),
      group('folder', ['d.sealed', 'e.sealed']),
      group('googleDrive', ['f.zip']),
      group('local', ['g.sealed', 'h.zip']),
    ]);
    expect(counts).toEqual({ webdav: 2 });
  });

  it('is empty when nothing is listed', () => {
    expect(plainCopiesBesideSealed([group('webdav', [])])).toEqual({});
  });
});
