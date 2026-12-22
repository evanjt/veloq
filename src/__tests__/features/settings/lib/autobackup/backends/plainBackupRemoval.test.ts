/**
 * Scenario: an older build left plain record zips on a destination. Once a
 * sealed copy is verified there, a plain zip is a readable copy of the library
 * beside an encrypted one.
 *
 * Expected behaviour: a plain zip this install uploaded is deleted, one it did
 * not upload (another phone's or another athlete's) stays, a file the athlete
 * named is untouched, a sealed copy is never deleted, and a failed delete is
 * logged and left for the next run.
 */

import { removePlainBackups } from '@/features/settings/lib/autobackup/backends/plainBackups';
import type { BackupBackend, BackupEntry } from '@/features/settings/lib/autobackup/backends/types';

const OWN = [
  'veloq-backup-2026-03-12-073005.zip',
  'veloq-2026-03-01T06-30-00-000Z.zip',
  'veloq-backup-2026-03-12-073005 (1).zip',
  'veloq-backup-2026-03-13-073005.zip',
  'veloq-backup-2026-03-14-073005.sealed',
  'my-training-backup.zip',
];

function entry(id: string, sealed: boolean): BackupEntry {
  return { id, timestamp: '2026-03-14T07:30:05.000Z', sizeBytes: 5, appVersion: '', sealed };
}

function carrier(entries: BackupEntry[], failOn?: string) {
  const deleted: string[] = [];
  const backend = {
    id: 'webdav',
    listBackups: async () => entries,
    deleteBackup: async (id: string) => {
      if (id === failOn) throw new Error('refused');
      deleted.push(id);
    },
  } as unknown as BackupBackend;
  return { backend, deleted };
}

it('deletes the plain zips this install uploaded and keeps the sealed copy', async () => {
  const { backend, deleted } = carrier([
    entry('veloq-backup-2026-03-14-073005.sealed', true),
    entry('veloq-backup-2026-03-13-073005.zip', false),
    entry('veloq-2026-03-01T06-30-00-000Z.zip', false),
    entry('veloq-backup-2026-03-12-073005 (1).zip', false),
  ]);

  await removePlainBackups(backend, OWN);

  expect(deleted.sort()).toEqual([
    'veloq-2026-03-01T06-30-00-000Z.zip',
    'veloq-backup-2026-03-12-073005 (1).zip',
    'veloq-backup-2026-03-13-073005.zip',
  ]);
});

it('keeps an app-named zip this install did not upload', async () => {
  const { backend, deleted } = carrier([
    entry('veloq-backup-2026-03-13-073005.zip', false),
    entry('veloq-backup-2026-02-01-101010.zip', false),
  ]);

  await removePlainBackups(backend, OWN);

  expect(deleted).toEqual(['veloq-backup-2026-03-13-073005.zip']);
});

it('deletes nothing when this install has uploaded nothing', async () => {
  const { backend, deleted } = carrier([entry('veloq-backup-2026-03-13-073005.zip', false)]);

  await removePlainBackups(backend, []);

  expect(deleted).toEqual([]);
});

it('leaves a file the athlete named alone', async () => {
  const { backend, deleted } = carrier([
    entry('my-training-backup.zip', false),
    entry('veloq-backup-2026-03-13-073005.zip', false),
  ]);

  await removePlainBackups(backend, OWN);

  expect(deleted).toEqual(['veloq-backup-2026-03-13-073005.zip']);
});

it('keeps going after one delete fails, and does not throw', async () => {
  const { backend, deleted } = carrier(
    [
      entry('veloq-backup-2026-03-13-073005.zip', false),
      entry('veloq-backup-2026-03-12-073005.zip', false),
    ],
    'veloq-backup-2026-03-13-073005.zip'
  );

  await expect(removePlainBackups(backend, OWN)).resolves.toBeUndefined();

  expect(deleted).toEqual(['veloq-backup-2026-03-12-073005.zip']);
});

it('does nothing on a carrier that cannot delete', async () => {
  const backend = { id: 'x', listBackups: jest.fn() } as unknown as BackupBackend;

  await removePlainBackups(backend, OWN);

  expect(backend.listBackups).not.toHaveBeenCalled();
});
