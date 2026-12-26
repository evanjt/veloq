import { requireOptionalNativeModule } from 'expo';

import type { AppleNativePage, AppleWellnessRead, AppleZoneRun } from './appleHealthTypes';

/**
 * The typed accessors for the native modules Veloq reaches through
 * `requireOptionalNativeModule`. Each module is typed here once, with every
 * method its native side exposes, and each accessor answers null where the
 * build does not carry the module.
 *
 * The accessors resolve the module when they are called, so a caller that
 * needs it at import time calls its accessor at module scope.
 *
 * One native module can be built for one platform only, and a build may lack a
 * method the module otherwise has. A method a call site checks for at run time
 * is optional here; a method called only behind its platform's check is
 * required, and its call site relies on that check.
 */

/** The outcome of the platform's save-password prompt. */
export type PasswordSaveResult = 'saved' | 'cancelled' | 'refused';

/** The platform's own account of the app's storage, in bytes: user data and cache, each apart from the other. */
export interface PlatformAppStorageStats {
  dataBytes: number;
  cacheBytes: number;
}

/** A call made through the bookmark, and the bookmark to keep when it was refreshed. */
export interface BookmarkedResult {
  bookmark?: string | null;
}

interface VeloqAccessibilityModule {
  boldText(): boolean;
  buttonShapes(): boolean;
  addListener?(
    name: 'onButtonShapesChange',
    listener: (event: { enabled: boolean }) => void
  ): { remove(): void };
}

export function veloqAccessibility(): VeloqAccessibilityModule | null {
  return requireOptionalNativeModule<VeloqAccessibilityModule>('VeloqAccessibility');
}

/** The `VeloqHealth` module: the workout calls and the wellness calls. */
export interface VeloqHealthModule {
  requestAuthorization(): Promise<boolean>;
  readPage(anchor: string | null, limit: number): Promise<AppleNativePage>;
  readWorkouts(uuids: string[]): Promise<string[]>;
  requestWellnessAuthorization(): Promise<boolean>;
  wellnessGranted(): Promise<boolean>;
  readWellness(
    sinceDate: string | null,
    untilDate: string | null,
    zones: AppleZoneRun[]
  ): Promise<AppleWellnessRead>;
  /** Unix seconds of the oldest workout the store lets us read; null when none. */
  oldestWorkout(): Promise<number | null>;
  /** Whether the workout read queries a type the athlete was never asked about. */
  accessNeeded(): Promise<boolean>;
  /** Unix seconds of the oldest reading of each wellness type that holds any. */
  oldestWellness(): Promise<Record<string, number>>;
}

export function veloqHealth(): VeloqHealthModule | null {
  return requireOptionalNativeModule<VeloqHealthModule>('VeloqHealth');
}

/** The `VeloqBackupExclusion` module, iOS only: the backup attribute on a path. */
interface VeloqBackupExclusionModule {
  excludeFromBackup(path: string): boolean;
  excludeExistingFromBackup(path: string): boolean | null;
}

export function veloqBackupExclusion(): VeloqBackupExclusionModule | null {
  return requireOptionalNativeModule<VeloqBackupExclusionModule>('VeloqBackupExclusion');
}

/** The `VeloqReplaceFile` module, iOS only: one rename over an existing file. */
interface VeloqReplaceFileModule {
  replaceFile(from: string, to: string): void;
}

export function veloqReplaceFile(): VeloqReplaceFileModule | null {
  return requireOptionalNativeModule<VeloqReplaceFileModule>('VeloqReplaceFile');
}

/** The `VeloqImageCache` module: the image loader's disk cache, on both platforms. */
interface VeloqImageCacheModule {
  clearImageDiskCache(): void;
}

export function veloqImageCache(): VeloqImageCacheModule | null {
  return requireOptionalNativeModule<VeloqImageCacheModule>('VeloqImageCache');
}

/** The `VeloqPasswordSave` module: the platform's save-password prompt, on both platforms. */
interface VeloqPasswordSaveModule {
  savePasswordCredential(username: string, password: string): Promise<PasswordSaveResult>;
}

export function veloqPasswordSave(): VeloqPasswordSaveModule | null {
  return requireOptionalNativeModule<VeloqPasswordSaveModule>('VeloqPasswordSave');
}

/** The `VeloqPlatformKey` module: a sealed backup's platform key, on both platforms. */
export interface VeloqPlatformKeyModule {
  platformKeyAvailable(): Promise<boolean>;
  readPlatformKey(keyId: string): Promise<string | null>;
  writePlatformKey(keyId: string, valueHex: string): Promise<boolean>;
  deletePlatformKey(keyId: string): Promise<void>;
}

export function veloqPlatformKey(): VeloqPlatformKeyModule | null {
  return requireOptionalNativeModule<VeloqPlatformKeyModule>('VeloqPlatformKey');
}

/** The `VeloqAppStorageStats` module, Android only: the platform's figure for the app. */
interface VeloqAppStorageStatsModule {
  getAppStorageStats(): Promise<PlatformAppStorageStats>;
}

