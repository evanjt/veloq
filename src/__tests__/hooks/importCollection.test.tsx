/**
 * Scenario: the athlete picks files, an archive or a folder and the engine's import job runs.
 * Expected behaviour: one engine call per pick, progress read each second, and every copy the
 * pick made deleted once the job's last progress arrives or the pick is cancelled.
 */
import { act, renderHook } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { FfiImportPhase } from 'veloqrs';

import { useImportCollection } from '@/features/settings/hooks/useImportCollection';
import { importPickedArchive } from '@/features/settings/lib/backup';
import {
  cancelCollectionImport,
  readImportProgress,
  startCollectionImport,
} from '@/shared/native/collectionImport';

jest.mock('expo-document-picker', () => ({
  ...jest.requireActual('expo-document-picker'),
  getDocumentAsync: jest.fn(),
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(async () => undefined),
  moveAsync: jest.fn(async () => undefined),
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
  StorageAccessFramework: {
    requestDirectoryPermissionsAsync: jest.fn(),
    readDirectoryAsync: jest.fn(),
  },
  getInfoAsync: jest.fn(),
}));
jest.mock('@/features/settings/lib/backup', () => ({
  importPickedArchive: jest.fn(),
}));
jest.mock('@/shared/native/collectionImport', () => ({
  startCollectionImport: jest.fn(() => true),
  cancelCollectionImport: jest.fn(),
  importReadsName: jest.fn((name: string) => /\.(fit|gpx|tcx|zip|gz)$/i.test(name)),
  readImportProgress: jest.fn(),
}));

const picker = DocumentPicker.getDocumentAsync as jest.Mock;
const start = startCollectionImport as jest.Mock;
const importArchive = importPickedArchive as jest.Mock;
const read = readImportProgress as jest.Mock;
const move = FileSystem.moveAsync as jest.Mock;
const del = FileSystem.deleteAsync as jest.Mock;

const empty = {
  seen: 0,
  stored: 0,
  alreadyStored: 0,
  failed: 0,
  otherFormat: 0,
  skipped: 0,
  current: undefined,
  halt: undefined,
  failures: [],
};
const running = { ...empty, phase: FfiImportPhase.Running, seen: 5, current: 'c.fit' };
const done = {
  ...empty,
  phase: FfiImportPhase.Done,
  seen: 5,
  stored: 3,
  alreadyStored: 1,
  failed: 1,
  failures: [{ name: 'd.fit', key: 'k', reason: 'truncated record' }],
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  start.mockReturnValue(true);
  read.mockReturnValue(running);
  importArchive.mockResolvedValue({
    form: 1,
    record: undefined,
    ridesStored: 0,
    ridesSkipped: 0,
    ridesRefused: 0,
    jobStarted: true,
  });
});
afterEach(() => jest.useRealTimers());

it('hands both picked files to the engine in one call', async () => {
  picker.mockResolvedValue({
    canceled: false,
    assets: [
      { uri: 'file:///cache/DocumentPicker/a1/a.fit', name: 'a.fit' },
      { uri: 'file:///cache/DocumentPicker/b2/b.fit', name: 'b.fit' },
    ],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });

  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ multiple: true, type: '*/*' }));
  expect(start).toHaveBeenCalledTimes(1);
  const dir = start.mock.calls[0][0] as string;
  expect(move.mock.calls.map(([m]) => m.to)).toEqual([`${dir}/a.fit`, `${dir}/b.fit`]);
});

it('calls nothing when the picker is cancelled', async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  expect(start).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(result.current.progress).toBeUndefined();
});

it('shows the counts and the failed file with its reason, then deletes the copies', async () => {
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/z9/all.zip', name: 'all.zip' }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  expect(importArchive).toHaveBeenCalledWith('file:///cache/DocumentPicker/z9/all.zip');
  expect(result.current.progress?.current).toBe('c.fit');
  expect(del).not.toHaveBeenCalled();

  read.mockReturnValue(done);
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });

  expect(result.current.progress).toMatchObject({ stored: 3, alreadyStored: 1, failed: 1 });
  expect(result.current.progress?.failures).toEqual([
    { name: 'd.fit', key: 'k', reason: 'truncated record' },
  ]);
  expect(del).toHaveBeenCalledWith('file:///cache/DocumentPicker/z9/all.zip', {
    idempotent: true,
  });
  read.mockClear();
  await act(async () => {
    jest.advanceTimersByTime(3000);
  });
  expect(read).not.toHaveBeenCalled();
});

