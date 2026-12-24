import {
  act,
  renderHook,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { router } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { Directory } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import * as Clipboard from 'expo-clipboard';
import { Dimensions, FlatList, Platform, ScrollView, StyleSheet } from 'react-native';
import { settings, sync } from 'veloqrs';
import {
  FfiImportAddition,
  FfiImportOrigin,
  FfiImportPhase,
  FfiImportClass,
  FfiImportFilterKind,
  FfiImportReason,
  FfiImportHalt_Tags,
  FfiImportRunState,
  FfiWriterHolder,
  type FfiImportResult,
  type FfiImportEntriesPage,
  type FfiImportListedEntry,
  type FfiImportHistoryRun,
} from 'veloqrs';
import { useImportCollection } from '@/features/settings/hooks/useImportCollection';
import { importPickedArchive } from '@/features/settings/lib/backup/backup';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  readImportEntriesPage,
  readImportSummary,
  readImportProgress,
  readImportResult,
  scanCollectionImport,
  dropCollectionScan,
  readImportHistory,
} from '@/shared/native/collectionImport';
import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { ImportEntries } from '@/features/settings/components/ImportEntries';
import { accessibleAncestors } from '@/__tests__/__shared__/accessibleAncestors';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { releaseScan, scanInHand } from '@/features/settings/lib/scanInHand';
import { stagedPick, installImportModule } from '@/__tests__/__shared__/importModule';
import { changeLanguage, initialiseI18n } from '@/i18n';
import en from '@/i18n/locales/en-GB.json';
import { typography } from '@/theme';
import fr from '@/i18n/locales/fr.json';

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
      readImportEntriesPage: jest.fn(),
      readImportSummary: jest.fn(),
      readImportResult: jest.fn(),
      confirmCollectionImport: jest.fn(() => ({ started: true })),
      cancelCollectionImport: jest.fn(),
      importReadsName: jest.fn((name: string) => /\.(fit|gpx|tcx|zip|gz)$/i.test(name)),
      readImportProgress: jest.fn(),
      readImportHistory: jest.fn(() => []),
      dropCollectionScan: jest.fn(),
    }),
    () => jest.requireActual('@/shared/native/collectionImport'),
    () => ({
      scanCollectionImport: jest.fn(),
      readImportSummary: jest.fn(),
      readImportResult: jest.fn(),
      confirmCollectionImport: jest.fn(() => ({ started: true })),
      cancelCollectionImport: jest.fn(),
      importReadsName: jest.fn(() => true),
      readImportProgress: jest.fn(() => ({ phase: 0, failures: [] })),
      readImportHistory: jest.fn(),
      dropCollectionScan: jest.fn(),
    }),
  ])
);

jest.mock('expo-clipboard', () => ({
  ...jest.requireActual('expo-clipboard'),
  setStringAsync: jest.fn(async () => true),
}));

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

const pages = readImportEntriesPage as jest.Mock;

const summaryRead = readImportSummary as jest.Mock;

const scanned = {
  runId: 3,
  totals: {
    new: 2,
    enhances: 0,
    held: 0,
    notActivity: 0,
    unsupported: 0,
    unreadable: 0,
    copies: 0,
  },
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
  failures: [
    { name: 'd.fit', key: 'k', reason: FfiImportReason.DidNotDecode, detail: 'truncated record' },
  ],
};

const exportZip = {
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/e1/export.zip', name: 'export.zip' }],
};

const totals = {
  new: 2,
  enhances: 0,
  held: 1,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
  copies: 0,
};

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
    wellnessDays: 0,
    ...extra,
  };
}

function show(state: object, props: { pickOnOpen?: boolean } = {}) {
  const actions = {
    pickFiles: jest.fn(),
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
    folderUnreadable: null,
    failure: null,
    ...actions,
    ...state,
  });
  render(<ImportCollection isDark={false} {...props} />);
  return actions;
}

const none = {
  new: 0,
  enhances: 0,
  held: 0,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
  copies: 0,
};

