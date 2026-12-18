/**
 * The account wipe: emptying the library and everything kept beside it that
 * names its athlete, and the sign-out paths that take part of it.
 */

// Use legacy API for SDK 54 compatibility (new API uses File/Directory classes)
import * as FileSystem from 'expo-file-system/legacy';

import { forgetImportFolder } from '@/shared/native/importFolder';
import { debug } from '@/shared/debug/debug';
import { getEngine, getRouteDbPath } from '@/shared/native/engine';
import { clearTerrainPreviews } from '@/features/maps/lib/storage/terrainPreviewCache';
import { clearCrashLog } from '@/shared/debug/crashLog';
import {
  forgetDemoLibraryMirror,
  forgetLibraryIdMirror,
  forgetStoredActivityCount,
} from './libraryMirror';
import { deleteRecordTemporaries, platformRecordUri } from './platformRecord';
import { basemapStore } from '@/shared/native/basemapStore';
import { clearImageDiskCache } from '@/shared/native/imageDiskCache';
import { deleteCachedAthleteFiles } from './cacheFiles';
import { LEGACY_LIBRARY_KEYS } from './migrateSettingsToSqlite';
import { removeSetting } from './settingsStorage';
import { forgetInsightFingerprint } from '@/features/insights/lib/insightFingerprint';

const log = debug.create('GpsStorage');

// =============================================================================
// Cache files owned by the account wipe below
// =============================================================================

const CACHE_DIR = `${FileSystem.documentDirectory}bounds_cache/`;
const BOUNDS_CACHE_FILE = `${CACHE_DIR}bounds.json`;
const ROUTE_NAMES_FILE = `${CACHE_DIR}route_names.json`;

export async function clearBoundsCache(): Promise<void> {
  try {
    const info = await FileSystem.getInfoAsync(BOUNDS_CACHE_FILE);
    if (info.exists) {
      await FileSystem.deleteAsync(BOUNDS_CACHE_FILE, { idempotent: true });
      log.log('Cleared bounds cache');
    }
  } catch {
    // Best effort
  }
}

// =============================================================================
// Comprehensive Cache Clearing (for auth transitions)
// =============================================================================

/**
 * Lightweight cleanup for the "Sign out (keep data)" path.
 *
 * Drops the previous session, which is the persisted TanStack Query blob and
 * the in-memory cache, and nothing else. Activities, GPS tracks, sections and
 * bounds stay, and so do the athlete profile and the sport settings: they are
 * the same athlete's, they can only be refilled by a sync, and a sign-out
 * offline would otherwise cost the photo, the name and every sport setting
 * until the radio came back. The destructive path is `clearAccountData`, which
 * is what a different athlete on the phone takes.
 *
 * Nothing draws them while signed out. `useAthlete` reads only while there is
 * a credential, so the previous athlete cannot appear on the login screen.
 */
export async function clearAuthOnly(queryClient: { clear: () => void }): Promise<void> {
  queryClient.clear();

  log.log('Cleared the session cache, keeping the athlete profile');
}

/**
 * The engine's share of the wipe. A closed engine is opened on the database to
 * wipe it, which cannot work when there is no database: a cleared install has
 * nothing to wipe, and failing there refused demo entry for a library that was
 * never there. A database that exists and cannot be wiped still rejects.
 */
export async function wipeEngineLibrary(
  engine: { ready: boolean; clear: (openIfClosed?: string) => Promise<void> },
  dbPath: string | null
): Promise<void> {
  if (engine.ready === false && dbPath) {
    const info = await FileSystem.getInfoAsync(`file://${dbPath}`);
    if (!info.exists) return;
  }
  await engine.clear(dbPath ?? undefined);
}

/**
 * Empty the Rust basemap tile store, whose pinned ground maps the athlete's
 * activity bounds. The store's own clear keeps the directory and the
 * excluded-from-backup attribute on it. When the store was never opened, a
 * launch whose `setPath` failed, there is no handle to clear, so the directory
 * goes instead.
 */
async function clearBasemapTiles(): Promise<void> {
  try {
    await basemapStore().clearTiles();
  } catch {
    const documents = FileSystem.documentDirectory;
    if (documents) {
      await FileSystem.deleteAsync(`${documents}basemap-tiles`, {
        idempotent: true,
      });
    }
  }
}

