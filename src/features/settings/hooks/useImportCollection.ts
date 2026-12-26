import { useCallback, useEffect, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { Directory } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import {
  FfiImportHalt,
  FfiImportOrigin,
  FfiImportPhase,
  FfiImportRunState,
  type FfiArchiveImport,
  type FfiWriterHolder,
  type FfiImportHistoryRun,
  type FfiImportSummary,
  type FfiImportProgress,
  type FfiImportScan,
} from 'veloqrs';

import { importPickedArchive } from '@/features/settings/lib/backup/backup';
import { deleteOpenedPreview } from '@/features/settings/lib/backup/openedBackup';
import { describeBackupFailure } from '@/features/settings/lib/backup/backupFailure';
import { openStrengthImport, STRENGTH_FILE } from '@/shared/app/openStrengthImport';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import {
  holdScan,
  releaseScan,
  scanEnded,
  scanInHand,
  type ScanInHand,
  type ScanOutcome,
} from '@/features/settings/lib/scanInHand';
import {
  cancelCollectionImport,
  confirmCollectionImport,
  dropCollectionScan,
  importReadsName,
  readImportHistory,
  readImportSummary,
  readImportProgress,
  scanCollectionImport,
} from '@/shared/native/collectionImport';
import {
  cancelStageImport,
  isStageCancelled,
  keepImportRunning,
  readStageProgress,
  releaseImportPreparing,
  stageImport,
  type StageProgress,
  type StageSource,
} from '@/shared/native/importService';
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
import { IMPORT_STAGING_DIR } from '@/shared/storage/cacheFiles';
import { IMPORT_PICK_TYPES, readableRow } from '@/shared/native/readable';

/** How often a running import is read again, in milliseconds. */
const FOLLOW_MS = 1000;

/** How often the copy and the scan before a preview are read again, in milliseconds. */
const PREPARE_MS = 250;

/** Past runs listed on the screen. */
const HISTORY_RUNS = 20;

/** Free space kept beyond what the pick weighs, for the library's own rows and the scan. */
const HEADROOM_BYTES = 50 * 1024 * 1024;

/** What a running scan has read: the entries so far and, once the walk has ended, the total. */
export interface ScanRead {
  seen: number;
  total?: number | undefined;
}

/** The scanned run on screen: the engine's summary of what importing it would do. */
export type ImportPreview = FfiImportSummary;

/** Entries that are recordings the library reads, whatever the scan made of them. */
function readableTotal(totals: FfiImportSummary['totals']): number {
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
    copies: 0,
    otherFormat: 0,
    skipped: 0,
    failures: [],
  };
}

/** Why an archive import did not go in, as the line the screen shows. */
type ImportFailure = ReturnType<typeof describeBackupFailure>;

/**
 * The name a picked archive is copied under. The copy is read through a URI, which takes a `%` or
 * a `#` in a picked name as an escape or the end of the path, so the picker's name never reaches it.
 */
const STAGED_ARCHIVE_NAME = 'archive.zip';

