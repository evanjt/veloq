import { act, renderHook, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { Directory } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { settings } from 'veloqrs';
import {
  FfiImportOrigin,
  FfiImportPhase,
  FfiImportClass,
  FfiImportRunState,
  type FfiImportHistoryRun,
} from 'veloqrs';
import { useImportCollection } from '@/features/settings/hooks/useImportCollection';
import { importPickedArchive } from '@/features/settings/lib/backup/backup';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  readImportPreview,
  readImportSummary,
  readImportProgress,
  scanCollectionImport,
  dropCollectionScan,
  readImportHistory,
} from '@/shared/native/collectionImport';
import React from 'react';
import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { releaseScan, scanInHand } from '@/features/settings/lib/scanInHand';
import { stagedPick, installImportModule } from '@/__tests__/__shared__/importModule';

jest.mock('expo-document-picker', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-document-picker', [
    () => ({
      ...jest.requireActual('expo-document-picker'),
      getDocumentAsync: jest.fn(),
    }),
    () => jest.requireActual('expo-document-picker'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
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
    }),
    () => jest.requireActual('expo-file-system/legacy'),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
      makeDirectoryAsync: jest.fn(async () => undefined),
      writeAsStringAsync: jest.fn(async () => undefined),
      readAsStringAsync: jest.fn(async () => ''),
      readDirectoryAsync: jest.fn(async () => []),
      deleteAsync: jest.fn(async () => undefined),
      copyAsync: jest.fn(async () => undefined),
      moveAsync: jest.fn(async () => undefined),
      downloadAsync: jest.fn(),
      uploadAsync: jest.fn(),
    }),
  ])
);

jest.mock('expo-file-system', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system', [
    () => {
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
    },
    () => jest.requireActual('expo-file-system'),
  ])
);

jest.mock('@/features/settings/lib/backup/backup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/backup/backup',
    [
      () => ({
        importPickedArchive: jest.fn(),
      }),
      () => jest.requireActual('@/features/settings/lib/backup/backup'),
    ]
  )
);