/**
 * Empty the library and everything kept beside it that names its athlete.
 *
 * The one wipe every path takes when a library goes: Delete library,
 * Clear & Sync when another athlete signs in, and the launch wipe of another
 * athlete's empty library. Whatever is added beside the library is deleted
 * here, so no path can leave it behind. What the athlete is told it deletes
 * is `WIPE_INVENTORY`, which changes with any kind of their data added here.
 *
 * Clears:
 * - Rust engine cache including athlete_profile + sport_settings, the record
 *   restore state, and the heatmap tiles whether or not the heatmap is on
 *   (engine.clear())
 * - The decisions zip, which names the athlete and every decision, and which
 *   the device backup would carry to the next phone, and the temporary file or
 *   conversion copy the engine leaves beside it when killed before the rename
 * - Every backup file: the local backups and old database copies, which the
 *   login screen offers to whoever opens an empty library, the restore
 *   copies in the cache, and a backup held on the login screen for the next
 *   sign-in
 * - A record export still writing when its foreground wait ran out, which
 *   would otherwise be offered to the next athlete when the write ends
 * - The derived-data clear's rollback copy of the library, which a clear
 *   killed part way leaves beside the database
 * - The quarantined copy of a database that would not open, which launch
 *   keeps beside the new one for the salvage
 * - Every athlete file in the cache: the share sheet's copies (backups,
 *   activity exports, GPX, crash logs), notification route pictures, the
 *   document picker's import copies and the restore copies
 * - Every notification in the tray and the schedule, which carry ride names,
 *   PRs and route pictures and would open in the next athlete's library
 * - The backup carrier: WebDAV server and password, backend, toggle, last run
 *   and last failure, so the next athlete's records never go to this one's
 *   server
 * - A key queued offline, and the notification consent and preferences, with
 *   the push token unregistered first so no turned-off toggle leaves it on the
 *   server
 * - FileSystem GPS tracks, bounds, route names, terrain previews
 * - The home-screen widget's snapshot, which carries the latest ride with its
 *   route outline and the athlete's wellness, and the launcher shortcuts
 * - The mirrored athlete id and activity count
 * - The insight fingerprint, whose constant ids would otherwise hide the next
 *   athlete's own cards from them
 * - Everything kept by activity id outside the library: camera and map
 *   overrides, the dismissed track notice, the pending preview list, the
 *   background task's run log and push times, the section and route id keys an
 *   older build left, and the activity pushes still queued on Android, with
 *   each store's memory emptied so its next write cannot put them back
 * - The last map position, heart rate zones set by hand and paired sensors,
 *   with the sensors disconnected and each store's memory emptied
 * - The Garmin key, from the keychain and the engine, and the connector's
 *   choices, so the next athlete does not read this one's rides
 * - The crash log and the engine's panic log, whose messages can name a ride,
 *   and the scopes the previous account granted
 * - The heatmap builds before 0.3.0 drew into Documents
 *
 * Rejects when the engine wipe fails, so a caller never reports a library gone
 * that is still there.
 */
