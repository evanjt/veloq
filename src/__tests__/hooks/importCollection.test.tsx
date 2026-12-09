/**
 * Scenario: the athlete picks files, an archive or a folder and the engine's import job runs.
 * Expected behaviour: one engine call per pick, progress read each second, and every copy the
 * pick made deleted once the job's last progress arrives or the pick is cancelled.
 */
import { act, renderHook } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Directory } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { FfiImportOrigin, FfiImportPhase } from 'veloqrs';

import { useImportCollection } from '@/features/settings/hooks/useImportCollection';
import { importPickedArchive } from '@/features/settings/lib/backup';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  readImportPreview,
  readImportProgress,
  scanCollectionImport,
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
  getFreeDiskStorageAsync: jest.fn(async () => 10_000_000_000),
  getInfoAsync: jest.fn(),
}));
jest.mock('expo-file-system', () => {
  /** A folder of the picked tree, holding what `mockTree` lists under its path. */
  class MockDirectory {
    uri: string;
    constructor(mockUri: string) {
      this.uri = mockUri;
    }
    get name() {
      return this.uri.replace(/\/$/, '').split('/').pop()!;
    }
    list() {
      return (mockTree[this.uri] ?? []).map((child: string) =>
        child.endsWith('/') ? new MockDirectory(child) : new MockFile(child)
      );
    }
    static pickDirectoryAsync = jest.fn();
  }
  class MockFile {
    uri: string;
    constructor(mockUri: string) {
      this.uri = mockUri;
    }
    get name() {
      return this.uri.split('/').pop()!;
    }
    get size() {
      return mockSizes[this.uri] ?? 1024;
    }
  }
  return { Directory: MockDirectory, File: MockFile };
});
/** Each folder of the picked tree by URI, listing its children; a folder's URI ends in a slash. */
let mockTree: Record<string, string[]> = {};
/** A picked file's size in bytes by URI, where it is not the default kilobyte. */
let mockSizes: Record<string, number> = {};
jest.mock('@/features/settings/lib/backup', () => ({
  importPickedArchive: jest.fn(),
}));
jest.mock('@/shared/native/collectionImport', () => ({
  scanCollectionImport: jest.fn(),
  readImportPreview: jest.fn(),
  confirmCollectionImport: jest.fn(() => true),
  cancelCollectionImport: jest.fn(),
  importReadsName: jest.fn((name: string) => /\.(fit|gpx|tcx|zip|gz)$/i.test(name)),
  readImportProgress: jest.fn(),
  readImportHistory: jest.fn(() => []),
  dropCollectionScan: jest.fn(),
}));

const picker = DocumentPicker.getDocumentAsync as jest.Mock;
const scan = scanCollectionImport as jest.Mock;
const confirmImport = confirmCollectionImport as jest.Mock;
const preview = readImportPreview as jest.Mock;
const scanned = {
  runId: 3,
  totals: { new: 2, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 },
  imported: false,
};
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
  // A zip of an export holds no recording, so its scan reads nothing and the archive import runs.
  scan.mockImplementation(async (uri: string) =>
    uri.endsWith('.zip')
      ? { runId: 9, totals: { ...scanned.totals, new: 0 }, imported: false }
      : scanned
  );
  confirmImport.mockReturnValue(true);
  preview.mockReturnValue({ entries: [], sports: [] });
  read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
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
  expect(scan).toHaveBeenCalledTimes(1);
  expect(confirmImport).not.toHaveBeenCalled();
  const dir = scan.mock.calls[0][0] as string;
  expect(move.mock.calls.map(([m]) => m.to)).toEqual([`${dir}/a.fit`, `${dir}/b.fit`]);
});

it('calls nothing when the picker is cancelled', async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  expect(scan).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(result.current.progress).toBeUndefined();
});

