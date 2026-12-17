/**
 * Scenario: the athlete picks a zip of recordings holding two new rides and one the library
 * already holds, then confirms; later the screen is opened again while a job runs.
 * Expected behaviour: the pick scans and stores nothing, the preview carries the totals by class,
 * Import starts the store of the scanned run, and a screen that opens on a running job follows it.
 */
import { act, renderHook } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { FfiImportClass, FfiImportPhase } from 'veloqrs';

import { useImportCollection } from '@/features/settings/hooks/useImportCollection';
import { deleteOpenedPreview } from '@/features/settings/lib/backup/openedBackup';
import { importPickedArchive } from '@/features/settings/lib/backup/backup';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  readImportPreview,
  dropCollectionScan,
  readImportProgress,
  scanCollectionImport,
} from '@/shared/native/collectionImport';

jest.mock('expo-document-picker', () => ({
  ...jest.requireActual('expo-document-picker'),
  getDocumentAsync: jest.fn(),
}));
const mockOpenSheet = jest.fn(async () => ({ kind: 'cancelled' }));
jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => mockOpenSheet }));
jest.mock('expo-file-system', () => ({
  ...jest.requireActual('expo-file-system'),
  File: jest.fn(() => ({ bytes: async () => new Uint8Array([123, 125]) })),
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(async () => undefined),
  moveAsync: jest.fn(async () => undefined),
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
  getFreeDiskStorageAsync: jest.fn(async () => 10_000_000_000),
  StorageAccessFramework: {
    requestDirectoryPermissionsAsync: jest.fn(),
    readDirectoryAsync: jest.fn(),
  },
  getInfoAsync: jest.fn(),
}));
jest.mock('@/features/settings/lib/backup/backup', () => ({ importPickedArchive: jest.fn() }));
jest.mock('@/features/settings/lib/backup/openedBackup', () => ({
  deleteOpenedPreview: jest.fn(),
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
const preview = readImportPreview as jest.Mock;
const confirm = confirmCollectionImport as jest.Mock;
const read = readImportProgress as jest.Mock;
const importArchive = importPickedArchive as jest.Mock;
const del = FileSystem.deleteAsync as jest.Mock;
const freeSpace = FileSystem.getFreeDiskStorageAsync as jest.Mock;

const totals = { new: 2, enhances: 0, held: 1, notActivity: 0, unsupported: 0, unreadable: 0 };
const counts = {
  seen: 0,
  stored: 0,
  alreadyStored: 0,
  linked: 0,
  ambiguous: 0,
  failed: 0,
  notActivity: 0,
  otherFormat: 0,
  skipped: 0,
  failures: [],
};
const zip = {
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/z1/rides.zip', name: 'rides.zip', size: 4000 }],
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  freeSpace.mockResolvedValue(10_000_000_000);
  read.mockReturnValue({ ...counts, phase: FfiImportPhase.Idle });
  scan.mockResolvedValue({ runId: 7, totals, imported: false });
  preview.mockReturnValue({
    runId: 7,
    confirmed: false,
    totals,
    kind: FfiImportClass.New,
    sports: [{ sport: 'Ride', count: 2 }],
    firstStart: 1_700_000_000,
    lastStart: 1_700_086_400,
    entries: [
      { index: 0, name: 'a.fit', sport: 'Ride' },
      { index: 1, name: 'b.fit', sport: 'Ride' },
    ],
  });
});
afterEach(() => jest.useRealTimers());

it('scans a picked zip, shows the totals and stores nothing until Import is pressed', async () => {
  picker.mockResolvedValue(zip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });

  expect(scan).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
  expect(importArchive).not.toHaveBeenCalled();
  expect(result.current.running).toBe(false);
  expect(result.current.preview?.runId).toBe(7);
  expect(result.current.preview?.totals).toEqual(totals);
  expect(result.current.preview?.entries.map((e) => e.name)).toEqual(['a.fit', 'b.fit']);
  expect(del).not.toHaveBeenCalled();

  read.mockReturnValue({ ...counts, phase: FfiImportPhase.Running, total: 3, seen: 1 });
  await act(async () => {
    result.current.confirm();
  });
  expect(confirm).toHaveBeenCalledWith(7);
  expect(result.current.preview).toBeUndefined();
  expect(result.current.running).toBe(true);
  expect(result.current.progress?.total).toBe(3);
});

it('is busy while the scan runs', async () => {
  let finish: (value: unknown) => void = () => {};
  scan.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  picker.mockResolvedValue(zip);
  const { result } = await renderHook(() => useImportCollection());
  let picked: Promise<void> = Promise.resolve();
  await act(async () => {
    picked = result.current.pickArchive();
  });
  expect(result.current.scanning).toBe(true);
  await act(async () => {
    finish({ runId: 7, totals, imported: false });
    await picked;
  });
  expect(result.current.scanning).toBe(false);
});

it('discards the copies and stores nothing when the preview is dismissed', async () => {
  picker.mockResolvedValue(zip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  await act(async () => {
    await result.current.dismiss();
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(dropCollectionScan).toHaveBeenCalledTimes(1);
  expect(result.current.preview).toBeUndefined();
  expect(del).toHaveBeenCalledWith('file:///cache/DocumentPicker/z1/rides.zip', {
    idempotent: true,
  });
});

it('falls back to the archive import when the zip holds no recordings', async () => {
  scan.mockResolvedValue({
    runId: 8,
    totals: { ...totals, new: 0, held: 0, unsupported: 3 },
    imported: false,
  });
  importArchive.mockResolvedValue({
    form: 3,
    record: { placed: 4, unplaced: 0 },
    ridesStored: 1,
    ridesSkipped: 0,
    ridesRefused: 0,
    jobStarted: false,
  });
  picker.mockResolvedValue(zip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  expect(importArchive).toHaveBeenCalledWith('file:///cache/DocumentPicker/z1/rides.zip');
  expect(result.current.preview).toBeUndefined();
  expect(result.current.recordPlaced).toBe(4);
});

it('pages one class of the preview on request', async () => {
  picker.mockResolvedValue(zip);
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickArchive();
  });
  preview.mockReturnValue({
    runId: 7,
    confirmed: false,
    totals,
    kind: FfiImportClass.Held,
    sports: [],
    entries: [{ index: 0, name: 'old.fit' }],
  });
  await act(async () => {
    result.current.showClass(FfiImportClass.Held);
  });
  expect(preview).toHaveBeenLastCalledWith(7, FfiImportClass.Held, 0, expect.any(Number));
  expect(result.current.preview?.kind).toBe(FfiImportClass.Held);
  expect(result.current.preview?.entries.map((e) => e.name)).toEqual(['old.fit']);
});

it('follows a job already running when the screen opens', async () => {
  read.mockReturnValue({ ...counts, phase: FfiImportPhase.Running, total: 9, seen: 4, stored: 3 });
  const { result } = await renderHook(() => useImportCollection());
  expect(result.current.running).toBe(true);
  expect(result.current.progress).toMatchObject({ total: 9, seen: 4, stored: 3 });

  read.mockReturnValue({ ...counts, phase: FfiImportPhase.Done, total: 9, seen: 9, stored: 8 });
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  expect(result.current.running).toBe(false);
  expect(result.current.progress?.stored).toBe(8);
});

it('shows nothing running when the screen opens with no job', async () => {
  const { result } = await renderHook(() => useImportCollection());
  expect(result.current.running).toBe(false);
  expect(result.current.progress).toBeUndefined();
});

it('refuses a pick the free space cannot hold and copies nothing', async () => {
  freeSpace.mockResolvedValue(1000);
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/a/a.fit', name: 'a.fit', size: 50_000 }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  expect(scan).not.toHaveBeenCalled();
  expect(result.current.lowSpace).toBe(true);
});

it('opens the strength sheet for a single picked set list and scans nothing', async () => {
  picker.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///cache/DocumentPicker/s/Press.csv', name: 'Press.csv', size: 2 }],
  });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    await result.current.pickFiles();
  });
  expect(mockOpenSheet).toHaveBeenCalledTimes(1);
  expect(mockOpenSheet).toHaveBeenCalledWith(
    'sheets/strength-import',
    expect.objectContaining({ fileName: 'Press.csv' })
  );
  expect(scan).not.toHaveBeenCalled();
});

