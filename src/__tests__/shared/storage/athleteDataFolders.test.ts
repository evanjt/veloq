/**
 * Scenario: every folder the app keeps athlete data in states how the iOS device backup treats it
 * and when a leftover goes. A folder with no answer does not compile.
 *
 * Expected behaviour: launch marks every folder the table calls excluded, the sweep deletes an old
 * file in a folder with an age and keeps a fresh one, and a folder that lives with the library is
 * never aged out.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { excludeExistingFromBackup, excludeFromBackup } from '@/shared/native/backupExclusion';
import {
  ATHLETE_FOLDERS,
  deleteGroupLibraryFolders,
  excludeAthleteFoldersFromDeviceBackup,
  sweepAgedAthleteFolders,
} from '@/shared/storage/athleteDataFolders';

jest.mock('@/shared/native/backupExclusion', () => ({
  excludeFromBackup: jest.fn(() => true),
  excludeExistingFromBackup: jest.fn(() => true),
}));
jest.mock('@/shared/native/appGroup', () => ({ appGroupPath: () => null }));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-22T00:00:00Z');

const marked = () =>
  [
    ...jest.mocked(excludeFromBackup).mock.calls,
    ...jest.mocked(excludeExistingFromBackup).mock.calls,
  ].map(([path]) => path);

const deleted = () => jest.mocked(FileSystem.deleteAsync).mock.calls.map(([uri]) => uri);

beforeEach(() => {
  jest.clearAllMocks();
});

describe('the athlete folder table', () => {
  it('names a device backup answer and a leftover answer for every folder', () => {
    for (const row of ATHLETE_FOLDERS) {
      expect(['excluded', 'system cache', 'sealed', 'carried']).toContain(row.deviceBackup);
      expect(row.leftover).toBeDefined();
    }
  });

  it('never ages out a folder that holds the athlete work the library owns', () => {
    const aged = ATHLETE_FOLDERS.filter((row) => typeof row.leftover === 'object').map(
      (row) => row.folder
    );
    for (const keep of [
      'recordings/',
      'recording-drafts/',
      'garmin-swap/',
      'held-import/',
      'shared-into/',
    ]) {
      expect(aged).not.toContain(keep);
    }
  });

  it('marks every excluded folder at launch', () => {
    excludeAthleteFoldersFromDeviceBackup('/group/routes.db');

    const paths = marked();
    for (const row of ATHLETE_FOLDERS.filter((r) => r.deviceBackup === 'excluded')) {
      const base = row.root === 'documents' ? 'file:///docs/' : '/group/';
      expect(paths).toContain(`${base}${row.folder}`);
    }
  });
});

describe('deleteGroupLibraryFolders', () => {
  it('deletes the App Group folders that live with the library, beside the database', async () => {
    await deleteGroupLibraryFolders('/group/routes.db');

    expect(deleted()).toEqual(['file:///group/shared-into/']);
  });

  it('deletes nothing when there is no App Group to hold the folders', async () => {
    await deleteGroupLibraryFolders(null);

    expect(deleted()).toEqual([]);
  });
});

describe('sweepAgedAthleteFolders', () => {
  const aged = ATHLETE_FOLDERS.filter((row) => typeof row.leftover === 'object');

  it('has a folder with an age to sweep', () => {
    expect(aged.length).toBeGreaterThan(0);
  });

  it.each(aged.map((row) => [row.folder, row] as const))(
    'deletes an old file in %s and keeps a fresh one',
    async (_folder, row) => {
      const base = row.root === 'cache' ? 'file:///cache/' : 'file:///docs/';
      const days = (row.leftover as { sweepAfterDays: number }).sweepAfterDays;
      const modified = new Map([
        ['old.bin', (NOW - (days + 1) * DAY_MS) / 1000],
        ['fresh.bin', (NOW - (days - 0.5) * DAY_MS) / 1000],
      ]);
      jest.mocked(FileSystem.getInfoAsync).mockImplementation((async (uri: string) => {
        const name = uri.split('/').pop() ?? '';
        return uri.endsWith('/')
          ? { exists: true, isDirectory: true }
          : { exists: true, isDirectory: false, modificationTime: modified.get(name) };
      }) as never);
      jest
        .mocked(FileSystem.readDirectoryAsync)
        .mockImplementation((async (uri: string) =>
          uri === `${base}${row.folder}` ? [...modified.keys()] : []) as never);

      await sweepAgedAthleteFolders(NOW);

      expect(deleted()).toContain(`${base}${row.folder}old.bin`);
      expect(deleted()).not.toContain(`${base}${row.folder}fresh.bin`);
    }
  );
});
