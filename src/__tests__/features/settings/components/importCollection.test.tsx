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
  readImportProgress,
  scanCollectionImport,
  dropCollectionScan,
  readImportHistory,
} from '@/shared/native/collectionImport';
import React from 'react';
import { ImportCollection } from '@/features/settings/components/ImportCollection';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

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

let mockSizes: Record<string, number> = {};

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

const exportZip = {
  canceled: false,
  assets: [{ uri: 'file:///cache/DocumentPicker/e1/export.zip', name: 'export.zip' }],
};

const totals = { new: 2, enhances: 0, held: 1, notActivity: 0, unsupported: 0, unreadable: 0 };

function show(state: object) {
  const actions = {
    pickFiles: jest.fn(),
    pickArchive: jest.fn(),
    pickFolder: jest.fn(),
    showClass: jest.fn(),
    morePreview: jest.fn(),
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
        const dir = scan.mock.calls[0][0] as string;
        expect(copy.mock.calls.map(([c]) => c.to)).toEqual([`${dir}/Watch/Activity/ride.gpx`]);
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
        preview: {
          runId: 4,
          totals,
          kind: FfiImportClass.New,
          sports: [{ sport: 'Ride', count: 2 }],
          entries: [{ index: 0, name: 'a.fit', sport: 'Ride' }],
          hasMore: false,
        },
      });
      expect(screen.getByTestId('import-collection-class-new')).toHaveTextContent(/2$/);
      expect(screen.getByTestId('import-collection-class-held')).toHaveTextContent(/1$/);
      expect(screen.queryByTestId('import-collection-class-unreadable')).toBeNull();
      expect(actions.confirm).not.toHaveBeenCalled();

      fireEvent.press(screen.getByTestId('import-collection-class-held'));
      expect(actions.showClass).toHaveBeenCalledWith(FfiImportClass.Held);
      fireEvent.press(screen.getByTestId('import-collection-confirm'));
      expect(actions.confirm).toHaveBeenCalledTimes(1);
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
      const previewed = {
        runId: 4,
        totals,
        kind: FfiImportClass.New,
        sports: [],
        entries: [{ index: 0, name: 'a.fit', sport: 'Ride' }],
        hasMore: false,
      };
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
        expect(within(body).getByTestId('import-collection-entries')).toBeTruthy();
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
