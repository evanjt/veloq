import { useCallback, useEffect, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { Directory } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import {
  FfiImportClass,
  FfiImportOrigin,
  FfiImportPhase,
  type FfiArchiveImport,
  type FfiImportEntry,
  type FfiImportHalt,
  type FfiImportHistoryRun,
  type FfiImportPreview,
  type FfiImportProgress,
  type FfiImportScan,
} from 'veloqrs';

import { importPickedArchive } from '@/features/settings/lib/backup/backup';
import { deleteOpenedPreview } from '@/features/settings/lib/backup/openedBackup';
import { describeBackupFailure } from '@/features/settings/lib/backup/backupFailure';
import { openStrengthImport, STRENGTH_FILE } from '@/shared/app/openStrengthImport';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  dropCollectionScan,
  importReadsName,
  readImportHistory,
  readImportPreview,
  readImportProgress,
  scanCollectionImport,
} from '@/shared/native/collectionImport';
import { keepImportRunning } from '@/shared/native/importService';
import { isFolderUnavailableError, openBookmarkedFolder } from '@/shared/native/backupFolder';
import {
  folderDisplayName,
  forgetImportFolder,
  keepImportFolder,
  keptImportFolder,
  refreshKeptReference,
  type KeptImportFolder,
} from '@/shared/native/importFolder';
import { pickDirectory } from '@/shared/native/pickDirectory';
import { IMPORT_STAGING_DIR, isPickerCopy } from '@/shared/storage/cacheFiles';

/** How often a running import is read again, in milliseconds. */
const FOLLOW_MS = 1000;

/** Entries of one class read for the preview at a time. */
const PAGE = 20;

/** Past runs listed on the screen. */
const HISTORY_RUNS = 20;

/** Free space kept beyond what the pick weighs, for the library's own rows and the scan. */
const HEADROOM_BYTES = 50 * 1024 * 1024;

/** The scanned run on screen: its totals, the class shown and the entries read of it so far. */
export interface ImportPreview {
  runId: number;
  totals: FfiImportPreview['totals'];
  kind: FfiImportClass;
  firstStart?: number | undefined;
  lastStart?: number | undefined;
  sports: FfiImportPreview['sports'];
  entries: FfiImportEntry[];
  /** Whether the class holds entries beyond those read. */
  hasMore: boolean;
}

/** Page of a class: totals and entries read for one run. */
function pageOf(
  runId: number,
  totals: ImportPreview['totals'],
  kind: FfiImportClass
): ImportPreview {
  const page = readImportPreview(runId, kind, 0, PAGE);
  return {
    runId,
    totals,
    kind,
    firstStart: page?.firstStart,
    lastStart: page?.lastStart,
    sports: page?.sports ?? [],
    entries: page?.entries ?? [],
    hasMore: (page?.entries.length ?? 0) < classCount(totals, kind),
  };
}

/** The preview a scanned run holds, or nothing when the engine has no such run. */
function previewOfRun(runId: number): ImportPreview | undefined {
  const totals = readImportPreview(runId, FfiImportClass.New, 0, 1)?.totals;
  return totals ? pageOf(runId, totals, firstClass(totals)) : undefined;
}

function classCount(totals: ImportPreview['totals'], kind: FfiImportClass): number {
  switch (kind) {
    case FfiImportClass.New:
      return totals.new;
    case FfiImportClass.Enhances:
      return totals.enhances;
    case FfiImportClass.Held:
      return totals.held;
    case FfiImportClass.NotActivity:
      return totals.notActivity;
    case FfiImportClass.Unsupported:
      return totals.unsupported;
    default:
      return totals.unreadable;
  }
}

/** The class the preview opens on: the first that holds something the import would store, else held. */
function firstClass(totals: ImportPreview['totals']): FfiImportClass {
  if (totals.new > 0) return FfiImportClass.New;
  if (totals.enhances > 0) return FfiImportClass.Enhances;
  return FfiImportClass.Held;
}