jest.mock('@/shared/native/collectionImport', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/collectionImport', [
    () => ({
      scanCollectionImport: jest.fn(),
      readImportPreview: jest.fn(),
      readImportSummary: jest.fn(),
      confirmCollectionImport: jest.fn(() => true),
      cancelCollectionImport: jest.fn(),
      importReadsName: jest.fn((name: string) => /\.(fit|gpx|tcx|zip|gz)$/i.test(name)),
      readImportProgress: jest.fn(),
      readImportHistory: jest.fn(() => []),
      dropCollectionScan: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/collectionImport'),
    () => ({
      scanCollectionImport: jest.fn(),
      readImportPreview: jest.fn(),
      readImportSummary: jest.fn(),
      confirmCollectionImport: jest.fn(() => true),
      cancelCollectionImport: jest.fn(),
      importReadsName: jest.fn(() => true),
      readImportProgress: jest.fn(() => ({ phase: 0, failures: [] })),
      readImportHistory: jest.fn(),
      dropCollectionScan: jest.fn(),
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    ],
    1
  )
);

jest.mock('@/features/settings/hooks/useImportCollection', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useImportCollection',
    [
      () => jest.requireActual('@/features/settings/hooks/useImportCollection'),
      () => ({
        useImportCollection: jest.fn(),
      }),
    ],
    1
  )
);

let mockTree: Record<string, string[]> = {};

const mockNative = installImportModule();

afterEach(() => {
  const hand = scanInHand();
  if (hand) releaseScan(hand);
});

const staged = stagedPick;

let mockSizes: Record<string, number> = {};

const picker = DocumentPicker.getDocumentAsync as jest.Mock;

const scan = scanCollectionImport as jest.Mock;

const confirmImport = confirmCollectionImport as jest.Mock;

const pages = readImportPreview as jest.Mock;

const summaryRead = readImportSummary as jest.Mock;

const scanned = {
  runId: 3,
  totals: { new: 2, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 },
  imported: false,
};

const importArchive = importPickedArchive as jest.Mock;

const read = readImportProgress as jest.Mock;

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

const exportZip = {
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/e1/export.zip', name: 'export.zip' }],
};

const totals = { new: 2, enhances: 0, held: 1, notActivity: 0, unsupported: 0, unreadable: 0 };

/** The engine's summary of a run: its totals and nothing else drawn on it. */
function summaryOf(runId: number, runTotals: typeof totals, extra: object = {}) {
  return {
    runId,
    confirmed: false,
    totals: runTotals,
    possibleDuplicates: 0,
    distance: 0,
    elapsed: 0,
    sports: [],
    years: [],
    undated: { new: 0, enhances: 0, held: 0 },
    refusals: [],
    ...extra,
  };
}

function show(state: object) {
  const actions = {
    pickFiles: jest.fn(),
    pickArchive: jest.fn(),
    pickFolder: jest.fn(),
    confirm: jest.fn(),
    dismiss: jest.fn(),
    cancel: jest.fn(),
    finish: jest.fn(),
  };
  (useImportCollection as jest.Mock).mockReturnValue({
    running: false,
    history: [],
    scanning: false,
    refused: false,
    lowSpace: false,
    noFiles: false,
    failure: null,
    ...actions,
    ...state,
  });
  render(<ImportCollection isDark={false} />);
  return actions;
}

const none = { new: 0, enhances: 0, held: 0, notActivity: 0, unsupported: 0, unreadable: 0 };

const noOutcomes = {
  stored: 0,
  ambiguous: 0,
  linked: 0,
  held: 0,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
};

const confirmed: FfiImportHistoryRun = {
  runId: 1,
  origin: FfiImportOrigin.Picker,
  label: 'orchard',
  state: FfiImportRunState.Done,
  startedAt: 1_700_000_000,
  confirmed: true,
  scanned: { ...none, new: 3, held: 1 },
  outcomes: { ...noOutcomes, stored: 3, held: 1 },
};

const dismissed: FfiImportHistoryRun = {
  runId: 2,
  origin: FfiImportOrigin.Folder,
  state: FfiImportRunState.Previewed,
  startedAt: 1_700_100_000,
  confirmed: false,
  scanned: { ...none, new: 2 },
  outcomes: noOutcomes,
};

// Read through the selected variant of the import stand-in on every use.
const history = new Proxy(function () {} as unknown as jest.Mock, {
  get: (_target, member) => (readImportHistory as unknown as Record<PropertyKey, unknown>)[member],
});

afterAll(settleVariants);

describe('importCollection', () => {
  beforeAll(() => {
    useVariant('expo-document-picker', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-file-system', 0);
    useVariant('@/features/settings/lib/backup/backup', 0);
    useVariant('@/shared/native/collectionImport', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/settings/hooks/useImportCollection', 1);
  });

  describe('importCollection', () => {
    beforeAll(() => {
      useVariant('expo-document-picker', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('expo-file-system', 0);
      useVariant('@/features/settings/lib/backup/backup', 0);
      useVariant('@/shared/native/collectionImport', 0);
      useVariant('react-i18next', 0);
      useVariant('@/features/settings/hooks/useImportCollection', 0);
    });

    /**
     * Scenario: the athlete picks files, an archive or a folder and the engine's import job runs.
     * Expected behaviour: one engine call per pick, progress read each second, and every copy the
     * pick made deleted once the job's last progress arrives or the pick is cancelled.
     */

    /** Each folder of the picked tree by URI, listing its children; a folder's URI ends in a slash. */

    /** A picked file's size in bytes by URI, where it is not the default kilobyte. */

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
      summaryRead.mockImplementation((runId: number) => summaryOf(runId, scanned.totals));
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

      expect(picker).toHaveBeenCalledWith(
        expect.objectContaining({ multiple: true, type: '*/*', copyToCacheDirectory: false })
      );
      expect(scan).toHaveBeenCalledTimes(1);
      expect(confirmImport).not.toHaveBeenCalled();
      const { dir, sources } = staged();
      expect(scan.mock.calls[0][0]).toBe(dir);
      expect(dir.startsWith('file:///cache/collection-imports/')).toBe(true);
      expect(sources.map((source) => source.name)).toEqual(['a.fit', 'b.fit']);
    });

    it('calls nothing when the picker is cancelled', async () => {
      picker.mockResolvedValue({ canceled: true, assets: null });
      const { result } = await renderHook(() => useImportCollection());
      await act(async () => {
        await result.current.pickFiles();
      });
      expect(scan).not.toHaveBeenCalled();
      expect(mockNative.stage).not.toHaveBeenCalled();
      expect(mockNative.keepRunning).not.toHaveBeenCalled();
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
      const { dir } = staged();
      expect(importArchive).toHaveBeenCalledWith(`${dir}/all.zip`);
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
      expect(del).toHaveBeenCalledWith(dir, { idempotent: true });
      read.mockClear();
      await act(async () => {
        jest.advanceTimersByTime(3000);
      });
      expect(read).not.toHaveBeenCalled();
    });

    it('returns to the pick state with a fresh history when the result is dismissed', async () => {
      picker.mockResolvedValue({
        canceled: false,
        assets: [{ uri: 'file:///cache/DocumentPicker/f1/f.zip', name: 'f.zip' }],
      });
      importArchive.mockImplementation(async () => {
        read.mockReturnValue(running);
        return { form: 1, ridesStored: 0, ridesSkipped: 0, ridesRefused: 0, jobStarted: true };
      });
      const { result } = await renderHook(() => useImportCollection());
      await act(async () => {
        await result.current.pickArchive();
      });
      read.mockReturnValue(done);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(result.current.progress?.phase).toBe(FfiImportPhase.Done);

      history.mockReturnValue([confirmed]);
      act(() => {
        result.current.finish();
      });

      expect(result.current.progress).toBeUndefined();
      expect(result.current.history).toEqual([confirmed]);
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

    it('opens the preview from one summary read and reads no page of entries', async () => {
      picker.mockResolvedValue({
        canceled: false,
        assets: [{ uri: 'file:///cache/DocumentPicker/a1/a.fit', name: 'a.fit' }],
      });
      const { result } = await renderHook(() => useImportCollection());
      await act(async () => {
        await result.current.pickFiles();
      });
      expect(summaryRead).toHaveBeenCalledTimes(1);
      expect(summaryRead).toHaveBeenCalledWith(3);
      expect(pages).not.toHaveBeenCalled();
      expect(result.current.preview?.totals).toEqual(scanned.totals);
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

      const { dir } = staged();
      expect(importArchive).toHaveBeenCalledWith(`${dir}/export.zip`);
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
      expect(del).toHaveBeenCalledWith(dir, { idempotent: true });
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

    describe('a scan reads its entries', () => {
      const scanningAt = (seen: number, total?: number) => ({
        ...empty,
        phase: FfiImportPhase.Scanning,
        seen,
        total,
      });

      it('reports the entries read, and of the total, while the scan call is pending', async () => {
        let finish: (value: typeof scanned) => void = () => {};
        scan.mockImplementation(() => new Promise<typeof scanned>((resolve) => (finish = resolve)));
        picker.mockResolvedValue({
          canceled: false,
          assets: [{ uri: 'file:///cache/DocumentPicker/s1/s.fit', name: 's.fit' }],
        });
        const { result } = await renderHook(() => useImportCollection());
        read.mockReturnValue(scanningAt(40, 300));
        let picking: Promise<void> = Promise.resolve();
        await act(async () => {
          picking = result.current.pickFiles();
          for (let turn = 0; turn < 20 && scan.mock.calls.length === 0; turn++) {
            await Promise.resolve();
          }
        });
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(scan).toHaveBeenCalledTimes(1);
        expect(result.current.scanning).toBe(true);
        expect(result.current.scanRead).toEqual({ seen: 40, total: 300 });

        read.mockReturnValue(scanningAt(120));
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(result.current.scanRead).toEqual({ seen: 120, total: undefined });

        await act(async () => {
          finish(scanned);
          await picking;
        });
        expect(result.current.scanning).toBe(false);
        expect(result.current.scanRead).toBeUndefined();
      });

      it('takes up a scan the engine resumed at launch and opens its preview when it ends', async () => {
        read.mockReturnValue(scanningAt(7, 20));
        const { result } = await renderHook(() => useImportCollection());
        expect(result.current.scanning).toBe(true);
        expect(result.current.scanRead).toEqual({ seen: 7, total: 20 });

        read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
        (readImportHistory as jest.Mock).mockReturnValue([
          { runId: 3, state: FfiImportRunState.Previewed, label: 'ride.zip' },
        ]);
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(result.current.scanning).toBe(false);
        expect(result.current.preview?.runId).toBe(3);
        (readImportHistory as jest.Mock).mockReturnValue([]);
      });

      it('settles on the pick state when the resumed scan ends with no preview', async () => {
        read.mockReturnValue(scanningAt(7));
        const { result } = await renderHook(() => useImportCollection());
        read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
        await act(async () => {
          jest.advanceTimersByTime(1000);
        });
        expect(result.current.scanning).toBe(false);
        expect(result.current.preview).toBeUndefined();
      });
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
      const copy = mockNative.stage;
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
        expect(staged()).toEqual({
          dir,
          sources: [
            { uri: `${root}Activity/2026-12-01.fit`, name: 'Activity/2026-12-01.fit', size: 1024 },
            {
              uri: `${root}Activity/Laps/2026-12-02.FIT.gz`,
              name: 'Activity/Laps/2026-12-02.FIT.gz',
              size: 1024,
            },
          ],
        });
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
        pick.mockRejectedValue(
          Object.assign(new Error('dismissed'), { code: 'ERR_PICKER_CANCELLED' })
        );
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
      const copy = mockNative.stage;
      const tree = 'content://watch/tree/root';
      const child = (path: string) => `${tree}/document/root%2F${encodeURIComponent(path)}`;

      // root/ holds Activity/{two fits}, Music/song.mp3 and GarminDevice.xml.
      const listing: Record<string, string[]> = {
        [tree]: [child('Activity'), child('Music'), child('GarminDevice.xml')],
        [child('Activity')]: [child('Activity/2026-12-01.fit'), child('Activity/2026-12-02.fit')],
        [child('Music')]: [child('Music/song.mp3')],
      };

      beforeEach(() => {
        saf.requestDirectoryPermissionsAsync.mockResolvedValue({
          granted: true,
          directoryUri: tree,
        });
        // As the provider answers: listing a document that is not a folder rejects, and
        // getInfoAsync reports every document, folders included, as a file.
        saf.readDirectoryAsync.mockImplementation(async (uri: string) => {
          if (!(uri in listing)) throw new Error(`Cannot read directory ${uri}`);
          return listing[uri];
        });
        info.mockImplementation(async () => ({ exists: true, isDirectory: false }));
        listing[tree] = [child('Activity'), child('Music'), child('GarminDevice.xml')];
      });

      it('copies only the files the engine reads, under their relative path', async () => {
        const { result } = await renderHook(() => useImportCollection());
        await act(async () => {
          await result.current.pickFolder();
        });

        expect(scan).toHaveBeenCalledTimes(1);
        const { dir, sources } = staged();
        expect(scan.mock.calls[0][0]).toBe(dir);
        expect(sources.map((source) => source.name)).toEqual([
          'Activity/2026-12-01.fit',
          'Activity/2026-12-02.fit',
        ]);
      });

      it('starts nothing when the tree holds no file the engine reads', async () => {
        listing[tree] = [child('Music')];
        const { result } = await renderHook(() => useImportCollection());
        await act(async () => {
          await result.current.pickFolder();
        });
        expect(copy).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
        expect(result.current.noFiles).toBe(true);
      });

      it('finds files nested two folders down', async () => {
        listing[tree] = [child('Watch')];
        listing[child('Watch')] = [child('Watch/Activity')];
        listing[child('Watch/Activity')] = [child('Watch/Activity/ride.gpx')];
        const { result } = await renderHook(() => useImportCollection());
        await act(async () => {
          await result.current.pickFolder();
        });
        expect(staged().sources.map((source) => source.name)).toEqual(['Watch/Activity/ride.gpx']);
        expect(result.current.noFiles).toBe(false);
      });

      describe('the folder kept for the next import', () => {
        const store = new Map<string, string>();
        const doneSeen = (seen: number) => ({ ...done, seen, stored: seen, failures: [] });

        beforeEach(() => {
          listing[tree] = [child('Activity'), child('Music'), child('GarminDevice.xml')];
          store.clear();
          (settings.getSetting as jest.Mock).mockImplementation((key: string) => store.get(key));
          (settings.setSetting as jest.Mock).mockImplementation((key: string, value: string) => {
            store.set(key, value);
          });
          (settings.deleteSetting as jest.Mock).mockImplementation((key: string) => {
            store.delete(key);
          });
        });

        async function importFolderOnce(seen: number) {
          const hook = await renderHook(() => useImportCollection());
          await act(async () => {
            await hook.result.current.pickFolder();
          });
          read.mockReturnValue({ ...doneSeen(seen), phase: FfiImportPhase.Running });
          await act(async () => {
            hook.result.current.confirm();
          });
          read.mockReturnValue(doneSeen(seen));
          await act(async () => {
            jest.advanceTimersByTime(1000);
          });
          return hook;
        }

        it('keeps the folder once an import that saw files ends, and offers it again', async () => {
          await importFolderOnce(2);
          const again = await renderHook(() => useImportCollection());
          expect(again.result.current.keptFolder?.name).toBe('root');
        });

        it('keeps nothing when the import saw no file', async () => {
          await importFolderOnce(0);
          const again = await renderHook(() => useImportCollection());
          expect(again.result.current.keptFolder).toBeNull();
        });

        it('rescans the kept folder without opening the picker', async () => {
          await importFolderOnce(2);
          saf.requestDirectoryPermissionsAsync.mockClear();
          saf.readDirectoryAsync.mockClear();
          scan.mockClear();
          const again = await renderHook(() => useImportCollection());
          await act(async () => {
            await again.result.current.importAgain();
          });
          expect(saf.requestDirectoryPermissionsAsync).not.toHaveBeenCalled();
          expect(saf.readDirectoryAsync).toHaveBeenCalledWith(tree);
          expect(scan).toHaveBeenCalledTimes(1);
          expect(scan.mock.calls[0][1]).toBe(FfiImportOrigin.Folder);
        });

        it('opens the picker at the kept folder when the folder is gone', async () => {
          await importFolderOnce(2);
          scan.mockClear();
          info.mockImplementation(async () => ({ exists: false, isDirectory: false }));
          const again = await renderHook(() => useImportCollection());
          await act(async () => {
            await again.result.current.importAgain();
          });
          expect(saf.requestDirectoryPermissionsAsync).toHaveBeenLastCalledWith(tree);
          expect(again.result.current.keptFolderGone).toBe(true);
        });

        it('keeps no folder when the preview is dismissed', async () => {
          const hook = await renderHook(() => useImportCollection());
          await act(async () => {
            await hook.result.current.pickFolder();
          });
          await act(async () => {
            await hook.result.current.dismiss();
          });
          const again = await renderHook(() => useImportCollection());
          expect(again.result.current.keptFolder).toBeNull();
        });
      });
    });
  });

  describe('ImportCollection', () => {
    beforeAll(() => {
      useVariant('expo-document-picker', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('expo-file-system', 1);
      useVariant('@/features/settings/lib/backup/backup', 1);
      useVariant('@/shared/native/collectionImport', 1);
      useVariant('react-i18next', 1);
      useVariant('@/features/settings/hooks/useImportCollection', 1);
    });

    /**
     * Scenario: the collection import screen shows a scanned pick, a running job, and the counts of a
     * job that stored every file or of one where a file failed.
     *
     * Expected behaviour: the screen shows the totals by class, Import stores only on press, and a
     * running job shows its total. A clean import shows one stored-of-seen line and no row for a zero
     * count. A failure is counted once, in the failures heading, and has no Failed row once that list
     * shows. A running job keeps its Failed row, because no list is shown yet.
     */

    it('shows the totals by class and stores only when Import is pressed', () => {
      const actions = show({
        preview: summaryOf(4, totals, { sports: [{ sport: 'Ride', count: 2 }] }),
      });
      expect(screen.getByTestId('import-collection-class-new')).toHaveTextContent(/2$/);
      expect(screen.getByTestId('import-collection-class-held')).toHaveTextContent(/1$/);
      expect(screen.queryByTestId('import-collection-class-unreadable')).toBeNull();
      expect(actions.confirm).not.toHaveBeenCalled();

      fireEvent.press(screen.getByTestId('import-collection-confirm'));
      expect(actions.confirm).toHaveBeenCalledTimes(1);
    });

    describe('the summary preview', () => {
      const years = [2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024].map((year, i) => ({
        year,
        counts: { new: 100 + i, enhances: i === 8 ? 37 : 0, held: 20 + i },
        months: [],
      }));
      const summary = summaryOf(
        4,
        { new: 1204, enhances: 37, held: 212, notActivity: 0, unsupported: 1, unreadable: 2 },
        {
          possibleDuplicates: 3,
          firstStart: Date.UTC(2016, 0, 5) / 1000,
          lastStart: Date.UTC(2024, 10, 20) / 1000,
          distance: 51_200_000,
          elapsed: 7_200_000,
          sports: [
            { sport: 'Ride', count: 1000 },
            { sport: 'Run', count: 204 },
          ],
          years,
          refusals: [
            { kind: FfiImportClass.Unreadable, reason: 'truncated record', count: 2, names: [] },
            { kind: FfiImportClass.Unsupported, reason: 'a map file', count: 1, names: [] },
          ],
        }
      );

      it('draws the headline, a bar per year newest first, the class rows and the refusals', () => {
        show({ preview: summary });
        expect(screen.getByTestId('import-collection-headline')).toHaveTextContent(/^1,204/);
        const bars = screen.getAllByTestId(/^import-collection-year-\d+$/);
        expect(bars.map((bar) => bar.props.testID)).toEqual(
          [2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016].map(
            (year) => `import-collection-year-${year}`
          )
        );
        expect(bars[0]?.props.accessibilityLabel).toContain('"year":"2024"');
        expect(bars[0]?.props.accessibilityLabel).toContain('"enhances":37');
        expect(screen.getByTestId('import-collection-class-possibleDuplicates')).toHaveTextContent(
          /3$/
        );
        expect(screen.getAllByTestId(/^import-collection-refusal-/)).toHaveLength(2);
        expect(screen.queryByTestId('import-collection-class-notActivity')).toBeNull();
        expect(screen.queryByText(/\.fit/)).toBeNull();
      });

      it('opens the entry list on the class pressed', () => {
        show({ preview: summary });
        fireEvent.press(screen.getByTestId('import-collection-class-enhances'));
        expect(router.push).toHaveBeenCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'enhances' },
        });
      });

      it('opens the entry list at the first month of the year pressed', () => {
        show({ preview: summary });
        fireEvent.press(screen.getByTestId('import-collection-year-2021'));
        expect(router.push).toHaveBeenCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'new', year: '2021' },
        });
      });

      it('disables Import when nothing is new or fills in', () => {
        show({
          preview: summaryOf(4, { ...none, held: 5 }),
        });
        expect(screen.getByTestId('import-collection-confirm')).toBeDisabled();
        expect(screen.queryByTestId('import-collection-headline')).toBeNull();
        expect(screen.queryByTestId('import-collection-class-new')).toBeNull();
      });
    });

    it('says so when the folder picked holds no file the engine reads', () => {
      show({ noFiles: true });
      expect(screen.getByTestId('import-collection-no-files')).toBeTruthy();
    });

    it('shows no pick button while a scan holds the screen', () => {
      show({ scanning: true });
      expect(screen.getByTestId('import-collection-scanning')).toBeTruthy();
      expect(screen.queryByTestId('import-collection-files')).toBeNull();
    });

    it('names the entries read of the total while a scan runs', () => {
      show({ scanning: true, scanRead: { seen: 40, total: 300 } });
      expect(screen.getByTestId('import-collection-scan-counts')).toHaveTextContent(
        'importCollection.scanningOf:{"seen":40,"total":300}'
      );
    });

    it('names the entries read when the scan has no total yet', () => {
      show({ scanning: true, scanRead: { seen: 40 } });
      expect(screen.getByTestId('import-collection-scan-counts')).toHaveTextContent(
        'importCollection.scanningSeen:{"seen":40}'
      );
    });

    it('shows stored of the total while a job runs', () => {
      show({
        running: true,
        progress: {
          phase: FfiImportPhase.Running,
          total: 9,
          seen: 4,
          stored: 3,
          alreadyStored: 1,
          linked: 0,
          ambiguous: 0,
          failed: 0,
          notActivity: 0,
          otherFormat: 0,
          skipped: 0,
          failures: [],
        },
      });
      expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
        'importCollection.storedOfTotal:{"stored":3,"total":9}'
      );
    });

    describe('one state at a time', () => {
      const previewed = summaryOf(4, totals);
      const pickIds = [
        'import-collection-files',
        'import-collection-archive',
        'import-collection-folder',
        'import-collection-history',
      ];

      it('pins Import and Discard outside the scrolling body while a preview is open', () => {
        show({
          preview: previewed,
          history: [confirmed],
        });
        for (const id of pickIds) expect(screen.queryByTestId(id)).toBeNull();
        const bar = screen.getByTestId('import-collection-actions');
        expect(within(bar).getByTestId('import-collection-confirm')).toBeTruthy();
        expect(within(bar).getByTestId('import-collection-discard')).toBeTruthy();
        const body = screen.getByTestId('import-collection-body');
        expect(within(body).queryByTestId('import-collection-confirm')).toBeNull();
        expect(within(body).getByTestId('import-collection-preview')).toBeTruthy();
      });

      it('holds Cancel in the pinned bar and no pick button while a job runs', () => {
        show({
          running: true,
          history: [confirmed],
          progress: {
            ...empty,
            phase: FfiImportPhase.Running,
            linked: 0,
            ambiguous: 0,
            notActivity: 0,
          },
        });
        for (const id of pickIds) expect(screen.queryByTestId(id)).toBeNull();
        const bar = screen.getByTestId('import-collection-actions');
        expect(within(bar).getByTestId('import-collection-cancel')).toBeTruthy();
      });

      it('holds Done in the pinned bar for a settled job, and Done returns to the pick state', () => {
        const actions = show({
          progress: {
            ...empty,
            phase: FfiImportPhase.Done,
            linked: 0,
            ambiguous: 0,
            notActivity: 0,
          },
        });
        expect(screen.queryByTestId('import-collection-files')).toBeNull();
        const bar = screen.getByTestId('import-collection-actions');
        fireEvent.press(within(bar).getByTestId('import-collection-done'));
        expect(actions.finish).toHaveBeenCalledTimes(1);
      });

      it('shows the pick buttons and the history, with no bar, when nothing is open', () => {
        show({ history: [confirmed] });
        for (const id of pickIds) expect(screen.getByTestId(id)).toBeTruthy();
        expect(screen.queryByTestId('import-collection-actions')).toBeNull();
      });

      it('names the collection of the run in the header', () => {
        show({ preview: previewed, history: [{ ...confirmed, runId: 4 }] });
        expect(within(screen.getByTestId('import-collection-header'))).toBeTruthy();
        expect(screen.getByTestId('import-collection-header')).toHaveTextContent('orchard');
      });
    });

    describe('the linked browser', () => {
      vaultIt('is offered on a fresh install', () => {
        show({});
        expect(screen.getByTestId('import-collection-link-browser')).toBeTruthy();
      });

      vaultIt('opens Link a device when pressed', () => {
        show({});
        fireEvent.press(screen.getByTestId('import-collection-link-browser'));
        expect(router.push).toHaveBeenCalledWith('/linked-devices');
      });
    });

    describe('import counts', () => {
      const empty = {
        seen: 0,
        stored: 0,
        alreadyStored: 0,
        linked: 0,
        ambiguous: 0,
        notActivity: 0,
        failed: 0,
        otherFormat: 0,
        skipped: 0,
        current: undefined,
        halt: undefined,
        failures: [],
      };

      function showProgress(progress: object, running = false) {
        (useImportCollection as jest.Mock).mockReturnValue({
          progress,
          running,
          history: [],
          refused: false,
          pickFiles: jest.fn(),
          pickArchive: jest.fn(),
          pickFolder: jest.fn(),
          cancel: jest.fn(),
        });
        return render(<ImportCollection isDark={false} />);
      }

      vaultIt(
        'shows one stored-of-seen line and no row for the zero counts after a clean import',
        () => {
          showProgress({ ...empty, phase: FfiImportPhase.Done, seen: 5, stored: 5 });

          expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
            'importCollection.storedOfSeen:{"stored":5,"seen":5}'
          );
          expect(screen.queryByTestId('import-collection-seen')).toBeNull();
          expect(screen.queryByTestId('import-collection-stored')).toBeNull();
          expect(screen.queryByTestId('import-collection-alreadyStored')).toBeNull();
          expect(screen.queryByTestId('import-collection-failed')).toBeNull();
          expect(screen.queryByTestId('import-collection-otherFormat')).toBeNull();
        }
      );

      vaultIt('shows only the non-zero already-stored and another-format rows', () => {
        showProgress({
          ...empty,
          phase: FfiImportPhase.Done,
          seen: 4,
          stored: 2,
          alreadyStored: 2,
          otherFormat: 0,
        });

        expect(screen.getByTestId('import-collection-alreadyStored')).toHaveTextContent(/2$/);
        expect(screen.queryByTestId('import-collection-otherFormat')).toBeNull();
      });

      vaultIt('counts one failure once, in the failures heading', () => {
        showProgress({
          ...empty,
          phase: FfiImportPhase.Done,
          seen: 5,
          stored: 4,
          failed: 1,
          failures: [{ name: 'd.fit', key: 'k', reason: 'truncated record' }],
        });

        expect(screen.queryByTestId('import-collection-failed')).toBeNull();
        expect(screen.queryByText('importCollection.failed')).toBeNull();
        expect(screen.getByTestId('import-collection-failures')).toBeTruthy();
        expect(screen.getByText('importCollection.failedHeading:{"failed":1}')).toBeTruthy();
      });

      vaultIt('keeps the Failed row while the job runs, before any failures list shows', () => {
        showProgress(
          {
            ...empty,
            phase: FfiImportPhase.Running,
            seen: 3,
            stored: 1,
            failed: 2,
            current: 'c.fit',
          },
          true
        );

        expect(screen.getByTestId('import-collection-failed')).toHaveTextContent(/2$/);
        expect(screen.queryByTestId('import-collection-failures')).toBeNull();
      });
    });
  });
});

