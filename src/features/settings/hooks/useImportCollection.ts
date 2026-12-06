import { useCallback, useEffect, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { FfiImportPhase, type FfiArchiveImport, type FfiImportProgress } from 'veloqrs';

import { importPickedArchive } from '@/features/settings/lib/backup';
import { describeBackupFailure } from '@/features/settings/lib/backupFailure';
import {
  cancelCollectionImport,
  importReadsName,
  readImportProgress,
  startCollectionImport,
} from '@/shared/native/collectionImport';
import { IMPORT_STAGING_DIR, isPickerCopy } from '@/shared/storage/cacheFiles';

/** How often a running import is read again, in milliseconds. */
const FOLLOW_MS = 1000;

/** Where an import has stopped reading: the job walked everything or ended early. */
function isSettled(progress: FfiImportProgress): boolean {
  return progress.phase !== FfiImportPhase.Running;
}

/** What a library export did, shaped as the counts the screen already shows for a job. */
function exportProgress(imported: FfiArchiveImport): FfiImportProgress {
  return {
    phase: FfiImportPhase.Done,
    seen: imported.ridesStored + imported.ridesSkipped + imported.ridesRefused,
    stored: imported.ridesStored,
    alreadyStored: imported.ridesSkipped,
    failed: imported.ridesRefused,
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

/**
 * The files under a picked folder the engine reads, found depth first, each named by its path
 * below the folder so two files of one name in different subfolders stay apart. Nothing is
 * copied here: a folder holding maps or music is walked by name only.
 */
async function readableFiles(uri: string, prefix = ''): Promise<{ uri: string; name: string }[]> {
  const saf = FileSystem.StorageAccessFramework;
  const found: { uri: string; name: string }[] = [];
  for (const child of await saf.readDirectoryAsync(uri)) {
    const name = `${prefix}${lastSegment(child)}`;
    const info = await FileSystem.getInfoAsync(child);
    if (info.exists && info.isDirectory) found.push(...(await readableFiles(child, `${name}/`)));
    else if (importReadsName(lastSegment(child))) found.push({ uri: child, name });
  }
  return found;
}

/**
 * A collection import from a pick: files, an archive or, on Android, a folder. The pick is handed
 * to the engine's job in one call and the job is read once a second until it settles. Every copy
 * the pick made is deleted when the job ends, is cancelled or never starts.
 */
export function useImportCollection() {
  const [progress, setProgress] = useState<FfiImportProgress | undefined>();
  const [running, setRunning] = useState(false);
  const [refused, setRefused] = useState(false);
  const [recordPlaced, setRecordPlaced] = useState<number | undefined>();
  const [failure, setFailure] = useState<ImportFailure | null>(null);
  const copies = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopFollowing = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const deleteCopies = useCallback(async () => {
    const held = copies.current;
    copies.current = [];
    await Promise.all(
      held.map((uri) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {}))
    );
  }, []);

  const read = useCallback(() => {
    const next = readImportProgress();
    setProgress(next);
    if (isSettled(next)) {
      stopFollowing();
      setRunning(false);
      void deleteCopies();
    }
  }, [deleteCopies, stopFollowing]);

  useEffect(() => stopFollowing, [stopFollowing]);

  const follow = useCallback(() => {
    setRunning(true);
    read();
    if (!timer.current) timer.current = setInterval(read, FOLLOW_MS);
  }, [read]);

  const reset = useCallback((owned: string[]) => {
    copies.current = owned;
    setRefused(false);
    setFailure(null);
    setRecordPlaced(undefined);
  }, []);

  const begin = useCallback(
    (uri: string, owned: string[]) => {
      reset(owned);
      if (!startCollectionImport(uri)) {
        setRefused(true);
        void deleteCopies();
        return;
      }
      follow();
    },
    [deleteCopies, follow, reset]
  );

  // The engine reads what the zip is: an export restores its record and rides, with the recovery
  // key asked when it is sealed, and a zip of recordings starts the file job this then follows.
  const beginArchive = useCallback(
    async (uri: string, owned: string[]) => {
      reset(owned);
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
        follow();
      } else {
        setRunning(false);
        setRefused(true);
        await deleteCopies();
      }
    },
    [deleteCopies, follow, reset]
  );

  const pick = useCallback(
    async (options: DocumentPicker.DocumentPickerOptions, gather: boolean) => {
      if (running) return;
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        ...options,
      });
      if (result.canceled || !result.assets?.length) return;
      const assets = result.assets;
      const [firstAsset] = assets;
      if (!firstAsset) return;
      if (!gather) {
        await beginArchive(firstAsset.uri, isPickerCopy(firstAsset.uri) ? [firstAsset.uri] : []);
        return;
      }
      const dir = await stage(assets.map((a) => ({ uri: a.uri, name: a.name })));
      begin(dir, [dir]);
    },
    [begin, beginArchive, running]
  );

  const pickFiles = useCallback(() => pick({ multiple: true, type: '*/*' }, true), [pick]);
  const pickArchive = useCallback(
    () =>
      pick({ multiple: false, type: ['application/zip', 'application/x-zip-compressed'] }, false),
    [pick]
  );

  const pickFolder = useCallback(async () => {
    if (running) return;
    const saf = FileSystem.StorageAccessFramework;
    const granted = await saf.requestDirectoryPermissionsAsync();
    if (!granted.granted) return;
    const files = await readableFiles(granted.directoryUri);
    if (!files.length) return;
    const dir = await stage(files);
    begin(dir, [dir]);
  }, [begin, running]);

  const cancel = useCallback(() => {
    cancelCollectionImport();
  }, []);

  return {
    progress,
    running,
    refused,
    failure,
    recordPlaced,
    pickFiles,
    pickArchive,
    pickFolder,
    cancel,
  };
}