/** Entries that are recordings the library reads, whatever the scan made of them. */
function readableTotal(totals: ImportPreview['totals']): number {
  return totals.new + totals.enhances + totals.held + totals.notActivity;
}

/** A scan that stopped, shaped as the stopped job the screen already words. */
function stoppedProgress(halt: FfiImportHalt): FfiImportProgress {
  return {
    ...exportProgress({ ridesStored: 0, ridesSkipped: 0, ridesRefused: 0 }),
    phase: FfiImportPhase.Stopped,
    halt,
  };
}

/** Where an import has stopped reading: the job walked everything or ended early. */
function isSettled(progress: FfiImportProgress): boolean {
  return progress.phase !== FfiImportPhase.Running;
}

/** What a library export did, shaped as the counts the screen already shows for a job. */
function exportProgress(
  imported: Pick<FfiArchiveImport, 'ridesStored' | 'ridesSkipped' | 'ridesRefused'>
): FfiImportProgress {
  return {
    phase: FfiImportPhase.Done,
    seen: imported.ridesStored + imported.ridesSkipped + imported.ridesRefused,
    stored: imported.ridesStored,
    alreadyStored: imported.ridesSkipped,
    linked: 0,
    ambiguous: 0,
    failed: imported.ridesRefused,
    notActivity: 0,
    otherFormat: 0,
    skipped: 0,
    failures: [],
  };
}

/** Why an archive import did not go in, as the line the screen shows. */
type ImportFailure = ReturnType<typeof describeBackupFailure>;