it('shows the counts and the failed file with its reason, then deletes the copies', async () => {
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/z9/all.zip', name: 'all.zip' }],
  });
  importArchive.mockImplementation(async () => {
    read.mockReturnValue(running);
    return { form: 1, ridesStored: 0, ridesSkipped: 0, ridesRefused: 0, jobStarted: true };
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
    result.current.confirm();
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

it('keeps the preview and says so when the engine refuses to store', async () => {
  confirmImport.mockReturnValue(false);
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/a1/a.fit', name: 'a.fit' }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  await act(async () => {
    result.current.confirm();
  });
  expect(result.current.running).toBe(false);
  expect(result.current.refused).toBe(true);
  expect(result.current.preview?.runId).toBe(3);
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
  expect(confirmImport).not.toHaveBeenCalled();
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
  read.mockReturnValue(running);
  picker.mockResolvedValue(exportZip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  expect(confirmImport).not.toHaveBeenCalled();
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

describe('a folder picked on iOS', () => {
  const pick = Directory.pickDirectoryAsync as jest.Mock;
  const copy = FileSystem.copyAsync as jest.Mock;
  const root =
    'file:///private/var/mobile/Containers/Shared/AppGroup/X/File%20Provider%20Storage/Watch/';
  const originalOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'ios';
    mockTree = {
      [root]: [`${root}Activity/`, `${root}Music/`, `${root}GarminDevice.xml`],
      [`${root}Activity/`]: [`${root}Activity/2026-12-01.fit`, `${root}Activity/Laps/`],
      [`${root}Activity/Laps/`]: [`${root}Activity/Laps/2026-12-02.FIT.gz`],
      [`${root}Music/`]: [`${root}Music/song.mp3`],
    };
    mockSizes = {};
    pick.mockImplementation(async () => new Directory(root));
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('copies every file the engine reads, at any depth, under its relative path, and scans it', async () => {
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });

    expect(scan).toHaveBeenCalledTimes(1);
    const [dir, origin] = scan.mock.calls[0] as [string, FfiImportOrigin];
    expect(origin).toBe(FfiImportOrigin.Folder);
    expect(copy.mock.calls.map(([c]) => c)).toEqual([
      { from: `${root}Activity/2026-12-01.fit`, to: `${dir}/Activity/2026-12-01.fit` },
      {
        from: `${root}Activity/Laps/2026-12-02.FIT.gz`,
        to: `${dir}/Activity/Laps/2026-12-02.FIT.gz`,
      },
    ]);
    expect(confirmImport).not.toHaveBeenCalled();
    expect(result.current.preview).toBeDefined();
    expect(result.current.scanning).toBe(false);
  });

  it('stores the scanned folder only once the preview is confirmed', async () => {
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });
    await act(async () => {
      result.current.confirm();
    });
    expect(confirmImport).toHaveBeenCalledTimes(1);
    expect(confirmImport.mock.calls[0][0]).toBe(scanned.runId);
  });

  it('copies nothing and says so when the folder will not fit on the device', async () => {
    mockSizes[`${root}Activity/2026-12-01.fit`] = 20_000_000_000;
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });
    expect(copy).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(result.current.lowSpace).toBe(true);
  });

  it('starts nothing when the picker is dismissed', async () => {
    pick.mockRejectedValue(Object.assign(new Error('dismissed'), { code: 'ERR_PICKER_CANCELLED' }));
    const { result } = await renderHook(() => useImportCollection());
    await act(async () => {
      await result.current.pickFolder();
    });
    expect(copy).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    expect(result.current.scanning).toBe(false);
  });
});

describe('a folder picked on Android', () => {
  const originalOS = Platform.OS;
  beforeEach(() => {
    Platform.OS = 'android';
  });
  afterEach(() => {
    Platform.OS = originalOS;
  });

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

    expect(scan).toHaveBeenCalledTimes(1);
    const dir = scan.mock.calls[0][0] as string;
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
    expect(scan).not.toHaveBeenCalled();
  });
});
