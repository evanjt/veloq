import { registerFeatureHooks } from '@/composition/featureHooks';
import { initialiseSportPreference } from '@/features/fitness/stores';
import { initialiseDashboardPreferences } from '@/features/settings/stores/summaryCardPreferences';
import { initialiseInsightsStore } from '@/features/insights/store';
import {
  handOverGroundTemplates,
  initialiseHeatmapPreference,
  initialiseTileCacheSettings,
  registerSatelliteComposites,
} from '@/features/maps';
import {
  initialiseRecordingPreferences,
  initialiseUploadPermission,
} from '@/features/recording/light';
import { initialiseRouteSettings } from '@/features/routes/stores/RouteSettingsStore';
import { initialiseDebugStore } from '@/features/settings/stores/DebugStore';
import { initialiseNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { initialiseNotificationPrompt } from '@/features/settings/stores/NotificationPromptStore';
import { initialiseWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { initialiseLanguage } from '@/shared/app/LanguageStore';
import { initialiseSupportStore } from '@/shared/app/SupportStore';
import { loadTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import { initialiseTheme } from '@/shared/app/ThemeProvider';
import { initialiseUnitPreference } from '@/shared/app/UnitPreferenceStore';
import * as FileSystem from 'expo-file-system/legacy';

import { basemapStore, settings } from 'veloqrs';

import { excludeExistingFromBackup, excludeFromBackup } from '@/shared/native/backupExclusion';
import { platformRecordUri } from '@/shared/storage/platformRecord';
import {
  TERRAIN_PREVIEW_DIR,
  discardLegacyTerrainPreviews,
} from '@/shared/storage/terrainPreviewRoot';
import {
  excludeAthleteFoldersFromDeviceBackup,
  sweepAgedAthleteFolders,
} from '@/shared/storage/athleteDataFolders';
import { openLibraryAsync, routeDbFilePaths } from '@/shared/storage/routeDbLocation';
import {
  getEngine,
  getRouteDbPath,
  isEngineReady,
  resolveRouteDbPath,
} from '@/shared/native/engine';
import { captureQuarantineReport } from '@/features/settings/lib/backup/quarantineReport';
import {
  excludeLocalBackupsFromDeviceBackup,
  moveOlderBackupsToSharedFolder,
} from '@/features/settings/lib/autobackup/backends/localBackend';
import { cleanUpRetiredBackupSettings } from '@/features/settings/lib/autobackup/autoBackup';
import { resumePausedRecordImport } from '@/features/settings/lib/backup/pausedImport';
import { sweepIdleBackupFiles } from '@/features/settings/lib/backup/backupCache';
import { migrateSettingsToSqlite } from '@/shared/storage/migrateSettingsToSqlite';
import { forgetLegacyAthleteIdMirror, forgetRetiredCaches } from '@/shared/storage/libraryMirror';
import { i18n, initialiseI18n } from '@/i18n';
import { afterSplash } from '@/shared/app/splash';
import { pushNotificationTemplates } from '@/i18n/notificationTemplates';
import { handExerciseLabels } from '@/i18n/exerciseLabels';
import type { StartupArea } from '@/shared/ui/StartupErrorBanner';
import { errorMessage } from '@/shared/format/errorMessage';
import { plainPath } from '@/shared/native/plainPath';

/** A `launch:` mark survives a release build, so a trace can split the JS window. */
function markLaunch(step: 'auth' | 'engine' | 'stores'): void {
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    performance.mark(`launch:${step}`);
  }
}

/**
 * Open the library before the stores read their settings, so every read is
 * one SQLite lookup instead of a round trip to AsyncStorage. A launch with no
 * credentials leaves the engine closed, as the login screen expects. Failure
 * is left to `AuthGate`, which retries and raises the banner. A library with an
 * upgrade to run is waited for here, off the JavaScript thread, so the stores
 * below never read an engine that is still migrating.
 */
async function openEngine(): Promise<void> {
  if (!useAuthStore.getState().isAuthenticated) return;
  const engine = getEngine();
  const dbPath = getRouteDbPath();
  if (!engine || !dbPath) return;
  if (await openLibraryAsync(engine, dbPath)) captureQuarantineReport();
}

/**
 * Keep the library database and its journal files out of the device backup.
 *
 * Every launch, for a library already on disk with nobody signed in, which
 * `openLibrary` never opens. A library opened later is marked by `openLibrary`
 * itself. Only the files, not their directory: the widget snapshot and
 * the notification extension write beside them.
 */
function excludeDatabaseFromDeviceBackup(): void {
  const dbPath = getRouteDbPath();
  if (!dbPath) return;
  for (const file of routeDbFilePaths(dbPath)) {
    if (excludeExistingFromBackup(file) === false) {
      console.warn(`[launch] ${file} is not excluded from the device backup`);
    }
  }
}

/**
 * Keep the plain record zip out of the device backup.
 *
 * An earlier release wrote it into Documents on every run, and it stays there
 * until a sealed run replaces it. A backup run that is withheld, or has nothing
 * due, writes nothing and marks nothing, so the launch marks it on every start.
 * `excludeExistingFromBackup` marks only a file that is there, so a launch
 * without one makes no directory.
 */
function excludePlatformRecordFromDeviceBackup(): void {
  const record = platformRecordUri();
  if (!record) return;
  if (excludeExistingFromBackup(record) === false) {
    console.warn(`[launch] ${record} is not excluded from the device backup`);
  }
}

/**
 * Keep every folder that holds athlete data out of the device backup, signed
 * in or not. The list and the marking live in `athleteDataFolders`.
 */
function excludeAthleteFoldersFromBackup(): void {
  excludeAthleteFoldersFromDeviceBackup(getRouteDbPath());
}

/**
 * Hand the basemap tile store its directory.
 *
 * The documents directory, not the cache: a basemap tile is fetched from a
 * third party and cannot be redrawn from local data, so a purge costs the
 * athlete the offline map. Independent of the engine, which the store never
 * needs.
 */
function openBasemapStore(): void {
  const docDir = FileSystem.documentDirectory;
  if (!docDir) return;
  const plain = plainPath(docDir);
  const path = `${plain}basemap-tiles`;
  try {
    basemapStore().setPath(path);
  } catch (reason) {
    console.warn(
      '[launch] basemap tile store stayed closed:',
      errorMessage(reason, UNKNOWN_STARTUP_ERROR)
    );
    return;
  }
  // Before any map page is built, because the pre-seed runs off a sync and a
  // fresh install can sync and lose the radio without a map ever being opened.
  handOverGroundTemplates();
  // Before any style is resolved, so the engine can judge regional coverage on
  // the first read rather than after a satellite map has been opened.
  registerSatelliteComposites();
  // Every launch, not once: the store creates the directory on first use and
  // a cache clear makes a new one, and the attribute lives on the directory.
  if (excludeFromBackup(path) === false) {
    console.warn('[launch] basemap tile tree is not excluded from the device backup');
  }
}

/**
 * Keep the terrain previews out of the device backup, and clear the root they
 * used to live under.
 *
 * Every launch, because the attribute lives on the directory and one made by an
 * earlier build never asked for it. The cache asks again whenever it makes the
 * directory itself, after a clear. The previews redraw from local data, so an
 * iCloud backup carrying 150 JPEGs of them is pure cost.
 */
function openTerrainPreviews(): void {
  const plain = plainPath(TERRAIN_PREVIEW_DIR);
  if (excludeFromBackup(plain) === false) {
    console.warn('[launch] terrain previews are not excluded from the device backup');
  }
  // Fire and forget: a directory a previous build filled is not something the
  // first screen waits on.
  void discardLegacyTerrainPreviews();
}

/**
 * Finish a record import a storage failure or a killed process paused. After
 * the stores, which it reloads once the import lands, and not awaited: the
 * first screen does not wait on it, and one that cannot land yet stays paused
 * behind Try again in backup settings.
 */
function resumePausedImport(): void {
  resumePausedRecordImport().catch((reason) => {
    console.warn(
      '[launch] paused record import stays paused:',
      errorMessage(reason, UNKNOWN_STARTUP_ERROR)
    );
  });
}

/**
 * Hand the engine its translated route and section words before the first
 * screen mounts, so the launch read after the identity check is not what
 * changes the names the screens already drew.
 */
function setEngineNameWords(): void {
  if (!isEngineReady()) return;
  settings.setNameTranslations(i18n.t('routes.routeWord'), i18n.t('routes.sectionWord'));
}

const UNKNOWN_STARTUP_ERROR = 'Unknown startup error';

/**
 * The store initialisers the first screen reads, each under the area the
 * launch banner names when it rejects. A thunk, so a retry can run any of them
 * again.
 */
const STORE_INITIALISERS: readonly [StartupArea, () => Promise<unknown>][] = [
  [
    'language',
    () =>
      initialiseLanguage()
        .then(initialiseI18n)
        .then(setEngineNameWords)
        // The engine's English wording serves a push before this runs.
        .then(() => afterSplash(pushNotificationTemplates))
        .then(handExerciseLabels),
  ],
  ['preferences', initialiseTheme],
  ['preferences', initialiseSportPreference],
  ['preferences', initialiseUnitPreference],
  ['routes', initialiseRouteSettings],
  ['preferences', initialiseHeatmapPreference],
  ['preferences', initialiseDashboardPreferences],
  ['other', initialiseDebugStore],
  ['maps', initialiseTileCacheSettings],
  ['other', initialiseWhatsNewStore],
  ['insights', initialiseInsightsStore],
  ['recording', initialiseRecordingPreferences],
  ['recording', initialiseUploadPermission],
  ['notifications', initialiseNotificationPreferences],
  ['notifications', initialiseNotificationPrompt],
  ['other', initialiseSupportStore],
  ['other', loadTrackFetchNotice],
];

/**
 * The synchronous steps that run after the engine opens and before any store
 * is restored, each under the area the launch banner names when it throws. A
 * throw is recorded and the launch carries on, so the stores are still
 * restored, and a retry runs the step again.
 */
const PRE_STORE_STEPS: readonly [StartupArea, () => void][] = [
  ['other', excludeDatabaseFromDeviceBackup],
  ['other', excludePlatformRecordFromDeviceBackup],
  ['maps', openBasemapStore],
  ['maps', openTerrainPreviews],
  ['other', excludeAthleteFoldersFromBackup],
  ['other', cleanUpRetiredBackupSettings],
];

/** Run the pre-store steps in the given areas, and return the areas where one threw. */
function runPreStoreSteps(only: readonly StartupArea[] | null): StartupArea[] {
  const areas: StartupArea[] = [];
  for (const [area, step] of PRE_STORE_STEPS) {
    if (only !== null && !only.includes(area)) continue;
    try {
      step();
    } catch (reason) {
      console.warn(
        `[AppInit] ${area} pre-store step failed:`,
        errorMessage(reason, UNKNOWN_STARTUP_ERROR)
      );
      if (!areas.includes(area)) areas.push(area);
    }
  }
  return areas;
}

/** The areas of both lists, each once. */
function mergeAreas(...lists: (readonly StartupArea[] | null)[]): StartupArea[] | null {
  const merged = [...new Set(lists.flatMap((list) => list ?? []))];
  return merged.length === 0 ? null : merged;
}

/**
 * Run the store initialisers in the given areas, all at once, and resolve to
 * the areas whose initialiser rejected, each once and in launch order, or null
 * when all of them settled. The engine's message is logged and never returned:
 * it is English and in the engine's vocabulary, and the banner reads a
 * translated line per area.
 */
async function runStoreInitialisers(
  only: readonly StartupArea[] | null
): Promise<StartupArea[] | null> {
  const chosen = STORE_INITIALISERS.filter(([area]) => only === null || only.includes(area));
  // Each starts in launch order before any is awaited, as the launch always ran them.
  const results = await Promise.allSettled(
    chosen.map(([, initialise]) => {
      try {
        return initialise();
      } catch (reason) {
        return Promise.reject(reason);
      }
    })
  );
  const areas: StartupArea[] = [];
  results.forEach((result, index) => {
    if (result.status !== 'rejected') return;
    const area = chosen[index]?.[0];
    if (area === undefined) return;
    console.warn(
      `[AppInit] ${area} initialiser failed:`,
      errorMessage(result.reason, UNKNOWN_STARTUP_ERROR)
    );
    if (!areas.includes(area)) areas.push(area);
  });
  return areas.length === 0 ? null : areas;
}

let launching: Promise<StartupArea[] | null> | null = null;

/**
 * Begin the launch once per JS context, so it starts when the root module
 * loads and not after the first provider renders. The catch is attached here
 * so a rejection before the layout awaits it is never unhandled.
 */
export function startLaunch(): Promise<StartupArea[] | null> {
  launching ??= initialiseApp().catch((error: unknown): StartupArea[] => {
    console.warn('[AppInit] launch rejected:', error);
    return ['other'];
  });
  return launching;
}

/**
 * Restore every store the first screen reads. Resolves to the areas whose
 * initialiser rejected, or null when all of them settled.
 */
export async function initialiseApp(): Promise<StartupArea[] | null> {
  registerFeatureHooks();
  markLaunch('auth');
  await useAuthStore.getState().initialise();
  markLaunch('engine');
  // Before the engine, never after: the move is only a consistent snapshot of
  // the database and its journal while no connection is open.
  await resolveRouteDbPath();
  await openEngine();
  // A library kept without an intervals.icu credential opens as itself; its
  // sources, which only the open engine lists, say whether it is more.
  await useAuthStore.getState().settleWithLibrary();
  // The retired caches hold athlete data no current build reads, so they go on every launch.
  // The 0.4.x athlete id goes only with the engine open, since the login screen reads it
  // only while the library is closed.
  await forgetRetiredCaches();
  if (isEngineReady()) await forgetLegacyAthleteIdMirror();
  // Before any store or provider reads a preference: a store that finds its key
  // absent writes defaults and the repair then skips it, and the terrain override
  // cleanup must be what the map provider loads, or its next save writes the
  // uncleaned map back.
  await migrateSettingsToSqlite().catch((reason) => {
    console.warn(
      '[launch] settings migration failed:',
      errorMessage(reason, UNKNOWN_STARTUP_ERROR)
    );
  });
  const preStoreFailed = runPreStoreSteps(null);
  // Whether or not anyone is signed in: the backups outlive a sign-out.
  excludeLocalBackupsFromDeviceBackup();
  void moveOlderBackupsToSharedFolder().catch((reason) => {
    console.warn(
      '[launch] older backups not moved to the shared folder:',
      errorMessage(reason, UNKNOWN_STARTUP_ERROR)
    );
  });
  void sweepIdleBackupFiles().catch((reason) => {
    console.warn(
      '[launch] backup cache sweep failed:',
      errorMessage(reason, UNKNOWN_STARTUP_ERROR)
    );
  });
  void sweepAgedAthleteFolders().catch((reason) => {
    console.warn('[launch] aged folder sweep failed:', errorMessage(reason, UNKNOWN_STARTUP_ERROR));
  });
  markLaunch('stores');
  const failed = await runStoreInitialisers(null);
  resumePausedImport();
  return mergeAreas(preStoreFailed, failed);
}

/**
 * Run again every pre-store step and store initialiser in the areas the launch banner named, and
 * resolve to the areas that still fail, or null when all of them settled.
 */
export async function retryStartupAreas(
  areas: readonly StartupArea[]
): Promise<StartupArea[] | null> {
  const preStoreFailed = runPreStoreSteps(areas);
  return mergeAreas(preStoreFailed, await runStoreInitialisers(areas));
}