describe('ImportCollectionHistory', () => {
  beforeAll(() => {
    useVariant('expo-document-picker', 1);
    useVariant('expo-file-system/legacy', 2);
    useVariant('expo-file-system', 1);
    useVariant('@/features/settings/lib/backup/backup', 1);
    useVariant('@/shared/native/collectionImport', 2);
    useVariant('react-i18next', 1);
    useVariant('@/features/settings/hooks/useImportCollection', 0);
  });

  // Mock split: useImportCollection is the real hook over a mocked collectionImport
  /**
   * Scenario: the athlete has imported one collection and dismissed the preview of another without
   * confirming it, then opens the import screen.
   * Expected behaviour: the history lists both runs newest first, the confirmed one with what it
   * stored, the other as not imported with a Discard that drops it from the engine and the list.
   */

  it('lists both runs newest first and drops the one never confirmed', () => {
    history.mockReturnValue([dismissed, confirmed]);
    render(<ImportCollection isDark={false} />);

    expect(screen.getByTestId('import-collection-history-1')).toHaveTextContent(/^orchard/);
    expect(screen.getByTestId('import-collection-history-1')).toHaveTextContent(
      /"stored":3,"seen":4/
    );
    expect(screen.getByTestId('import-collection-history-2')).toHaveTextContent(
      /importCollection.historyNotImported/
    );
    expect(screen.queryByTestId('import-collection-history-drop-1')).toBeNull();

    history.mockReturnValue([confirmed]);
    fireEvent.press(screen.getByTestId('import-collection-history-drop-2'));

    expect(dropCollectionScan).toHaveBeenCalledWith(2);
    expect(screen.queryByTestId('import-collection-history-2')).toBeNull();
    expect(screen.getByTestId('import-collection-history-1')).toBeTruthy();
  });

  it('shows no history list when no run was made', () => {
    history.mockReturnValue([]);
    render(<ImportCollection isDark={false} />);
    expect(screen.queryByTestId('import-collection-history')).toBeNull();
  });
});