export function veloqAppStorageStats(): VeloqAppStorageStatsModule | null {
  return requireOptionalNativeModule<VeloqAppStorageStatsModule>('VeloqAppStorageStats');
}

/** The `VeloqGoogleDrive` module, Android only: the app data folder's authorisation. */
export interface VeloqGoogleDriveModule {
  authorizeGoogleDrive(interactive: boolean, account: string | null): Promise<string>;
  clearGoogleDriveToken(token: string): Promise<void>;
}

export function veloqGoogleDrive(): VeloqGoogleDriveModule | null {
  return requireOptionalNativeModule<VeloqGoogleDriveModule>('VeloqGoogleDrive');
}

/**
 * The `VeloqBackupFolder` module: the folder the athlete picked, held by a
 * bookmark on iOS, and given back on Android by releasing its grant.
 */
interface VeloqBackupFolderModule {
  bookmarkFolder(uri: string): string;
  openBookmarkedFolder(bookmark: string): BookmarkedResult & { uri: string };
  writeToBookmarkedFolder(
    bookmark: string,
    from: string,
    name: string,
    replace: boolean
  ): Promise<BookmarkedResult>;
  listBookmarkedFolder(
    bookmark: string
  ): Promise<BookmarkedResult & { files: { name: string; size: number }[] }>;
  readFromBookmarkedFolder(bookmark: string, name: string, to: string): Promise<BookmarkedResult>;
  deleteFromBookmarkedFolder(bookmark: string, name: string): Promise<BookmarkedResult>;
  isFolderUbiquitous(bookmark: string): Promise<BookmarkedResult & { ubiquitous: boolean }>;
  isFolderOnPhone(bookmark: string): Promise<BookmarkedResult & { onPhone: boolean }>;
  releaseFolderGrant(uri: string): void;
}

export function veloqBackupFolder(): VeloqBackupFolderModule | null {
  return requireOptionalNativeModule<VeloqBackupFolderModule>('VeloqBackupFolder');
}

/** The `VeloqSharedDocuments` module, Android only: the shared `Documents/Veloq`. */
interface VeloqSharedDocumentsModule {
  sharedDocumentsSupported(): boolean;
  writeSharedDocument(
    from: string,
    name: string,
    mimeType: string,
    replace: boolean
  ): Promise<string>;
  listSharedDocuments(): Promise<{ name: string; size: number }[]>;
  deleteSharedDocument(name: string): Promise<void>;
  readSharedDocument(name: string, to: string): Promise<void>;
}

export function veloqSharedDocuments(): VeloqSharedDocumentsModule | null {
  return requireOptionalNativeModule<VeloqSharedDocumentsModule>('VeloqSharedDocuments');
}

/** The `VeloqSaveDocument` module, Android only: a save to a place the athlete picks. */
interface VeloqSaveDocumentModule {
  saveDocument(
    from: string,
    name: string,
    mimeType: string,
    initialTree: string | null
  ): Promise<boolean>;
}

export function veloqSaveDocument(): VeloqSaveDocumentModule | null {
  return requireOptionalNativeModule<VeloqSaveDocumentModule>('VeloqSaveDocument');
}

/**
 * The `VeloqWatch` module, Android only: the link to a Garmin watch through Garmin Connect. The
 * strings are the ones `src/shared/native/garminWatch.ts` reads, which narrows them.
 */
interface VeloqWatchModule {
  state(): string;
  status(): { state: string; reason: string | null; knownWatches: string[] };
  start(
    appId: string,
    notificationTitle: string,
    /** The lift the service's notification opens and ends, with the label of its Finish button. */
    liftSession?: number,
    finishLabel?: string
  ): { state: string; heldLocked: boolean };
  /** Ask for one `onRetry` event after `delayMs`, run by the link's own thread. Replaces any earlier. */
  askRetry(delayMs: number): void;
  cancelRetry(): void;
  /** Releases the lift's and the page's holds. A section sync's hold keeps the link open. */
  stop(): void;
  /** The watch page's hold: opens the link with no foreground service. `stop` releases it. */
  probe(appId: string): string;
  info(appIds: string[]): Promise<{
    watchName: string | null;
    installed: Record<string, boolean>;
    versions?: Record<string, number | null>;
    /** The ids the watch never answered, so their `installed` entry is a miss, not a fact. */
    unknown?: string[];
  }>;
  openStore(appId: string): boolean;
  send(message: Record<string, unknown>): Promise<string>;
  /** A section sync's hold, with no foreground service. `releaseSync` releases it, `stop` does not. */
  holdSync(appId: string): string;
  releaseSync(): void;
  /** A section batch, behind every lift message and never while a lift holds the link. */
  sendSync(message: Record<string, unknown>): Promise<string>;
  /** Asks for the section sync that runs with Veloq closed. */
  askBackgroundSync(): void;
  addListener(
    name: 'onMessage' | 'onState' | 'onRetry',
    listener: (event: {
      message?: Record<string, unknown>;
      state?: string;
      reason?: string | null;
      knownWatches?: string[];
    }) => void
  ): { remove(): void };
}

export function veloqWatch(): VeloqWatchModule | null {
  return requireOptionalNativeModule<VeloqWatchModule>('VeloqWatch');
}