export async function wipeLibrary(): Promise<void> {
  // Note: cannot delete the database file - Rust PERSISTENT_ENGINE global holds
  // the connection and VeloqEngine.create() skips re-init if the global is Some.
  //
  // The login screen runs with the engine closed, and both Try Demo and a
  // sign-in to another account wipe from there, so the path goes with the
  // request: a closed handle opens the real database rather than skipping the
  // wipe the athlete has just accepted.
  const engine = getEngine();
  const dbPath = getRouteDbPath();
  // Before the wipe names nothing, so the library the athlete signs in to next
  // cannot be read as the one an older build's ownerless data was left beside.
  const { settleOwnerlessAdoptions } =
    require('@/features/recording') as typeof import('@/features/recording');
  try {
    await settleOwnerlessAdoptions();
  } catch (error) {
    log.warn('The wipe could not settle the ownerless adoptions:', error);
    throw error;
  }
  if (engine) {
    try {
      await wipeEngineLibrary(engine, dbPath);
    } catch (error) {
      log.warn('The wipe could not clear the engine:', error);
      throw error;
    }
  }

  const { settingsWipeSteps, dismissSettingsNotifications, settingsAfterEngineSteps } =
    require('@/features/settings/lib/forgetLocalState') as typeof import('@/features/settings/lib/forgetLocalState');
  const { clearPendingApiKey } = require('@/features/auth/lib/pendingSignIn');
  const { releasePushRegistration, useAuthStore } = require('@/shared/app/AuthStore');
  const { resetWidgetSnapshot } = require('@/features/home/lib/widgetBridge');
  const { forgetMapCameraState } = require('@/features/maps/lib/storage/mapCameraState');
  const { forgetKnownSensors } = require('@/features/sensors/store');
  const { disconnectAllSensors } = require('@/features/sensors/lib/sensorManager');
  const { forgetCameraOverrides } = require('@/features/maps/lib/storage/terrainCameraOverrides');
  const { forgetTrackFetchDismissal } = require('@/features/routes/lib/trackFetchNotice');
  const { clearTaskRuns } = require('@/features/insights/lib/taskRunLog');
  const { cancelQueuedActivityPushes } = require('@/features/insights/lib/activityPushJobs');
  const { useUploadPermissionStore } =
    require('@/features/recording') as typeof import('@/features/recording');
  const { appleHealthAnchorStore } = require('@/features/health/lib/appleHealthAnchor');
  const { appleWellnessStore } = require('@/features/health/lib/appleHealthWellnessState');
  const { forgetHealthConnectSyncState } = require('@/features/health/lib/healthConnectSyncState');

  const platformRecords = [platformRecordUri(), platformRecordUri(true)];
  // Where the database is now, and Documents, where every build before the App
  // Group move kept it and so wrote its rollback and quarantined copies.
  const documents = FileSystem.documentDirectory?.replace(/^file:\/\//, '');
  const snapshotBeside = new Set([dbPath, documents ? `${documents}routes.db` : null]);
  // The library is gone by now, so a step that fails is logged and the rest
  // still run: a rejection here would report a wipe that already happened as
  // failed and skip the steps after it.
  await settleWipeSteps([
    () => clearBoundsCache(),
    () => FileSystem.deleteAsync(ROUTE_NAMES_FILE, { idempotent: true }),
    ...platformRecords.map(
      (uri) => () => (uri ? FileSystem.deleteAsync(uri, { idempotent: true }) : undefined)
    ),
    () => deleteRecordTemporaries(),
    ...settingsWipeSteps([...snapshotBeside].filter((path): path is string => !!path)),
    () => clearTerrainPreviews(),
    () => clearBasemapTiles(),
    () => forgetCameraOverrides(),
    () => forgetMapCameraState(),
    () =>
      Promise.resolve()
        .then(() => disconnectAllSensors())
        .catch(() => {})
        .then(() => forgetKnownSensors()),
    () => forgetTrackFetchDismissal(),
    () => clearTaskRuns(),
    () => clearCrashLog(),
    ...LEGACY_LIBRARY_KEYS.map((key) => () => removeSetting(key)),
    () => forgetDemoLibraryMirror(),
    () => forgetStoredActivityCount(),
    () => forgetLibraryIdMirror(),
    () => forgetInsightFingerprint(),
    () => deleteCachedAthleteFiles(),
    () => clearPendingApiKey(),
    () => appleHealthAnchorStore.clear(),
    () => appleWellnessStore.clear(),
    () => forgetHealthConnectSyncState(),
    () => releasePushRegistration(),
  ]);
  const { useInsightsStore } = require('@/features/insights/store');
  const { useUnitPreference } = require('@/shared/app/UnitPreferenceStore');
  // One at a time and in this order, each still run when the one before fails.
  for (const step of [
    // Once the token is released, so no push for this athlete lands after it.
    async () => {
      await cancelQueuedActivityPushes();
    },
    () => clearImageDiskCache(),
    () => dismissSettingsNotifications(),
    // After the engine wipe, so no refresh can write the previous library back
    // once the snapshot is gone.
    () => resetWidgetSnapshot(),
    // After the engine wipe, whose re-opened handle the backup carrier's settings go through.
    ...settingsAfterEngineSteps(),
    // The engine's wipe keeps its settings, so the folder the last athlete imported from stays.
    () => forgetImportFolder(),
    () => {
      useUploadPermissionStore.getState().reset();
      // The launch's Clear & Sync wipes for an athlete already signed in, and
      // no sign-in follows to answer the scope, so the store is loaded with no
      // answer and the screens ask for it rather than wait for ever.
      if (useAuthStore.getState().authMethod) useUploadPermissionStore.setState({ isLoaded: true });
    },
    () => useInsightsStore.getState().reset(),
    // The demo profile carries neither preference, so nothing would replace
    // the previous athlete's.
    () => useUnitPreference.getState().reset(),
  ]) {
    await settleWipeSteps([step]);
  }
}

/**
 * Run the cleanup steps that follow the engine wipe side by side, logging each
 * one that throws or rejects rather than failing the wipe.
 */
async function settleWipeSteps(steps: (() => unknown)[]): Promise<void> {
  const results = await Promise.allSettled(steps.map((step) => Promise.resolve().then(step)));
  for (const result of results) {
    if (result.status === 'rejected') log.warn('A wipe cleanup step failed:', result.reason);
  }
}

/**
 * Full account-data wipe.
 *
 * Used for: explicit "Sign out and clear data", account-change confirmation
 * during login, and demo entry when leftover real-account data is detected.
 *
 * Clears:
 * - TanStack Query in-memory cache (via passed queryClient)
 * - The library, every file beside it and the backup carrier (`wipeLibrary`)
 *
 * Does NOT clear:
 * - AuthStore (caller handles this)
 * - SyncDateRangeStore (caller may want to reset separately)
 */
export async function clearAccountData(queryClient: {
  clear: () => void;
  invalidateQueries?: () => Promise<void>;
}): Promise<void> {
  queryClient.clear();

  await wipeLibrary();
  // The wipe takes seconds, and a screen mounted meanwhile reads the profile it
  // is about to delete and caches it for good, so what is cached is marked
  // stale once the rows are gone and what is mounted reads again.
  await queryClient.invalidateQueries?.();

  log.log('Cleared all app caches');
}

/**
 * Demo-mode cleanup.
 *
 * Used for: leaving demo mode via the "Tap to sign in" banner. The engine
 * only ever holds one identity at a time, so when this fires the engine
 * state IS the demo data - a full clearAccountData wipe is correct. The
 * dedicated alias documents intent at the call site and lets us swap in
 * a more selective implementation later if the engine ever supports
 * multi-account state.
 */
export async function clearDemoData(queryClient: { clear: () => void }): Promise<void> {
  await clearAccountData(queryClient);
}