/** A fresh directory under the staging directory for one pick, as a `file://` uri. */
function stagingDir(): string {
  const cacheDir = FileSystem.cacheDirectory;
  if (!cacheDir) throw new Error('Device storage not available');
  return `${cacheDir}${IMPORT_STAGING_DIR}${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

/**
 * Copy the pick into the hand's staging directory, then scan it. Cancel is read between the two
 * and after the scan, so a scan that ends as Cancel is pressed leaves no run behind.
 */
async function stageAndScan(
  target: {
    dir: string;
    scanUri: string;
    origin: FfiImportOrigin;
    displayName?: string | undefined;
  },
  sources: StageSource[],
  cancel: ScanInHand['cancel']
): Promise<ScanOutcome> {
  try {
    await stageImport(sources, target.dir);
  } catch (error) {
    return isStageCancelled(error) || cancel.requested
      ? { kind: 'cancelled' }
      : { kind: 'failed', error };
  }
  if (cancel.requested) return { kind: 'cancelled' };
  let scanned: FfiImportScan | undefined;
  try {
    scanned = await scanCollectionImport(target.scanUri, target.origin, target.displayName);
  } catch {
    scanned = undefined;
  }
  if (cancel.requested) {
    if (scanned?.runId !== undefined) dropCollectionScan(scanned.runId);
    return { kind: 'cancelled' };
  }
  return { kind: 'scanned', scanned };
}

function lastSegment(uri: string): string {
  return decodeURIComponent(uri.split(/%2F|\//).pop() ?? uri);
}

/** A file under a picked folder: where it is, its path below the folder and its size. */
type FolderFile = StageSource;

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
 * their sizes. Nothing is copied here: a folder holding maps or music is walked by name only. The
 * walk stops at the next listing once `cancel` is set, and answers what it has found by then.
 */
async function readableFiles(
  uri: string,
  cancel: ScanInHand['cancel'],
  prefix = ''
): Promise<FolderFile[]> {
  return readableChildren(
    await FileSystem.StorageAccessFramework.readDirectoryAsync(uri),
    prefix,
    cancel
  );
}

async function readableChildren(
  children: string[],
  prefix: string,
  cancel: ScanInHand['cancel']
): Promise<FolderFile[]> {
  const found: FolderFile[] = [];
  for (const child of children) {
    if (cancel.requested) break;
    const name = `${prefix}${lastSegment(child)}`;
    const below = await listFolder(child);
    if (below) found.push(...(await readableChildren(below, `${name}/`, cancel)));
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
 * under it for as long as the process runs, which covers the copies the staging then makes.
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

/**
 * A walk of a folder's tree, with the folder it walks as the athlete will see and keep it. A walk
 * that is cancelled answers what it had found; the caller reads `cancel` and stages nothing.
 */
interface FolderWalk {
  walk: (cancel: ScanInHand['cancel']) => Promise<FolderFile[]>;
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
        walk: (cancel) => readableFiles(granted.directoryUri, cancel),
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
  return {
    walk: (cancel) => readableFiles(kept.reference, cancel),
    uri: kept.uri,
    name: kept.name,
  };
}

/**
 * A collection import from a pick: files, an archive or a folder. The pick is copied into the
 * staging directory by the native module and scanned, its bytes copied and entries read drawn as
 * they go, and nothing is stored: the preview holds the totals by class and pages of each, and
 * Import stores what the scan classed new or enhances. The service holds the process from before
 * the copy until the scan ends, and the job's own hold takes over from Import. The running job is
 * read once a second until it settles, and a screen opened on a job already running follows it;
 * one opened on a copy or scan in hand joins it and opens its preview when it ends. A screen opened
 * on the run of a file opened into the app shows that run's preview instead of picking. Every copy
 * the pick made, and the folder an opened file's run was kept in, is deleted when the job ends,
 * is cancelled, is dismissed or never starts.
 */
export function useImportCollection(openedRunId?: number) {
  // A job outlives the screen: opening it again starts from the job's counts and goes on following.
  // So do a copy and a scan, which the screen joins in the same way.
  const [opening] = useState(() => {
    const held = readImportProgress();
    if (held?.phase === FfiImportPhase.Running) return { joined: held, joinedScan: null };
    const reading: ScanRead | undefined =
      held?.phase === FfiImportPhase.Scanning ? { seen: held.seen, total: held.total } : undefined;
    const joinedScan: ScanInHand | 'engine' | null = scanInHand() ?? (reading ? 'engine' : null);
    return { joined: undefined, joinedScan, reading };
  });
  const { joined, joinedScan } = opening;
  const [progress, setProgress] = useState<FfiImportProgress | undefined>(joined);
  const [running, setRunning] = useState(joined !== undefined);
  const [scanning, setScanning] = useState(joinedScan !== null);
  const [copy, setCopy] = useState<StageProgress | undefined>();
  const [scanRead, setScanRead] = useState<ScanRead | undefined>(opening.reading);
  const [refused, setRefused] = useState(false);
  // The writer that held the library when the import was refused, absent when none was named.
  const [refusedBy, setRefusedBy] = useState<FfiWriterHolder | undefined>();
  const [lowSpace, setLowSpace] = useState(false);
  const [noFiles, setNoFiles] = useState(false);
  // The name of a picked folder that could not be read, which the screen says.
  const [folderUnreadable, setFolderUnreadable] = useState<string | null>(null);
  const [recordPlaced, setRecordPlaced] = useState<number | undefined>();
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const [preview, setPreview] = useState<ImportPreview | undefined>(() =>
    openedRunId === undefined || joined || joinedScan ? undefined : readImportSummary(openedRunId)
  );
  const [history, setHistory] = useState<FfiImportHistoryRun[]>(() =>
    readImportHistory(HISTORY_RUNS)
  );
  const [keptFolder, setKeptFolder] = useState<KeptImportFolder | null>(() => keptImportFolder());
  const [keptFolderGone, setKeptFolderGone] = useState(false);
  // The folder the running import reads, kept once the import has seen a file.
  const folderInUse = useRef<{ uri: string; name: string } | null>(null);
  // The cancel flag of the copy, walk or scan this screen is preparing, if it is preparing one.
  const preparingCancel = useRef<ScanInHand['cancel'] | null>(null);
  const copies = useRef<string[]>([]);
  const openedRun = useRef<number | undefined>(openedRunId);
  const openSheet = useSheetOpener();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const prepareTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  // A copy or scan that ends after the screen has gone is left in hand for the next screen.
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const stopFollowing = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const stopPreparing = useCallback(() => {
    if (prepareTimer.current) clearInterval(prepareTimer.current);
    prepareTimer.current = null;
  }, []);

  /** The copy's bytes while it runs, else the scan's entries read once the engine reports them. */
  const readPreparing = useCallback(() => {
    const copied = readStageProgress();
    setCopy(copied ?? undefined);
    if (copied) return;
    const now = readImportProgress();
    if (now?.phase === FfiImportPhase.Scanning) setScanRead({ seen: now.seen, total: now.total });
  }, []);

  const watchPreparing = useCallback(() => {
    readPreparing();
    if (!prepareTimer.current) prepareTimer.current = setInterval(readPreparing, PREPARE_MS);
  }, [readPreparing]);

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

  useEffect(
    () => () => {
      stopFollowing();
      stopPreparing();
    },
    [stopFollowing, stopPreparing]
  );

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
    setRefusedBy(undefined);
    setLowSpace(false);
    setNoFiles(false);
    setFolderUnreadable(null);
    setFailure(null);
    setRecordPlaced(undefined);
    setPreview(undefined);
  }, []);

  /** Open the summary the engine holds of a scanned run; false when it holds none. */
  const openPreview = useCallback((runId: number) => {
    const summary = readImportSummary(runId);
    setPreview(summary);
    return summary !== undefined;
  }, []);

  // A screen opened on a run the engine no longer holds has nothing to show and a folder to delete.
  const checkedRun = useRef(false);
  useEffect(() => {
    if (checkedRun.current) return;
    checkedRun.current = true;
    if (openedRunId !== undefined && !joined && !joinedScan && !preview) void deleteCopies();
  }, [openedRunId, joined, joinedScan, preview, deleteCopies]);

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
        setProgress(
          imported.ridesError === undefined
            ? exportProgress(imported)
            : {
                ...exportProgress(imported),
                phase: FfiImportPhase.Stopped,
                halt: new FfiImportHalt.Unreadable({ detail: imported.ridesError }),
              }
        );
        setRecordPlaced(imported.record.placed);
        await deleteCopies();
      } else if (imported.jobStarted) {
        keepImportRunning();
        follow();
      } else {
        setRunning(false);
        setRefusedBy(imported.refusedBy);
        setRefused(true);
        await deleteCopies();
      }
    },
    [deleteCopies, follow]
  );

  /** Open the preview of what the scan read. A zip the scan finds no recording in is a library
   *  export or a record, which the archive import restores. */
  const finishScan = useCallback(
    async (scanned: FfiImportScan | undefined, hand: ScanInHand) => {
      const nothingRead =
        !scanned || scanned.runId === undefined || readableTotal(scanned.totals) === 0;
      setScanning(false);
      if (hand.archive && nothingRead && hand.scanUri) {
        await beginArchive(hand.scanUri);
        return;
      }
      if (!scanned || scanned.runId === undefined) {
        if (scanned?.halt) setProgress(stoppedProgress(scanned.halt));
        else setRefused(true);
        await deleteCopies();
        return;
      }
      if (openPreview(scanned.runId)) {
        folderInUse.current = hand.folder;
      } else {
        setRefused(true);
        await deleteCopies();
      }
      refreshHistory();
    },
    [beginArchive, deleteCopies, openPreview, refreshHistory]
  );

  /**
   * Draw the copy and scan in `hand` until it ends, then act on how it ended: open its preview,
   * or return to the pick state with its copy deleted. A screen that has gone by then leaves it in
   * hand, and the next screen opened settles it.
   */
  const settleScan = useCallback(
    async (hand: ScanInHand) => {
      setScanning(true);
      watchPreparing();
      const outcome = await hand.outcome;
      if (!mounted.current) return;
      stopPreparing();
      releaseScan(hand);
      copies.current = hand.dir ? [hand.dir] : [];
      folderInUse.current = null;
      setCopy(undefined);
      setScanRead(undefined);
      switch (outcome.kind) {
        case 'scanned':
          await finishScan(outcome.scanned, hand);
          return;
        case 'taken-up': {
          setScanning(false);
          const newest = readImportHistory(1)[0];
          const left =
            newest &&
            (outcome.runId === undefined || newest.runId === outcome.runId) &&
            !newest.confirmed &&
            newest.state === FfiImportRunState.Previewed
              ? readImportSummary(newest.runId)
              : undefined;
          if (left) setPreview(left);
          else await deleteCopies();
          refreshHistory();
          return;
        }
        case 'failed':
          setScanning(false);
          setFailure(describeBackupFailure(outcome.error));
          await deleteCopies();
          return;
        default:
          setScanning(false);
          await deleteCopies();
      }
    },
    [deleteCopies, finishScan, refreshHistory, stopPreparing, watchPreparing]
  );

  const joinedOnce = useRef(false);
  useEffect(() => {
    if (joinedOnce.current || !joinedScan) return;
    joinedOnce.current = true;
    void settleScan(
      joinedScan === 'engine'
        ? { archive: false, folder: null, cancel: { requested: false }, outcome: scanEnded() }
        : joinedScan
    );
  }, [joinedScan, settleScan]);

  /**
   * Copy `sources` into a fresh staging directory and scan them, unless the device has no room for
   * them or Cancel was pressed while the space was checked. `archive` is one zip, scanned where it
   * lands.
   */
  const stageAndOpen = useCallback(
    async (
      sources: StageSource[],
      origin: FfiImportOrigin,
      archive: boolean,
      folder: ScanInHand['folder'],
      cancel: ScanInHand['cancel']
    ) => {
      const fits = await hasSpaceFor(sources.reduce((sum, source) => sum + source.size, 0));
      if (cancel.requested) {
        reset([]);
        return;
      }
      if (!fits) {
        reset([]);
        setLowSpace(true);
        return;
      }
      const dir = stagingDir();
      reset([dir]);
      const stage = archive
        ? sources.map((source) => ({ ...source, name: STAGED_ARCHIVE_NAME }))
        : sources;
      const scanUri = archive && stage[0] ? `${dir}/${stage[0].name}` : dir;
      const displayName = archive ? sources[0]?.name : (folder?.name ?? undefined);
      const hand: ScanInHand = {
        dir,
        scanUri,
        origin,
        archive,
        folder,
        cancel,
        outcome: stageAndScan({ dir, scanUri, origin, displayName }, stage, cancel),
      };
      holdScan(hand);
      await settleScan(hand);
    },
    [reset, settleScan]
  );

  /**
   * Hold the service from before the walk or copy until the scan ends, with the screen preparing
   * throughout. The hold is let go once the scan has ended, whichever screen settles it. The
   * cancel flag is made here, before `work` starts, so Cancel reaches a walk as well as a copy.
   */
  const preparing = useCallback(async (work: (cancel: ScanInHand['cancel']) => Promise<void>) => {
    const cancel = { requested: false };
    preparingCancel.current = cancel;
    setScanning(true);
    keepImportRunning(true);
    try {
      await work(cancel);
    } finally {
      if (preparingCancel.current === cancel) preparingCancel.current = null;
      releaseImportPreparing();
      if (mounted.current && !scanInHand()) setScanning(false);
    }
  }, []);

  const confirm = useCallback(() => {
    if (!preview) return;
    const confirmed = confirmCollectionImport(preview.runId);
    if (!confirmed.started) {
      setRefusedBy(confirmed.heldBy);
      setRefused(true);
      return;
    }
    setRefused(false);
    setRefusedBy(undefined);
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

  /**
   * One pick for every file the import reads, rides and archives together. A lone strength
   * document goes to its own sheet. A lone zip that scans to no recording is a library export or a
   * record, which the archive import restores.
   */
  const pickFiles = useCallback(async () => {
    if (busy) return;
    // The pick is read where it lies: copying it is the app's own step, drawn as it goes.
    const result = await DocumentPicker.getDocumentAsync({
      multiple: true,
      type: [...IMPORT_PICK_TYPES],
      copyToCacheDirectory: false,
    });
    if (result.canceled || !result.assets?.length) return;
    const assets = result.assets;
    const [firstAsset] = assets;
    if (!firstAsset) return;
    const alone = assets.length === 1;
    // A lone set list is no recording: its own sheet asks what it becomes.
    if (alone && STRENGTH_FILE.test(firstAsset.name)) {
      await openStrengthImport(openSheet, firstAsset);
      return;
    }
    const archive = alone && readableRow(firstAsset.name)?.format === 'Zip';
    const sources = assets.map((a) => ({ uri: a.uri, name: a.name, size: a.size ?? 0 }));
    await preparing((cancel) =>
      stageAndOpen(sources, FfiImportOrigin.Picker, archive, null, cancel)
    );
  }, [busy, openSheet, preparing, stageAndOpen]);

  const scanFolder = useCallback(
    (found: FolderWalk) =>
      preparing(async (cancel) => {
        let files: FolderFile[];
        try {
          files = await found.walk(cancel);
        } catch {
          // empty-on-error: a folder whose listing fails is named, and nothing is staged from it.
          reset([]);
          if (!cancel.requested) setFolderUnreadable(found.name);
          return;
        }
        if (cancel.requested) {
          reset([]);
          return;
        }
        if (!files.length) {
          reset([]);
          setNoFiles(true);
          return;
        }
        await stageAndOpen(
          files,
          FfiImportOrigin.Folder,
          false,
          { uri: found.uri, name: found.name },
          cancel
        );
      }),
    [preparing, reset, stageAndOpen]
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

  /**
   * Stop the copy or the scan before the preview. Its staged copy is deleted and the screen returns
   * to the pick state once it has stopped.
   */
  const cancelPrepare = useCallback(() => {
    const hand = scanInHand();
    if (preparingCancel.current) preparingCancel.current.requested = true;
    if (hand) hand.cancel.requested = true;
    if (readStageProgress()) cancelStageImport();
    else cancelCollectionImport();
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
    copy,
    scanRead,
    refused,
    refusedBy,
    lowSpace,
    noFiles,
    folderUnreadable,
    failure,
    recordPlaced,
    preview,
    history,
    pickFiles,
    pickFolder: () => pickFolder(),
    keptFolder,
    keptFolderGone,
    importAgain,
    forgetFolder,
    confirm,
    dismiss,
    dropRun,
    cancel,
    cancelPrepare,
    finish,
  };
}
