/**
 * Scenario: the Android share copies each file another app shares into the app under
 * `cache/shared-into/`, one folder per file, and an earlier build copied shared files to the
 * cache root under their own names.
 *
 * Expected behaviour: Delete library removes the share folder and every root copy an earlier
 * build left, while anything else in the cache, and a Veloq backup name, is left where it is.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { deleteCachedAthleteFiles } from '@/shared/storage/cacheFiles';

const legacyCopies = [
  'ride.fit',
  'morning.tcx',
  'history.zip',
  'ride.gz',
  'backup.sealed',
  'old.veloq',
];
const otherFiles = ['notes.txt', 'veloq-backup-2026-09-01.zip'];

const deleted = () => jest.mocked(FileSystem.deleteAsync).mock.calls.map(([uri]) => uri);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({ exists: true } as never);
  jest
    .mocked(FileSystem.readDirectoryAsync)
    .mockResolvedValue([...legacyCopies, ...otherFiles] as never);
});

describe('deleteCachedAthleteFiles', () => {
  it('deletes the share folder and the root copies of shared files', async () => {
    await deleteCachedAthleteFiles();

    expect(deleted()).toContain('file:///cache/shared-into/');
    for (const name of legacyCopies) {
      expect(deleted()).toContain(`file:///cache/${name}`);
    }
  });

  it('leaves other files at the cache root, and a Veloq backup name to its own owner', async () => {
    await deleteCachedAthleteFiles();

    for (const name of otherFiles) {
      expect(deleted()).not.toContain(`file:///cache/${name}`);
    }
  });
});