it('cancels the job and still deletes the copies when it settles', async () => {
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/a1/a.fit', name: 'a.fit' }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  await act(async () => {
    result.current.cancel();
  });
  expect(cancelCollectionImport).toHaveBeenCalledTimes(1);

  read.mockReturnValue({ ...empty, phase: FfiImportPhase.Cancelled });
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  expect(del).toHaveBeenCalled();
  expect(result.current.running).toBe(false);
});

it('deletes the copies when the engine refuses to start', async () => {
  start.mockReturnValue(false);
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/a1/a.fit', name: 'a.fit' }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  expect(del).toHaveBeenCalled();
  expect(result.current.running).toBe(false);
  expect(result.current.refused).toBe(true);
});

const exportZip = {
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/e1/export.zip', name: 'export.zip' }],
};

it('sends an archive pick through the archive import and shows the export counts', async () => {
  importArchive.mockResolvedValue({
    form: 3,
    record: { placed: 12, unplaced: 0 },
    ridesStored: 2,
    ridesSkipped: 1,
    ridesRefused: 1,
    jobStarted: false,
  });
  picker.mockResolvedValue(exportZip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });

  expect(importArchive).toHaveBeenCalledWith('file:///cache/DocumentPicker/e1/export.zip');
  expect(start).not.toHaveBeenCalled();
  expect(result.current.running).toBe(false);
  expect(result.current.progress).toMatchObject({
    phase: FfiImportPhase.Done,
    seen: 4,
    stored: 2,
    alreadyStored: 1,
    failed: 1,
  });
  expect(result.current.recordPlaced).toBe(12);
  expect(del).toHaveBeenCalledWith('file:///cache/DocumentPicker/e1/export.zip', {
    idempotent: true,
  });
});

it('reports a refused archive and deletes the copy', async () => {
  importArchive.mockRejectedValue(
    Object.assign(new Error('VeloqError.Database'), {
      tag: 'Database',
      inner: { msg: 'This backup is sealed and needs its secret' },
    })
  );
  picker.mockResolvedValue(exportZip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });

  expect(result.current.failure).not.toBeNull();
  expect(result.current.progress).toBeUndefined();
  expect(result.current.running).toBe(false);
  expect(del).toHaveBeenCalled();
});

it('follows the file job when the archive is a zip of recordings', async () => {
  picker.mockResolvedValue(exportZip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  expect(start).not.toHaveBeenCalled();
  expect(result.current.running).toBe(true);
  expect(result.current.progress?.phase).toBe(FfiImportPhase.Running);
});

it('says another import is running when the archive started no job', async () => {
  importArchive.mockResolvedValue({
    form: 1,
    record: undefined,
    ridesStored: 0,
    ridesSkipped: 0,
    ridesRefused: 0,
    jobStarted: false,
  });
  picker.mockResolvedValue(exportZip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  expect(result.current.refused).toBe(true);
  expect(del).toHaveBeenCalled();
});

describe('a picked folder', () => {
  const saf = FileSystem.StorageAccessFramework as unknown as {
    requestDirectoryPermissionsAsync: jest.Mock;
    readDirectoryAsync: jest.Mock;
  };
  const info = FileSystem.getInfoAsync as jest.Mock;
  const copy = FileSystem.copyAsync as jest.Mock;
  const makeDir = FileSystem.makeDirectoryAsync as jest.Mock;
  const tree = 'content://watch/tree/root';
  const child = (path: string) => `${tree}/document/root%2F${encodeURIComponent(path)}`;

  // root/ holds Activity/{two fits}, Music/song.mp3 and GarminDevice.xml.
  const listing: Record<string, string[]> = {
    [tree]: [child('Activity'), child('Music'), child('GarminDevice.xml')],
    [child('Activity')]: [child('Activity/2026-12-01.fit'), child('Activity/2026-12-02.fit')],
    [child('Music')]: [child('Music/song.mp3')],
  };

  beforeEach(() => {
    saf.requestDirectoryPermissionsAsync.mockResolvedValue({ granted: true, directoryUri: tree });
    saf.readDirectoryAsync.mockImplementation(async (uri: string) => listing[uri] ?? []);
    info.mockImplementation(async (uri: string) => ({ exists: true, isDirectory: uri in listing }));
  });

  it('copies only the files the engine reads, under their relative path', async () => {
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });

    expect(start).toHaveBeenCalledTimes(1);
    const dir = start.mock.calls[0][0] as string;
    expect(copy.mock.calls.map(([c]) => c.to)).toEqual([
      `${dir}/Activity/2026-12-01.fit`,
      `${dir}/Activity/2026-12-02.fit`,
    ]);
    expect(makeDir).toHaveBeenCalledWith(`${dir}/Activity`, { intermediates: true });
  });

  it('starts nothing when the tree holds no file the engine reads', async () => {
    listing[tree] = [child('Music')];
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });
    expect(copy).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
});
