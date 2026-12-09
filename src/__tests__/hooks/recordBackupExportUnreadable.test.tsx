/**
 * Scenario: the athlete exports the library and the engine names a ride whose kept original
 * failed its check.
 *
 * Expected behaviour: the hook reports that ride after the export, nothing after an export
 * that left none out, and clears it when the next export starts.
 */
import { act, renderHook } from '@testing-library/react-native';
import { Alert } from 'react-native';

import { useExportRecordBackup } from '@/features/settings/hooks/useBackup';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

const mockRunExport = jest.fn();

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({ runLibraryExport: (path: string) => mockRunExport(path) }),
  getNativeModule: () => null,
  isEngineReady: () => true,
}));

jest.mock('@/features/settings/lib/shareFile', () => ({
  shareExistingFile: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  getInfoAsync: jest.fn().mockResolvedValue({ exists: true, size: 4096 }),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
  readDirectoryAsync: jest.fn().mockResolvedValue([]),
}));

const outcome = (unreadableOriginals: { key: string; source: string; start: number }[]) => ({
  rides: 2,
  originals: 1,
  tables: 0,
  totalBytes: 10,
  unreadableOriginals,
});

beforeEach(() => {
  mockRunExport.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

it('reports the rides the export left an original out for, then clears them', async () => {
  const ride = { key: 'ride-a', source: 'import', start: 1_700_000_000 };
  mockRunExport.mockResolvedValueOnce(outcome([ride])).mockResolvedValueOnce(outcome([]));
  const { result } = await renderHook(() => useExportRecordBackup());
  expect(result.current.unreadableOriginals).toEqual([]);

  await act(async () => {
    await result.current.exportRecordBackup('decrypted');
  });
  expect(result.current.unreadableOriginals).toEqual([ride]);

  await act(async () => {
    await result.current.exportRecordBackup('decrypted');
  });
  expect(result.current.unreadableOriginals).toEqual([]);
});

it('reports nothing when the engine answers without a list', async () => {
  mockRunExport.mockResolvedValueOnce(undefined);
  const { result } = await renderHook(() => useExportRecordBackup());

  await act(async () => {
    await result.current.exportRecordBackup('decrypted');
  });
  expect(result.current.unreadableOriginals).toEqual([]);
});