it('cancels a running confirm', async () => {
  read.mockReturnValue({ ...counts, phase: FfiImportPhase.Running });
  const { result } = await renderHook(() => useImportCollection());
  await act(async () => {
    result.current.cancel();
  });
  expect(cancelCollectionImport).toHaveBeenCalledTimes(1);
});

describe('a screen opened on a run an opened file left for the preview', () => {
  it('shows that run, and removes its folder when Discard is pressed', async () => {
    const { result } = await renderHook(() => useImportCollection(7));

    expect(scan).not.toHaveBeenCalled();
    expect(result.current.preview?.runId).toBe(7);
    expect(result.current.preview?.totals).toEqual(totals);
    expect(result.current.preview?.entries.map((e) => e.name)).toEqual(['a.fit', 'b.fit']);

    await act(async () => {
      await result.current.dismiss();
    });
    expect(result.current.preview).toBeUndefined();
    expect(deleteOpenedPreview).toHaveBeenCalledWith(7);
  });

  it('removes the folder once the confirmed import settles, not before', async () => {
    const { result } = await renderHook(() => useImportCollection(7));
    read.mockReturnValue({ ...counts, phase: FfiImportPhase.Running, total: 3, seen: 1 });
    await act(async () => {
      result.current.confirm();
    });
    expect(confirm).toHaveBeenCalledWith(7);
    expect(deleteOpenedPreview).not.toHaveBeenCalled();

    read.mockReturnValue({ ...counts, phase: FfiImportPhase.Done, total: 3, seen: 3 });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(deleteOpenedPreview).toHaveBeenCalledWith(7);
  });

  it('shows nothing when the run is gone', async () => {
    preview.mockReturnValue(undefined);
    const { result } = await renderHook(() => useImportCollection(7));
    expect(result.current.preview).toBeUndefined();
    expect(deleteOpenedPreview).toHaveBeenCalledWith(7);
  });
});