const noOutcomes = {
  stored: 0,
  ambiguous: 0,
  linked: 0,
  held: 0,
  notActivity: 0,
  unsupported: 0,
  unreadable: 0,
  copies: 0,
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
      confirmImport.mockReturnValue({ started: true });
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
        expect.objectContaining({ multiple: true, type: ['*/*'], copyToCacheDirectory: false })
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
        await result.current.pickFiles();
      });
      const { dir } = staged();
      expect(importArchive).toHaveBeenCalledWith(`${dir}/archive.zip`);
      expect(result.current.progress?.current).toBe('c.fit');
      expect(del).not.toHaveBeenCalled();

      read.mockReturnValue(done);
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });

      expect(result.current.progress).toMatchObject({ stored: 3, alreadyStored: 1, failed: 1 });
      expect(result.current.progress?.failures).toEqual([
        {
          name: 'd.fit',
          key: 'k',
          reason: FfiImportReason.DidNotDecode,
          detail: 'truncated record',
        },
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
        await result.current.pickFiles();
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
      confirmImport.mockReturnValue({ started: false, heldBy: FfiWriterHolder.Import });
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
      expect(result.current.refusedBy).toBe(FfiWriterHolder.Import);
      expect(result.current.preview?.runId).toBe(3);
    });

    it('names a record restore when it holds the library at confirm', async () => {
      confirmImport.mockReturnValue({ started: false, heldBy: FfiWriterHolder.RecordRestore });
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
      expect(result.current.refused).toBe(true);
      expect(result.current.refusedBy).toBe(FfiWriterHolder.RecordRestore);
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
        await result.current.pickFiles();
      });

      const { dir } = staged();
      expect(importArchive).toHaveBeenCalledWith(`${dir}/archive.zip`);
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
        await result.current.pickFiles();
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
        await result.current.pickFiles();
      });
      expect(confirmImport).not.toHaveBeenCalled();
      expect(result.current.running).toBe(true);
      expect(result.current.progress?.phase).toBe(FfiImportPhase.Running);
    });

    describe('an archive whose name holds a URI escape', () => {
      beforeAll(() => useVariant('@/shared/native/collectionImport', 1));
      afterAll(() => useVariant('@/shared/native/collectionImport', 0));

      /**
       * Scenario: the athlete picks `50% export.zip`, a name a file URI reads as the start of an
       * escape.
       *
       * Expected behaviour: the engine reads the archive at the path the copy was written to and is
       * given the picked name to label the run, and the archive import is given the same path.
       */
      it('hands the engine the exact path the archive was staged at, and the name it was picked under', async () => {
        picker.mockResolvedValue({
          canceled: false,
          assets: [
            {
              uri: 'file:///cache/DocumentPicker/e1/50%25%20export.zip',
              name: '50% export.zip',
              size: 60,
            },
          ],
        });
        const { result } = await renderHook(() => useImportCollection());
        await act(async () => {
          await result.current.pickFiles();
        });

        const { dir } = staged();
        expect(sync.scanImport).toHaveBeenCalledWith(
          `${dir.replace('file://', '')}/archive.zip`,
          expect.anything(),
          '50% export.zip'
        );
        expect(importArchive).toHaveBeenCalledWith(`${dir}/archive.zip`);
      });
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
        refusedBy: FfiWriterHolder.Import,
      });
      picker.mockResolvedValue(exportZip);
      const { result } = await renderHook(() => useImportCollection());
      await act(async () => {
        await result.current.pickFiles();
      });
      expect(result.current.refused).toBe(true);
      expect(result.current.refusedBy).toBe(FfiWriterHolder.Import);
      expect(del).toHaveBeenCalled();
    });

    it('names a record restore when it holds the library as a zip of recordings starts', async () => {
      importArchive.mockResolvedValue({
        form: 1,
        record: undefined,
        ridesStored: 0,
        ridesSkipped: 0,
        ridesRefused: 0,
        jobStarted: false,
        refusedBy: FfiWriterHolder.RecordRestore,
      });
      picker.mockResolvedValue(exportZip);
      const { result } = await renderHook(() => useImportCollection());
      await act(async () => {
        await result.current.pickFiles();
      });
      expect(result.current.refusedBy).toBe(FfiWriterHolder.RecordRestore);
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

      it('starts no copy when Cancel is pressed while the folder is still being read', async () => {
        let listed: (children: string[]) => void = () => {};
        saf.readDirectoryAsync.mockImplementationOnce(
          () => new Promise<string[]>((resolve) => (listed = resolve))
        );
        const { result } = await renderHook(() => useImportCollection());
        let picked: Promise<void> = Promise.resolve();
        await act(async () => {
          picked = result.current.pickFolder();
        });
        expect(result.current.scanning).toBe(true);

        await act(async () => {
          result.current.cancelPrepare();
          listed(listing[tree]!);
          await picked;
        });

        expect(copy).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
        expect(result.current.scanning).toBe(false);
        expect(result.current.preview).toBeUndefined();
      });

      it('names the folder and copies nothing when the folder cannot be read', async () => {
        saf.readDirectoryAsync.mockRejectedValueOnce(new Error('Cannot read directory'));
        const { result } = await renderHook(() => useImportCollection());
        await act(async () => {
          await result.current.pickFolder();
        });
        expect(copy).not.toHaveBeenCalled();
        expect(scan).not.toHaveBeenCalled();
        expect(result.current.scanning).toBe(false);
        expect(result.current.folderUnreadable).toBe('root');

        await act(async () => {
          await result.current.pickFolder();
        });
        expect(result.current.folderUnreadable).toBeNull();
        expect(scan).toHaveBeenCalledTimes(1);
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
        {
          new: 1204,
          enhances: 37,
          held: 212,
          notActivity: 0,
          unsupported: 1,
          unreadable: 2,
          copies: 0,
        },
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
            {
              kind: FfiImportClass.Unreadable,
              reason: FfiImportReason.DidNotDecode,
              count: 2,
              names: [],
            },
            { kind: FfiImportClass.Unsupported, count: 1, names: [] },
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

      it('enables Import for an export holding wellness days and no new ride', () => {
        show({
          preview: summaryOf(4, { ...none, held: 5 }, { wellnessDays: 730 }),
        });
        expect(screen.getByTestId('import-collection-confirm')).not.toBeDisabled();
        expect(screen.getByTestId('import-collection-wellness')).toHaveTextContent(/730/);
      });
    });

    describe('opened to pick', () => {
      it('opens the file picker once on arrival, without a tap', () => {
        const actions = show({});
        expect(actions.pickFiles).not.toHaveBeenCalled();
        screen.unmount();
        const opened = show({}, { pickOnOpen: true });
        expect(opened.pickFiles).toHaveBeenCalledTimes(1);
      });
    });

    describe('the whole history guide', () => {
      it('offers a row per kind of account export, each saying the export is a zip to pick here', () => {
        show({});
        expect(screen.getByTestId('import-collection-guide')).toBeTruthy();
        fireEvent.press(screen.getByTestId('import-collection-guide-activities'));
        expect(screen.getByText('importCollection.guideZip')).toBeTruthy();
      });
    });

    it('says so when the folder picked holds no file the engine reads', () => {
      show({ noFiles: true });
      expect(screen.getByTestId('import-collection-no-files')).toBeTruthy();
    });

    it('names the folder that cannot be read', () => {
      show({ folderUnreadable: 'Watch' });
      expect(screen.getByTestId('import-collection-folder-unreadable')).toHaveTextContent(
        'importCollection.folderGone:{"name":"Watch"}'
      );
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
        'import-collection-folder',
        'import-collection-history',
      ];

      it('words a refusal by the writer that holds the library', () => {
        show({ preview: previewed, refused: true, refusedBy: FfiWriterHolder.Import });
        expect(screen.getByTestId('import-collection-refused').props.children).toBe(
          'importCollection.refused'
        );
        screen.unmount();

        show({ preview: previewed, refused: true, refusedBy: FfiWriterHolder.RecordRestore });
        expect(screen.getByTestId('import-collection-refused').props.children).toBe(
          'importCollection.refusedByRestore'
        );
      });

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

    describe('the result', () => {
      const finished = {
        ...empty,
        phase: FfiImportPhase.Done,
        seen: 1125,
        stored: 700,
        linked: 20,
        ambiguous: 2,
        alreadyStored: 25,
        notActivity: 0,
        failed: 403,
        otherFormat: 0,
        skipped: 0,
        failures: [],
      };
      const result = (extra: Partial<FfiImportResult> = {}): FfiImportResult => ({
        runId: 4,
        state: FfiImportRunState.Done,
        stored: 700,
        firstStart: Date.UTC(2021, 0, 5) / 1000,
        lastStart: Date.UTC(2024, 10, 20) / 1000,
        distance: 51_200_000,
        elapsed: 7_200_000,
        sports: [{ sport: 'Ride', count: 700 }],
        linked: 20,
        held: 5,
        possibleDuplicates: 2,
        failed: 403,
        failures: [
          {
            reason: FfiImportReason.DidNotDecode,
            count: 400,
            names: ['a.fit', 'b.fit', 'c.fit'],
          },
          { reason: FfiImportReason.Unreadable, count: 3, names: ['d.fit'] },
        ],
        notActivity: 0,
        copies: 0,
        skipped: 0,
        wellnessDays: 0,
        wellnessFound: 0,
        wellnessUnread: false,
        ...extra,
      });
      const finishedRun = [{ ...confirmed, runId: 4 }];

      function showResult(read: FfiImportResult | undefined, progress: object = finished) {
        (sync.importResult as jest.Mock).mockReturnValue(read);
        return show({ progress, history: finishedRun });
      }

      it('reads the result of the run just finished and heads it with the rides added and their span', () => {
        showResult(result());
        expect(sync.importResult).toHaveBeenCalledWith(4);
        const headline = screen.getByTestId('import-collection-result-headline');
        expect(headline).toHaveTextContent(/^700/);
        expect(screen.getByTestId('import-collection-result-range')).toHaveTextContent(
          /"first":.*2021.*"last":.*2024/
        );
        expect(screen.getByTestId('import-collection-result-sports')).toHaveTextContent(
          /activityTypes\.Ride.* 700/
        );
      });

      it('names each sport chip through its translated name, not the raw code', () => {
        showResult(result({ sports: [{ sport: 'VirtualRide', count: 12 }] }));
        expect(screen.getByTestId('import-collection-result-sports')).toHaveTextContent(
          /activityTypes\.VirtualRide.*12/
        );
      });

      it('reports the wellness days of an export that added no ride, not that nothing was added', () => {
        showResult(result({ stored: 0, wellnessDays: 365 }));
        expect(screen.getByTestId('import-collection-result-wellness')).toHaveTextContent(/365/);
        expect(screen.queryByTestId('import-collection-summary')).toBeNull();
      });

      it('says how many wellness days were found and not stored, and offers the import again', () => {
        const actions = showResult(result({ wellnessDays: 4, wellnessFound: 10 }));
        expect(screen.getByTestId('import-collection-result-wellness')).toHaveTextContent(/4/);
        expect(screen.getByTestId('import-collection-result-wellness-missed')).toHaveTextContent(
          /resultWellnessNotStored.*"count":6/
        );
        const bar = screen.getByTestId('import-collection-actions');
        fireEvent.press(within(bar).getByTestId('import-collection-wellness-again'));
        expect(actions.finish).toHaveBeenCalledTimes(1);
      });

      it('reports an export whose every wellness day was refused, not an import without wellness', () => {
        showResult(result({ stored: 0, wellnessDays: 0, wellnessFound: 365 }));
        expect(screen.queryByTestId('import-collection-result-wellness')).toBeNull();
        expect(screen.getByTestId('import-collection-result-wellness-missed')).toHaveTextContent(
          /"count":365/
        );
        expect(screen.getByTestId('import-collection-wellness-again')).toBeTruthy();
      });

      vaultIt('says a wellness read that stopped early may have missed days', () => {
        showResult(result({ wellnessDays: 30, wellnessFound: 30, wellnessUnread: true }));
        expect(screen.getByTestId('import-collection-result-wellness-missed')).toHaveTextContent(
          /resultWellnessUnread/
        );
        expect(screen.getByTestId('import-collection-wellness-again')).toBeTruthy();
      });

      vaultIt('adds no wellness warning when every day found was stored', () => {
        showResult(result({ wellnessDays: 30, wellnessFound: 30 }));
        expect(screen.queryByTestId('import-collection-result-wellness-missed')).toBeNull();
        expect(screen.queryByTestId('import-collection-wellness-again')).toBeNull();
      });

      it('lists the failures as one row per reason, not one line per file', () => {
        showResult(result());
        const rows = screen.getAllByTestId(/^import-collection-failure-\d+$/);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveTextContent(/importReasons\.didNotDecode/);
        expect(rows[0]).toHaveTextContent(/400/);
        expect(rows[1]).toHaveTextContent(/3$/);
        expect(screen.queryByText(/a\.fit/)).toBeNull();
        expect(screen.queryByTestId('import-collection-failures')).toBeNull();
      });

      it('names the possible duplicates, and opens them in the entry list', () => {
        showResult(result());
        const row = screen.getByTestId('import-collection-result-possibleDuplicates');
        expect(row).toHaveTextContent(/2$/);
        fireEvent.press(row);
        expect(router.push).toHaveBeenCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'possibleDuplicates' },
        });
      });

      it('opens the filled-in and the already-held rides in the entry list', () => {
        showResult(result());
        fireEvent.press(screen.getByTestId('import-collection-result-linked'));
        expect(router.push).toHaveBeenLastCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'enhances' },
        });
        fireEvent.press(screen.getByTestId('import-collection-result-held'));
        expect(router.push).toHaveBeenLastCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'held' },
        });
      });

      it('shows files with no activity and copies apart from the failures', () => {
        showResult(result({ notActivity: 4_739, copies: 12 }));
        const notActivity = screen.getByTestId('import-collection-result-notActivity');
        expect(notActivity).toHaveTextContent(/4739$/);
        expect(screen.getByTestId('import-collection-result-copies')).toHaveTextContent(/12$/);
        expect(screen.getByTestId('import-collection-failures-by-reason')).toHaveTextContent(
          /"failed":403/
        );
        fireEvent.press(notActivity);
        expect(router.push).toHaveBeenCalledWith({
          pathname: '/import-entries',
          params: { runId: '4', filter: 'refused', kind: String(FfiImportClass.NotActivity) },
        });
      });

      it('opens the feed narrowed to the run from the rides added', () => {
        showResult(result());
        fireEvent.press(screen.getByTestId('import-collection-result-feed'));
        expect(router.navigate).toHaveBeenCalledWith({
          pathname: '/',
          params: { importRun: '4' },
        });
      });

      it('opens the entry list on the reason of the failure row pressed', () => {
        showResult(result());
        fireEvent.press(screen.getByTestId('import-collection-failure-1'));
        expect(router.push).toHaveBeenCalledWith({
          pathname: '/import-entries',
          params: {
            runId: '4',
            filter: 'refused',
            reason: 'unreadable',
            kind: String(FfiImportClass.Unreadable),
          },
        });
      });

      it('has no feed row and no counts row when the run stored nothing', () => {
        showResult(
          result({
            stored: 0,
            linked: 0,
            held: 0,
            possibleDuplicates: 0,
            failed: 0,
            failures: [],
            sports: [],
          })
        );
        expect(screen.queryByTestId('import-collection-result-feed')).toBeNull();
        expect(screen.queryByTestId('import-collection-result-linked')).toBeNull();
        expect(screen.queryByTestId('import-collection-result-possibleDuplicates')).toBeNull();
        expect(screen.queryByTestId(/^import-collection-failure-/)).toBeNull();
      });

      it('says a cancelled run stopped above the headline', () => {
        showResult(result({ state: FfiImportRunState.Stopped }), {
          ...finished,
          phase: FfiImportPhase.Cancelled,
        });
        expect(screen.getByTestId('import-collection-stopped')).toHaveTextContent(
          'importCollection.cancelledTitle'
        );
        expect(screen.getByTestId('import-collection-result-headline')).toHaveTextContent(/^700/);
      });

      it.each([
        [FfiImportHalt_Tags.Unreadable, 'importCollection.haltUnreadable'],
        [FfiImportHalt_Tags.Changed, 'importCollection.haltChanged'],
        [FfiImportHalt_Tags.EndedTwice, 'importCollection.haltEndedTwice'],
        [FfiImportHalt_Tags.EndedUnexpectedly, 'importCollection.haltEndedUnexpectedly'],
        [FfiImportHalt_Tags.NoScan, 'importCollection.haltNoScan'],
      ])(
        'words a stopped run from its halt kind %s and never from the engine detail',
        (tag, key) => {
          showResult(result({ state: FfiImportRunState.Failed }), {
            ...finished,
            phase: FfiImportPhase.Stopped,
            halt: { tag, inner: { detail: 'the files changed since the import began' } },
          } as never);
          const line = screen.getByTestId('import-collection-halt');
          expect(line).toHaveTextContent(new RegExp(`^${key}$`));
          expect(line).not.toHaveTextContent('the files changed since the import began');
        }
      );

      it('copies the failure reasons and their counts', async () => {
        showResult(result());
        fireEvent.press(screen.getByTestId('import-collection-failures-copy'));
        await waitFor(() =>
          expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
            'importReasons.didNotDecode: 400\nimportReasons.unreadable: 3'
          )
        );
      });

      it('keeps the stored-of-seen line when the engine holds no result for the run', () => {
        showResult(undefined, { ...finished, failed: 0 });
        expect(screen.getByTestId('import-collection-summary')).toHaveTextContent(
          'importCollection.storedOfSeen:{"stored":700,"seen":1125}'
        );
        expect(screen.queryByTestId('import-collection-result-feed')).toBeNull();
      });

      it('draws a running job as a bar over its entries seen, with the entry in hand', () => {
        show({
          running: true,
          progress: { ...finished, phase: FfiImportPhase.Running, total: 1125, current: 'c.fit' },
        });
        expect(screen.getByTestId('import-collection-run-bar')).toBeTruthy();
        expect(screen.getByTestId('import-collection-current')).toHaveTextContent(/c\.fit/);
        expect(screen.queryByTestId('import-collection-failed')).toBeNull();
        expect(screen.getByTestId('import-collection-cancel')).toBeTruthy();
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

  /**
   * Scenario: a scan the athlete never imported sits in the history beside a confirmed run, and a
   * screen reader is on.
   * Expected behaviour: Discard is reached as a control of its own. A press target above it would
   * be the one element the reader announces, and Discard would be hidden inside it.
   */
  it('keeps Discard outside any accessible press target, so a screen reader reaches it', () => {
    history.mockReturnValue([dismissed, confirmed]);
    render(<ImportCollection isDark={false} />);

    const discard = screen.getByTestId('import-collection-history-drop-2');
    expect(accessibleAncestors(discard).map((node) => node.props.testID)).toEqual([]);
  });

  it('opens the result of a confirmed run pressed in the history, and not that of a scan never imported', () => {
    history.mockReturnValue([dismissed, confirmed]);
    (readImportResult as jest.Mock).mockReturnValue({
      runId: 1,
      state: FfiImportRunState.Done,
      stored: 3,
      distance: 0,
      elapsed: 0,
      sports: [],
      linked: 0,
      held: 1,
      possibleDuplicates: 0,
      failed: 0,
      failures: [],
      skipped: 0,
    });
    render(<ImportCollection isDark={false} />);

    fireEvent.press(screen.getByTestId('import-collection-history-2'));
    expect(readImportResult).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('import-collection-history-1'));
    expect(readImportResult).toHaveBeenCalledWith(1);
    expect(screen.getByTestId('import-collection-result-headline')).toHaveTextContent(/^3/);
    expect(screen.queryByTestId('import-collection-history')).toBeNull();

    fireEvent.press(screen.getByTestId('import-collection-done'));
    expect(screen.getByTestId('import-collection-history')).toBeTruthy();
  });

  /**
   * Scenario: the athlete imported 'older' in March and 'newest' today, and opens the older run
   * from the history.
   * Expected behaviour: the result is headed with the name of the run it shows, 'older', and not
   * the newest run's name.
   */
  it('heads the result of an older run pressed in the history with its own name', () => {
    const newest = { ...confirmed, runId: 1, label: 'newest', startedAt: 1_700_200_000 };
    const older = { ...confirmed, runId: 2, label: 'older', startedAt: 1_700_000_000 };
    history.mockReturnValue([newest, older]);
    (readImportResult as jest.Mock).mockReturnValue({
      runId: 2,
      state: FfiImportRunState.Done,
      stored: 3,
      distance: 0,
      elapsed: 0,
      sports: [],
      linked: 0,
      held: 1,
      possibleDuplicates: 0,
      failed: 0,
      failures: [],
      skipped: 0,
    });
    render(<ImportCollection isDark={false} />);

    fireEvent.press(screen.getByTestId('import-collection-history-2'));
    expect(readImportResult).toHaveBeenCalledWith(2);
    expect(screen.getByTestId('import-collection-header')).toHaveTextContent(/^older$/);
  });

  /**
   * Scenario: the athlete presses a confirmed run the engine holds with no name, above a named one.
   * Expected behaviour: the result is headed as the history row names that run, with the same
   * fallback text, and not left empty.
   */
  it('heads the result of an unnamed run pressed in the history as the history row names it', () => {
    const unnamed: FfiImportHistoryRun = { ...confirmed, runId: 1, startedAt: 1_700_200_000 };
    delete unnamed.label;
    const older = { ...confirmed, runId: 2, label: 'older', startedAt: 1_700_000_000 };
    history.mockReturnValue([unnamed, older]);
    (readImportResult as jest.Mock).mockReturnValue({
      runId: 1,
      state: FfiImportRunState.Done,
      stored: 3,
      distance: 0,
      elapsed: 0,
      sports: [],
      linked: 0,
      held: 1,
      possibleDuplicates: 0,
      failed: 0,
      failures: [],
      skipped: 0,
    });
    render(<ImportCollection isDark={false} />);

    fireEvent.press(screen.getByTestId('import-collection-history-1'));
    expect(screen.getByTestId('import-collection-header')).toHaveTextContent(
      /^importCollection\.historyUnnamed$/
    );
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

const readPage = readImportEntriesPage as jest.Mock;

const PER_MONTH = 100;
const MONTHS = 30;
const TOTAL = PER_MONTH * MONTHS;

/** Thirty months of rides from December 2024 back, a hundred in each. */
function ride(index: number): FfiImportListedEntry {
  const back = Math.floor(index / PER_MONTH);
  const start = Date.UTC(2024, 11 - back, 15, 7, 30) / 1000 - (index % PER_MONTH) * 60;
  return {
    index,
    kind: FfiImportClass.New,
    name: `activities/${10234000 + index}.fit.gz`,
    path: `activities/${10234000 + index}.fit.gz`,
    startLocal: start,
    sport: 'Ride',
    elapsed: 3600,
    distance: 25_000,
    adds: [],
    rivals: [],
  };
}

function newMonths() {
  return Array.from({ length: MONTHS }, (_, back) => {
    const when = new Date(Date.UTC(2024, 11 - back, 1));
    return { year: when.getUTCFullYear(), month: when.getUTCMonth() + 1, count: PER_MONTH };
  });
}

function pageOfNewRides(offset: number, limit: number): FfiImportEntriesPage {
  const end = Math.min(offset + limit, TOTAL);
  return {
    runId: 7,
    count: TOTAL,
    months: offset === 0 ? newMonths() : [],
    undated: 0,
    entries: Array.from({ length: Math.max(end - offset, 0) }, (_, i) => ride(offset + i)),
  };
}

describe('ImportEntries', () => {
  beforeAll(() => {
    useVariant('@/shared/native/collectionImport', 0);
  });

  beforeEach(() => {
    readPage.mockReset();
  });

  it('reads one page, mounts a window of rows and groups them under months newest first', () => {
    readPage.mockImplementation((_run, _filter, offset, limit) => pageOfNewRides(offset, limit));
    render(<ImportEntries isDark={false} runId={7} filter="new" />);

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(readPage).toHaveBeenCalledWith(7, { kind: FfiImportFilterKind.New }, 0, 200);

    const rows = screen.getAllByTestId(/^import-entries-row-\d+$/);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThan(60);

    const headers = screen.getAllByTestId(/^import-entries-month-/);
    expect(headers[0]).toHaveTextContent(/Dec 2024/);
    expect(headers[0]).toHaveTextContent(/100/);
    if (headers.length > 1) expect(headers[1]).toHaveTextContent(/Nov 2024/);
  });

  it('shows a ride as its date, sport and distance with the file name beneath', () => {
    readPage.mockImplementation((_run, _filter, offset, limit) => pageOfNewRides(offset, limit));
    render(<ImportEntries isDark={false} runId={7} filter="new" />);

    const title = screen.getByTestId('import-entries-row-title-0');
    expect(title).toHaveTextContent(/Ride/);
    expect(title).toHaveTextContent(/15/);
    expect(title).not.toHaveTextContent(/fit\.gz/);
    expect(screen.getByTestId('import-entries-row-length-0')).toHaveTextContent(/15\.5 mi/);
    expect(screen.getByTestId('import-entries-row-name-0')).toHaveTextContent(
      /activities\/10234000\.fit\.gz/
    );
  });

  it("draws a ride's sport through its translated name, not the raw code", () => {
    readPage.mockReturnValue({
      runId: 7,
      count: 1,
      months: [],
      undated: 1,
      entries: [{ ...ride(0), sport: 'VirtualRide' }],
    });
    render(<ImportEntries isDark={false} runId={7} filter="new" />);
    const title = screen.getByTestId('import-entries-row-title-0');
    expect(title).toHaveTextContent(/activityTypes\.VirtualRide/);
  });

  it('requests later pages as the list scrolls, never the same page twice', async () => {
    readPage.mockImplementation((_run, _filter, offset, limit) => pageOfNewRides(offset, limit));
    render(<ImportEntries isDark={false} runId={7} filter="new" />);

    const view = screen.UNSAFE_getByType(ScrollView);
    act(() => {
      view.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } });
      view.props.onContentSizeChange(400, 193_920);
    });
    const scrollTo = (y: number) =>
      act(() => {
        view.props.onScroll({
          timeStamp: 1000 + y,
          nativeEvent: {
            contentOffset: { x: 0, y },
            contentSize: { width: 400, height: 193_920 },
            layoutMeasurement: { width: 400, height: 800 },
          },
        });
      });
    scrollTo(100_000);
    scrollTo(100_000);
    scrollTo(193_000);

    await waitFor(() => expect(screen.queryByTestId('import-entries-row-2999')).toBeTruthy());
    const offsets: number[] = readPage.mock.calls.map((call) => call[2]);
    expect(offsets[0]).toBe(0);
    expect(new Set(offsets).size).toBe(offsets.length);
    expect(Math.max(...offsets)).toBe(2800);
    expect(offsets.every((offset) => offset % 200 === 0)).toBe(true);
  });

  it('lists a refusal reason with each file name and the reason, in place of a ride', () => {
    readPage.mockReturnValue({
      runId: 7,
      count: 2,
      months: [],
      undated: 2,
      entries: [
        {
          index: 0,
          kind: FfiImportClass.NotActivity,
          name: 'notes/readme.txt',
          path: 'notes/readme.txt',
          adds: [],
          reason: FfiImportReason.NotActivity,
          rivals: [],
        },
        {
          index: 1,
          kind: FfiImportClass.NotActivity,
          name: 'notes/todo.txt',
          path: 'notes/todo.txt',
          adds: [],
          reason: FfiImportReason.NotActivity,
          rivals: [],
        },
      ],
    } satisfies FfiImportEntriesPage);
    render(
      <ImportEntries
        isDark={false}
        runId={7}
        filter="refused"
        refusalKind={FfiImportClass.NotActivity}
        reason={FfiImportReason.NotActivity}
      />
    );

    expect(readPage).toHaveBeenCalledWith(
      7,
      { kind: FfiImportFilterKind.NotActivity, reason: FfiImportReason.NotActivity },
      0,
      200
    );
    expect(screen.getByTestId('import-entries-row-title-0')).toHaveTextContent(/readme\.txt/);
    expect(screen.getByTestId('import-entries-row-name-0')).toHaveTextContent(
      'importReasons.notActivity'
    );
    expect(screen.getByTestId('import-entries-row-title-1')).toHaveTextContent(/todo\.txt/);
    expect(screen.getByTestId('import-entries-undated')).toBeTruthy();
  });

  describe('at a system text size', () => {
    function renderNewRidesAt(scale: number) {
      const get = Dimensions.get.bind(Dimensions);
      const spy = jest
        .spyOn(Dimensions, 'get')
        .mockImplementation((dim) => ({ ...get(dim), fontScale: scale }));
      readPage.mockImplementation((_run, _filter, offset, limit) => pageOfNewRides(offset, limit));
      render(<ImportEntries isDark={false} runId={7} filter="new" />);
      spy.mockRestore();
      return {
        layout: screen.UNSAFE_getByType(FlatList).props.getItemLayout(undefined, 3),
        row: StyleSheet.flatten(screen.getByTestId('import-entries-row-2').props.style).height,
        header: StyleSheet.flatten(screen.getByTestId('import-entries-month-2024-12').props.style)
          .height,
      };
    }

    it.each([1.3, 1.5, 2])(
      'gives a row and its header the height both lines need at scale %s',
      (scale) => {
        const { layout, row, header } = renderNewRidesAt(scale);
        const twoLines = (typography.bodyBold.lineHeight + typography.bodySmall.lineHeight) * scale;

        expect(layout.length).toBeGreaterThanOrEqual(twoLines);
        expect(row).toBe(layout.length);
        expect(header).toBe(layout.length);
        expect(layout.offset).toBe(3 * layout.length);
      }
    );

    it('keeps the default row height at the default text size', () => {
      const { layout, row, header } = renderNewRidesAt(1);

      expect(layout.length).toBe(64);
      expect(row).toBe(64);
      expect(header).toBe(64);
    });
  });

  describe('pairs', () => {
    const HELD_RIDE = {
      id: 'i501',
      name: 'Morning loop',
      start: Date.UTC(2024, 5, 3, 6, 0) / 1000,
      sport: 'Ride',
    };
    const STORED_RIDE = {
      id: 'i600',
      name: 'Lunch ride (file)',
      start: Date.UTC(2024, 5, 3, 12, 0) / 1000,
      sport: 'Ride',
      distance: 25_000,
      elapsed: 3600,
    };

    function pairPage(entries: FfiImportListedEntry[]): FfiImportEntriesPage {
      return { runId: 7, count: entries.length, months: [], undated: entries.length, entries };
    }

    function pairEntry(over: Partial<FfiImportListedEntry>): FfiImportListedEntry {
      return { ...ride(0), kind: FfiImportClass.Enhances, ...over };
    }

    it('sets the file ride beside the held ride it fills in, with what it adds as chips', () => {
      readPage.mockReturnValue(
        pairPage([
          pairEntry({
            adds: [FfiImportAddition.Track, FfiImportAddition.Series],
            matched: HELD_RIDE,
          }),
        ])
      );
      render(<ImportEntries isDark={false} runId={7} filter="enhances" />);

      expect(screen.getByTestId('import-entries-row-title-0')).toHaveTextContent(/Ride/);
      expect(screen.getByTestId('import-entries-matched-0')).toHaveTextContent(/Morning loop/);
      expect(screen.getByTestId('import-entries-matched-0')).toHaveTextContent(/Ride/);
      expect(screen.getByTestId('import-entries-add-0-track')).toBeTruthy();
      expect(screen.getByTestId('import-entries-add-0-series')).toBeTruthy();
      expect(screen.queryByTestId('import-entries-add-0-original')).toBeNull();
      expect(screen.queryByTestId('import-entries-nothing-new-0')).toBeNull();
    });

    it('opens the held ride on its activity screen when pressed', () => {
      readPage.mockReturnValue(pairPage([pairEntry({ matched: HELD_RIDE })]));
      render(<ImportEntries isDark={false} runId={7} filter="enhances" />);

      fireEvent.press(screen.getByTestId('import-entries-matched-0'));
      expect(router.push).toHaveBeenCalledWith('/activity/i501');
    });

    it('lists every rival under a possible duplicate and opens each one pressed', () => {
      readPage.mockReturnValue(
        pairPage([
          pairEntry({
            kind: FfiImportClass.New,
            rivals: [HELD_RIDE, { ...HELD_RIDE, id: 'i502', name: 'Evening spin' }],
          }),
        ])
      );
      render(<ImportEntries isDark={false} runId={7} filter="possibleDuplicates" />);

      expect(screen.getByTestId('import-entries-rival-0-i501')).toHaveTextContent(/Morning loop/);
      expect(screen.getByTestId('import-entries-rival-0-i502')).toHaveTextContent(/Evening spin/);
      fireEvent.press(screen.getByTestId('import-entries-rival-0-i502'));
      expect(router.push).toHaveBeenCalledWith('/activity/i502');
    });

    it('names the stored ride with its length above each rival once the import has stored it', () => {
      readPage.mockReturnValue(
        pairPage([
          pairEntry({
            kind: FfiImportClass.New,
            matched: STORED_RIDE,
            rivals: [HELD_RIDE, { ...HELD_RIDE, id: 'i502', name: 'Evening spin' }],
          }),
        ])
      );
      render(<ImportEntries isDark={false} runId={7} filter="possibleDuplicates" />);

      const stored = screen.getByTestId('import-entries-matched-0');
      expect(stored).toHaveTextContent(/Lunch ride \(file\)/);
      expect(stored).toHaveTextContent(/15\.5 mi/);
      expect(screen.getByTestId('import-entries-rival-0-i501')).toHaveTextContent(/Morning loop/);
      expect(screen.getByTestId('import-entries-rival-0-i502')).toHaveTextContent(/Evening spin/);
      expect(screen.queryByTestId('import-entries-row-title-0')).toBeNull();
      expect(screen.queryByTestId('import-entries-nothing-new-0')).toBeNull();
    });

    it('opens the stored ride and each rival on its own activity screen when pressed', () => {
      readPage.mockReturnValue(
        pairPage([
          pairEntry({
            kind: FfiImportClass.New,
            matched: STORED_RIDE,
            rivals: [HELD_RIDE],
          }),
        ])
      );
      render(<ImportEntries isDark={false} runId={7} filter="possibleDuplicates" />);

      fireEvent.press(screen.getByTestId('import-entries-matched-0'));
      expect(router.push).toHaveBeenLastCalledWith('/activity/i600');
      fireEvent.press(screen.getByTestId('import-entries-rival-0-i501'));
      expect(router.push).toHaveBeenLastCalledWith('/activity/i501');
    });

    it('renders the empty line, not a spinner, when a possible duplicates answer holds nothing', () => {
      readPage.mockReturnValue(pairPage([]));
      render(<ImportEntries isDark={false} runId={7} filter="possibleDuplicates" />);

      expect(screen.getByTestId('import-entries-empty')).toBeTruthy();
      expect(screen.queryByTestId('import-entries-list')).toBeNull();
    });

    it('says nothing is new for a held file, with no chips', () => {
      readPage.mockReturnValue(
        pairPage([pairEntry({ kind: FfiImportClass.Held, matched: HELD_RIDE })])
      );
      render(<ImportEntries isDark={false} runId={7} filter="held" />);

      expect(screen.getByTestId('import-entries-nothing-new-0')).toBeTruthy();
      expect(screen.queryByTestId(/^import-entries-add-0-/)).toBeNull();
      expect(screen.getByTestId('import-entries-matched-0')).toHaveTextContent(/Morning loop/);
    });

    it('shows the file side alone when the engine left the matched ride out', () => {
      readPage.mockReturnValue(pairPage([pairEntry({ kind: FfiImportClass.Held })]));
      render(<ImportEntries isDark={false} runId={7} filter="held" />);

      expect(screen.getByTestId('import-entries-row-title-0')).toHaveTextContent(/Ride/);
      expect(screen.queryByTestId('import-entries-matched-0')).toBeNull();
    });
  });

  it('opens at the first month of a year when one is named', () => {
    readPage.mockImplementation((_run, _filter, offset, limit) => pageOfNewRides(offset, limit));
    render(<ImportEntries isDark={false} runId={7} filter="new" year={2023} />);

    const headers = screen.getAllByTestId(/^import-entries-month-/);
    expect(headers[0]).toHaveTextContent(/Dec 2023/);
  });

  /**
   * Scenario: the athlete reads the app in French and opens the files an import refused as a
   * planned route.
   *
   * Expected behaviour: the list is read by the typed reason and each file is shown under that
   * reason in French, never in the engine's English.
   */
  describe('in another language', () => {
    beforeAll(async () => {
      useVariant('react-i18next', 0);
      await initialiseI18n('en-GB');
      await changeLanguage('fr');
    });

    afterAll(async () => {
      await changeLanguage('en-GB');
      useVariant('react-i18next', 1);
    });

    it('shows a refused file under its reason in the athlete language', () => {
      readPage.mockReturnValue({
        runId: 7,
        count: 1,
        months: [],
        undated: 1,
        entries: [
          {
            index: 0,
            kind: FfiImportClass.NotActivity,
            name: 'lakeside.gpx',
            path: 'lakeside.gpx',
            adds: [],
            reason: FfiImportReason.Route,
            rivals: [],
          },
        ],
      } satisfies FfiImportEntriesPage);
      render(
        <ImportEntries
          isDark={false}
          runId={7}
          filter="refused"
          refusalKind={FfiImportClass.NotActivity}
          reason={FfiImportReason.Route}
        />
      );

      expect(readPage).toHaveBeenCalledWith(
        7,
        { kind: FfiImportFilterKind.NotActivity, reason: FfiImportReason.Route },
        0,
        200
      );
      expect(fr.importReasons.route).not.toBe(en.importReasons.route);
      expect(screen.getByTestId('import-entries-row-name-0')).toHaveTextContent(
        fr.importReasons.route
      );
    });
  });
});