async function stage(uris: { uri: string; name: string }[]): Promise<string> {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  const dir = `${cacheDir}${IMPORT_STAGING_DIR}${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  for (const { uri, name } of uris) {
    const to = `${dir}/${name}`;
    if (name.includes('/')) {
      await FileSystem.makeDirectoryAsync(to.slice(0, to.lastIndexOf('/')), {
        intermediates: true,
      });
    }
    // A picker copy is the app's own to move; a folder's entries belong to the athlete.
    if (isPickerCopy(uri)) await FileSystem.moveAsync({ from: uri, to });
    else await FileSystem.copyAsync({ from: uri, to });
  }
  return dir;
}

function lastSegment(uri: string): string {
  return decodeURIComponent(uri.split(/%2F|\//).pop() ?? uri);
}

/** A file under a picked folder: where it is, its path below the folder and its size. */
type FolderFile = { uri: string; name: string; size: number };

/**
 * The children of a picked Android folder that are folders, listed, or null when the child is a
 * file. The provider decides by the document's mime type and rejects a listing of a file; the
 * picker exposes no mime type, and getInfoAsync reports a folder as a file, so this listing is the
 * only answer the picker gives.
 */
async function listFolder(uri: string): Promise<string[] | null> {
  try {
    return await FileSystem.StorageAccessFramework.readDirectoryAsync(uri);
  } catch {
    // empty-on-error: the provider rejects a listing of a document that is not a folder, which is
    // how a file answers this probe; a folder that cannot be listed is passed over the same way.
    return null;
  }
}

/**
 * The files under a folder picked on Android that the engine reads, found depth first, each named
 * by its path below the folder so two files of one name in different subfolders stay apart, with
 * their sizes. Nothing is copied here: a folder holding maps or music is walked by name only.
 */
async function readableFiles(uri: string, prefix = ''): Promise<FolderFile[]> {
  return readableChildren(await FileSystem.StorageAccessFramework.readDirectoryAsync(uri), prefix);
}

async function readableChildren(children: string[], prefix: string): Promise<FolderFile[]> {
  const found: FolderFile[] = [];
  for (const child of children) {
    const name = `${prefix}${lastSegment(child)}`;
    const below = await listFolder(child);
    if (below) found.push(...(await readableChildren(below, `${name}/`)));
    else if (importReadsName(lastSegment(child))) {
      const info = await FileSystem.getInfoAsync(child);
      found.push({ uri: child, name, size: info.exists ? (info.size ?? 0) : 0 });
    }
  }
  return found;
}

/** Whether the device holds `bytes` more with the headroom the library's own rows need. */
async function hasSpaceFor(bytes: number): Promise<boolean> {
  try {
    return (await FileSystem.getFreeDiskStorageAsync()) >= bytes + HEADROOM_BYTES;
  } catch {
    // A device that cannot say is not refused on a guess.
    return true;
  }
}

/**
 * The same walk over a folder picked on iOS. The picker's grant on the folder reaches everything
 * under it for as long as the process runs, which covers the copies `stage` then makes.
 */
function readableTreeFiles(dir: Directory, prefix = ''): FolderFile[] {
  const found: FolderFile[] = [];
  for (const child of dir.list()) {
    const name = `${prefix}${child.name}`;
    if (child instanceof Directory) found.push(...readableTreeFiles(child, `${name}/`));
    else if (importReadsName(child.name))
      found.push({ uri: child.uri, name, size: child.size ?? 0 });
  }
  return found;
}

/** A walk of a folder's tree, with the folder it walks as the athlete will see and keep it. */
interface FolderWalk {
  walk: () => Promise<FolderFile[]>;
  uri: string;
  name: string;
}

/**
 * Open the folder picker, at `initialUri` when the athlete is sent back to a folder that has gone.
 * Answers the walk that finds the files the engine reads under the folder chosen, or null when the
 * pick is dismissed. The walk is kept apart so a slow one runs while the screen shows it scanning.
 */
async function pickFolderWalk(initialUri?: string): Promise<FolderWalk | null> {
  if (Platform.OS === 'ios') {
    const picked = await pickDirectory(initialUri);
    return picked
      ? { walk: async () => readableTreeFiles(picked), uri: picked.uri, name: picked.name }
      : null;
  }
  const granted =
    await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync(initialUri);
  return granted.granted
    ? {
        walk: () => readableFiles(granted.directoryUri),
        uri: granted.directoryUri,
        name: folderDisplayName(granted.directoryUri),
      }
    : null;
}

/**
 * The walk of the kept folder without the picker, or null when the folder is gone: the drive is
 * unplugged, the grant revoked or the bookmark no longer resolves.
 */
async function keptFolderWalk(kept: KeptImportFolder): Promise<FolderWalk | null> {
  if (Platform.OS === 'ios') {
    try {
      const opened = openBookmarkedFolder(kept.reference);
      if (opened.bookmark) refreshKeptReference(opened.bookmark);
      const dir = new Directory(opened.uri);
      return { walk: async () => readableTreeFiles(dir), uri: kept.uri, name: kept.name };
    } catch (error) {
      // empty-on-error: null is "the folder is gone", which the caller answers by asking for a pick.
      if (isFolderUnavailableError(error)) return null;
      throw error;
    }
  }
  try {
    const info = await FileSystem.getInfoAsync(kept.reference);
    if (!info.exists) return null;
    // A revoked grant lists nothing and throws.
    await FileSystem.StorageAccessFramework.readDirectoryAsync(kept.reference);
  } catch {
    // empty-on-error: a revoked or missing grant is "the folder is gone", which the caller answers by asking for a pick.
    return null;
  }
  return { walk: () => readableFiles(kept.reference), uri: kept.uri, name: kept.name };
}

/**
 * A collection import from a pick: files, an archive or a folder. The pick is
 * scanned first and nothing is stored: the preview holds the totals by class and pages of each,
 * and Import stores what the scan classed new or enhances. The running job is read once a second
 * until it settles, and a screen opened on a job already running follows it. A screen opened on
 * the run of a file opened into the app shows that run's preview instead of picking. Every copy
 * the pick made, and the folder an opened file's run was kept in, is deleted when the job ends,
 * is cancelled, is dismissed or never starts.
 */
export function useImportCollection(openedRunId?: number) {
  // A job outlives the screen: opening it again starts from the job's counts and goes on following.
  const [joined] = useState(() => {
    const held = readImportProgress();
    return held?.phase === FfiImportPhase.Running ? held : undefined;
  });
  const [progress, setProgress] = useState<FfiImportProgress | undefined>(joined);
  const [running, setRunning] = useState(joined !== undefined);
  const [scanning, setScanning] = useState(false);
  const [refused, setRefused] = useState(false);
  const [lowSpace, setLowSpace] = useState(false);
  const [noFiles, setNoFiles] = useState(false);
  const [recordPlaced, setRecordPlaced] = useState<number | undefined>();
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [preview, setPreview] = useState<ImportPreview | undefined>(() =>
    openedRunId === undefined || joined ? undefined : previewOfRun(openedRunId)
  );
  const [history, setHistory] = useState<FfiImportHistoryRun[]>(() =>
    readImportHistory(HISTORY_RUNS)
  );
  const [keptFolder, setKeptFolder] = useState<KeptImportFolder | null>(() => keptImportFolder());
  const [keptFolderGone, setKeptFolderGone] = useState(false);
  // The folder the running import reads, kept once the import has seen a file.
  const folderInUse = useRef<{ uri: string; name: string } | null>(null);
  const copies = useRef<string[]>([]);
  const openedRun = useRef<number | undefined>(openedRunId);
  const openSheet = useSheetOpener();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopFollowing = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const deleteCopies = useCallback(async () => {
    const held = copies.current;
    copies.current = [];
    const opened = openedRun.current;
    openedRun.current = undefined;
    if (opened !== undefined) await deleteOpenedPreview(opened);
    await Promise.all(
      held.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {}))
    );
  }, []);

  const refreshHistory = useCallback(() => setHistory(readImportHistory(HISTORY_RUNS)), []);

  const read = useCallback(() => {
    const next = readImportProgress();
    setProgress(next);
    if (isSettled(next)) {
      const used = folderInUse.current;
      folderInUse.current = null;
      if (used && next.seen > 0) {
        try {
          keepImportFolder(used.uri, used.name);
          setKeptFolder(keptImportFolder());
        } catch {
          // A folder that cannot be kept is picked again next time.
        }
      }
      stopFollowing();
      setRunning(false);
      void deleteCopies();
      refreshHistory();
    }
  }, [deleteCopies, refreshHistory, stopFollowing]);

  useEffect(() => stopFollowing, [stopFollowing]);

  const follow = useCallback(() => {
    setRunning(true);
    read();
    if (!timer.current) timer.current = setInterval(read, FOLLOW_MS);
  }, [read]);

  useEffect(() => {
    if (joined && !timer.current) timer.current = setInterval(read, FOLLOW_MS);
  }, [joined, read]);

  const reset = useCallback((owned: string[]) => {
    copies.current = owned;
    setRefused(false);
    setLowSpace(false);
    setNoFiles(false);
    setFailure(null);
    setRecordPlaced(undefined);
    setPreview(undefined);
  }, []);

  const readPage = useCallback(
    (runId: number, kind: FfiImportClass, offset: number) =>
      readImportPreview(runId, kind, offset, PAGE),
    []
  );

  const openPreview = useCallback(
    (runId: number, totals: ImportPreview['totals']) => {
      const kind = firstClass(totals);
      const page = readPage(runId, kind, 0);
      setPreview({
        runId,
        totals,
        kind,
        firstStart: page?.firstStart,
        lastStart: page?.lastStart,
        sports: page?.sports ?? [],
        entries: page?.entries ?? [],
        hasMore: (page?.entries.length ?? 0) < classCount(totals, kind),
      });
    },
    [readPage]
  );

  // A screen opened on a run the engine no longer holds has nothing to show and a folder to delete.
  const checkedRun = useRef(false);
  useEffect(() => {
    if (checkedRun.current) return;
    checkedRun.current = true;
    if (openedRunId !== undefined && !joined && !preview) void deleteCopies();
  }, [openedRunId, joined, preview, deleteCopies]);

  const showClass = useCallback(
    (kind: FfiImportClass) => {
      setPreview((held) => {
        if (!held) return held;
        const page = readPage(held.runId, kind, 0);
        return {
          ...held,
          kind,
          firstStart: page?.firstStart,
          lastStart: page?.lastStart,
          sports: page?.sports ?? [],
          entries: page?.entries ?? [],
          hasMore: (page?.entries.length ?? 0) < classCount(held.totals, kind),
        };
      });
    },
    [readPage]
  );

  const morePreview = useCallback(() => {
    setPreview((held) => {
      if (!held || !held.hasMore) return held;
      const page = readPage(held.runId, held.kind, held.entries.length);
      const entries = [...held.entries, ...(page?.entries ?? [])];
      return {
        ...held,
        entries,
        hasMore: !!page?.entries.length && entries.length < classCount(held.totals, held.kind),
      };
    });
  }, [readPage]);

  // The engine reads what the zip is: an export restores its record and rides, with the recovery
  // key asked when it is sealed, and a zip of recordings starts the file job this then follows.
  const beginArchive = useCallback(
    async (uri: string) => {
      setRunning(true);
      let imported: FfiArchiveImport;
      try {
        imported = await importPickedArchive(uri);
      } catch (error) {
        setRunning(false);
        setProgress(undefined);
        setFailure(describeBackupFailure(error));
        await deleteCopies();
        return;
      }
      if (imported.record) {
        setRunning(false);
        setProgress(exportProgress(imported));
        setRecordPlaced(imported.record.placed);
        await deleteCopies();
      } else if (imported.jobStarted) {
        keepImportRunning();
        follow();
      } else {
        setRunning(false);
        setRefused(true);
        await deleteCopies();
      }
    },
    [deleteCopies, follow]
  );

  /** Scan the collection at `uri` and open its preview. A zip the scan finds no recording in is
   *  a library export or a record, which the archive import restores. */
  const scanPick = useCallback(
    async (uri: string, origin: FfiImportOrigin, archive: boolean) => {
      let scanned: FfiImportScan | undefined;
      try {
        scanned = await scanCollectionImport(uri, origin);
      } catch {
        scanned = undefined;
      }
      const nothingRead =
        !scanned || scanned.runId === undefined || readableTotal(scanned.totals) === 0;
      if (archive && nothingRead) {
        setScanning(false);
        await beginArchive(uri);
        return;
      }
      setScanning(false);
      if (!scanned || scanned.runId === undefined) {
        if (scanned?.halt) setProgress(stoppedProgress(scanned.halt));
        else setRefused(true);
        await deleteCopies();
        return;
      }
      openPreview(scanned.runId, scanned.totals);
      refreshHistory();
    },
    [beginArchive, deleteCopies, openPreview, refreshHistory]
  );

  const confirm = useCallback(() => {
    if (!preview) return;
    if (!confirmCollectionImport(preview.runId)) {
      setRefused(true);
      return;
    }
    setRefused(false);
    setPreview(undefined);
    setProgress(undefined);
    follow();
    refreshHistory();
  }, [follow, preview, refreshHistory]);

  const dismiss = useCallback(async () => {
    folderInUse.current = null;
    if (preview) dropCollectionScan(preview.runId);
    setPreview(undefined);
    refreshHistory();
    await deleteCopies();
  }, [deleteCopies, preview, refreshHistory]);

  /** Drop a scanned run left in the history that was never confirmed. */
  const dropRun = useCallback(
    (runId: number) => {
      dropCollectionScan(runId);
      refreshHistory();
    },
    [refreshHistory]
  );

  const busy = running || scanning;

  const pick = useCallback(
    async (options: DocumentPicker.DocumentPickerOptions, gather: boolean) => {
      if (busy) return;
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        ...options,
      });
      if (result.canceled || !result.assets?.length) return;
      const assets = result.assets;
      const [firstAsset] = assets;
      if (!firstAsset) return;
      // A lone set list is no recording: its own sheet asks what it becomes.
      if (gather && assets.length === 1 && STRENGTH_FILE.test(firstAsset.name)) {
        await openStrengthImport(openSheet, firstAsset);
        return;
      }
      setScanning(true);
      try {
        if (!(await hasSpaceFor(assets.reduce((sum, a) => sum + (a.size ?? 0), 0)))) {
          reset([]);
          setLowSpace(true);
          setScanning(false);
          await Promise.all(
            assets.map((a) => FileSystem.deleteAsync(a.uri, { idempotent: true }).catch(() => {}))
          );
          return;
        }
        if (!gather) {
          reset(isPickerCopy(firstAsset.uri) ? [firstAsset.uri] : []);
          await scanPick(firstAsset.uri, FfiImportOrigin.Picker, true);
          return;
        }
        const dir = await stage(assets.map((a) => ({ uri: a.uri, name: a.name })));
        reset([dir]);
        await scanPick(dir, FfiImportOrigin.Picker, false);
      } finally {
        setScanning(false);
      }
    },
    [busy, openSheet, reset, scanPick]
  );

  const pickFiles = useCallback(() => pick({ multiple: true, type: '*/*' }, true), [pick]);
  const pickArchive = useCallback(
    () =>
      pick({ multiple: false, type: ['application/zip', 'application/x-zip-compressed'] }, false),
    [pick]
  );

  const scanFolder = useCallback(
    async (found: FolderWalk) => {
      setScanning(true);
      try {
        const files = await found.walk();
        if (!files.length) {
          reset([]);
          setNoFiles(true);
          return;
        }
        if (!(await hasSpaceFor(files.reduce((sum, f) => sum + f.size, 0)))) {
          reset([]);
          setLowSpace(true);
          return;
        }
        const dir = await stage(files);
        reset([dir]);
        folderInUse.current = { uri: found.uri, name: found.name };
        await scanPick(dir, FfiImportOrigin.Folder, false);
      } finally {
        setScanning(false);
      }
    },
    [reset, scanPick]
  );

  const pickFolder = useCallback(
    async (initialUri?: string) => {
      if (busy) return;
      const found = await pickFolderWalk(initialUri);
      if (found) await scanFolder(found);
    },
    [busy, scanFolder]
  );

  /** Rescan the kept folder; the picker opens at it only when it is gone. */
  const importAgain = useCallback(async () => {
    if (busy) return;
    const kept = keptImportFolder();
    if (!kept) {
      await pickFolder();
      return;
    }
    const found = await keptFolderWalk(kept);
    if (!found) {
      setKeptFolderGone(true);
      await pickFolder(kept.uri);
      return;
    }
    setKeptFolderGone(false);
    await scanFolder(found);
  }, [busy, pickFolder, scanFolder]);

  /** Forget the kept folder. */
  const forgetFolder = useCallback(() => {
    forgetImportFolder();
    setKeptFolder(null);
    setKeptFolderGone(false);
  }, []);

  const cancel = useCallback(() => {
    cancelCollectionImport();
  }, []);

  /** Leave a settled job's result: the screen returns to the pick state over a fresh history. */
  const finish = useCallback(() => {
    setProgress(undefined);
    setRecordPlaced(undefined);
    refreshHistory();
  }, [refreshHistory]);

  return {
    progress,
    running,
    scanning,
    refused,
    lowSpace,
    noFiles,
    failure,
    recordPlaced,
    preview,
    history,
    pickFiles,
    pickArchive,
    pickFolder: () => pickFolder(),
    keptFolder,
    keptFolderGone,
    importAgain,
    forgetFolder,
    showClass,
    morePreview,
    confirm,
    dismiss,
    dropRun,
    cancel,
    finish,
  };
}