describe('preparing a pick', () => {
  beforeAll(() => {
    useVariant('expo-document-picker', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-file-system', 0);
    useVariant('@/features/settings/lib/backup/backup', 0);
    useVariant('@/shared/native/collectionImport', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/settings/hooks/useImportCollection', 0);
  });

  /**
   * Scenario: the athlete picks a collection large enough that copying it onto the phone and
   * scanning it take a while, and may leave the screen or the app while it runs.
   *
   * Expected behaviour: the service is held before the copy begins; the screen draws the copy by
   * its bytes and then the scan by its entries read of the total, each with a Cancel; cancelling
   * the copy deletes the staged directory and returns to the pick state; a screen opened while a
   * scan runs draws it with no pick, and opens its preview when it ends.
   */

  const historyMock = readImportHistory as jest.Mock;
  const scanningAt = (seen: number, total?: number) => ({
    ...empty,
    phase: FfiImportPhase.Scanning,
    seen,
    total,
  });

  /** A promise and the hands that settle it. */
  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }

  async function flush() {
    await act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  }

  async function pickTwoFiles() {
    picker.mockResolvedValue({
      canceled: false,
      assets: [
        { uri: 'content://provider/document/a.fit', name: 'a.fit', size: 60 },
        { uri: 'content://provider/document/b.fit', name: 'b.fit', size: 40 },
      ],
    });
    render(<ImportCollection isDark={false} />);
    fireEvent.press(screen.getByTestId('import-collection-files'));
    await flush();
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
    historyMock.mockReturnValue([]);
    summaryRead.mockImplementation((runId: number) => summaryOf(runId, totals));
    scan.mockResolvedValue(scanned);
  });

  afterEach(() => jest.useRealTimers());

  it('holds the service before the copy and draws the copy by its bytes, with a Cancel', async () => {
    const copying = deferred<void>();
    mockNative.stage.mockImplementation(() => copying.promise);
    mockNative.stageProgress.mockReturnValue({
      bytes: 40,
      totalBytes: 100,
      files: 1,
      totalFiles: 2,
    });

    await pickTwoFiles();

    expect(mockNative.keepRunning).toHaveBeenCalledWith(expect.anything(), true);
    expect(mockNative.keepRunning.mock.invocationCallOrder[0]).toBeLessThan(
      mockNative.stage.mock.invocationCallOrder[0]!
    );
    expect(staged().sources).toEqual([
      { uri: 'content://provider/document/a.fit', name: 'a.fit', size: 60 },
      { uri: 'content://provider/document/b.fit', name: 'b.fit', size: 40 },
    ]);
    expect(screen.getByTestId('import-collection-copy-bar').props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 40,
    });
    expect(screen.getByTestId('import-collection-copy-files')).toHaveTextContent(
      'importCollection.filesOfTotal:{"files":1,"total":2}'
    );
    expect(
      within(screen.getByTestId('import-collection-actions')).getByTestId(
        'import-collection-prepare-cancel'
      )
    ).toBeTruthy();
    expect(screen.queryByTestId('import-collection-files')).toBeNull();
    expect(scan).not.toHaveBeenCalled();
    expect(mockNative.releasePreparing).not.toHaveBeenCalled();

    copying.resolve();
    await flush();
  });

  it("draws the scan by its entries read of the total, then lets the service's hold go", async () => {
    const scanDone = deferred<typeof scanned>();
    scan.mockImplementation(() => scanDone.promise);

    await pickTwoFiles();
    expect(scan).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('import-collection-scan-bar')).toBeTruthy();

    read.mockReturnValue(scanningAt(120, 300));
    await act(async () => {
      jest.advanceTimersByTime(250);
    });

    expect(screen.getByTestId('import-collection-scan-bar').props.accessibilityValue).toEqual({
      min: 0,
      max: 300,
      now: 120,
    });
    expect(screen.getByTestId('import-collection-scan-counts')).toHaveTextContent(
      'importCollection.scanningOf:{"seen":120,"total":300}'
    );
    expect(screen.getByTestId('import-collection-prepare-cancel')).toBeTruthy();
    expect(mockNative.releasePreparing).not.toHaveBeenCalled();

    read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
    scanDone.resolve(scanned);
    await flush();

    expect(screen.getByTestId('import-collection-preview')).toBeTruthy();
    expect(mockNative.releasePreparing).toHaveBeenCalledTimes(1);
  });

  it('counts the entries read alone while the collection has not said its total', async () => {
    scan.mockImplementation(() => deferred<typeof scanned>().promise);
    await pickTwoFiles();

    read.mockReturnValue(scanningAt(42));
    await act(async () => {
      jest.advanceTimersByTime(250);
    });

    expect(screen.getByTestId('import-collection-scan-counts')).toHaveTextContent(
      'importCollection.scanningSeen:{"seen":42}'
    );
  });

  it('deletes the staged copy and returns to the pick state when the copy is cancelled', async () => {
    const copying = deferred<void>();
    mockNative.stage.mockImplementation(() => copying.promise);
    mockNative.stageProgress.mockReturnValue({
      bytes: 40,
      totalBytes: 100,
      files: 1,
      totalFiles: 2,
    });
    mockNative.cancelStage.mockImplementation(() =>
      copying.reject(Object.assign(new Error('cancelled'), { code: 'ERR_IMPORT_STAGE_CANCELLED' }))
    );
    await pickTwoFiles();
    const { dir } = staged();

    fireEvent.press(screen.getByTestId('import-collection-prepare-cancel'));
    mockNative.stageProgress.mockReturnValue(null);
    await flush();

    expect(mockNative.cancelStage).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith(dir, { idempotent: true });
    expect(scan).not.toHaveBeenCalled();
    expect(screen.getByTestId('import-collection-files')).toBeTruthy();
    expect(screen.queryByTestId('import-collection-failure')).toBeNull();
    expect(mockNative.releasePreparing).toHaveBeenCalledTimes(1);
  });

  it('stops a scan on Cancel, drops its run and deletes the staged copy', async () => {
    const scanDone = deferred<typeof scanned>();
    scan.mockImplementation(() => scanDone.promise);
    await pickTwoFiles();
    const { dir } = staged();

    fireEvent.press(screen.getByTestId('import-collection-prepare-cancel'));
    expect(cancelCollectionImport).toHaveBeenCalledTimes(1);
    scanDone.resolve(scanned);
    await flush();

    expect(dropCollectionScan).toHaveBeenCalledWith(scanned.runId);
    expect(del).toHaveBeenCalledWith(dir, { idempotent: true });
    expect(screen.queryByTestId('import-collection-preview')).toBeNull();
    expect(screen.getByTestId('import-collection-files')).toBeTruthy();
  });

  it('joins a copy in hand when the screen is opened again, and opens its preview there', async () => {
    const copying = deferred<void>();
    mockNative.stage.mockImplementation(() => copying.promise);
    mockNative.stageProgress.mockReturnValue({
      bytes: 40,
      totalBytes: 100,
      files: 1,
      totalFiles: 2,
    });
    await pickTwoFiles();
    screen.unmount();

    render(<ImportCollection isDark={false} />);
    expect(screen.getByTestId('import-collection-copy-bar').props.accessibilityValue.now).toBe(40);
    expect(screen.queryByTestId('import-collection-files')).toBeNull();

    mockNative.stageProgress.mockReturnValue(null);
    copying.resolve();
    await flush();

    expect(screen.getByTestId('import-collection-preview')).toBeTruthy();
    const { dir } = staged();
    fireEvent.press(screen.getByTestId('import-collection-discard'));
    await flush();
    expect(del).toHaveBeenCalledWith(dir, { idempotent: true });
  });

  it('draws a scan the engine reports on opening, with no pick, and opens its preview at the end', async () => {
    read.mockReturnValue(scanningAt(120, 300));
    historyMock.mockReturnValue([{ ...dismissed, runId: 7, state: FfiImportRunState.Scanning }]);

    render(<ImportCollection isDark={false} />);

    expect(screen.getByTestId('import-collection-scan-bar').props.accessibilityValue).toEqual({
      min: 0,
      max: 300,
      now: 120,
    });
    expect(screen.queryByTestId('import-collection-files')).toBeNull();
    expect(picker).not.toHaveBeenCalled();

    read.mockReturnValue({ ...empty, phase: FfiImportPhase.Idle });
    historyMock.mockReturnValue([{ ...dismissed, runId: 7, state: FfiImportRunState.Previewed }]);
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await flush();

    expect(screen.getByTestId('import-collection-preview')).toBeTruthy();
    expect(summaryRead).toHaveBeenCalledWith(7);
  });
});
