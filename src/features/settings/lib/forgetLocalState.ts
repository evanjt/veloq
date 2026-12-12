/**
 * What the library wipe forgets of the settings feature: its backup files and
 * keys, held and opened imports, set-aside database copies, dismissals,
 * notification state and the Garmin connection. The wipe in shared storage
 * requires this module lazily and runs the steps in its own two phases, so it
 * knows none of the settings modules behind them.
 */

/**
 * The steps that run side by side once the engine is wiped, each logged and
 * none failing the others. `databasePaths` are the places a database or its
 * set-aside copies may sit.
 */
export function settingsWipeSteps(databasePaths: readonly string[]): (() => unknown)[] {
  const { forgetPendingRecordExport } = require('@/features/settings/lib/backup/backup');
  const { clearWebdavConfig } = require('@/features/settings/lib/autobackup/webdavConfig');
  const { backupKey } = require('@/features/settings/lib/backup/backupKey');
  const { deleteBackupFiles } = require('@/features/settings/lib/autobackup/backends/localBackend');
  const { deleteStagedRidePacks } = require('@/features/settings/lib/autobackup/ridePacks');
  const { discardHeldImport } = require('@/features/settings/lib/heldImport');
  const { deleteOpenedActivityFiles } = require('@/features/settings/lib/backup/openedBackup');
  const { deleteClearSnapshot } = require('@/features/settings/lib/clearSnapshot');
  const {
    deleteSetAsideCopies,
    deletePanicLog,
  } = require('@/features/settings/lib/backup/databaseSidecars');
  const { forgetSectionsChangedDismissal } = require('@/features/settings/stores/WhatsNewStore');
  const {
    forgetActivityMapOverrides,
  } = require('@/features/settings/stores/MapPreferencesContext');
  const { disconnectGarmin } = require('@/features/settings/lib/garmin/garminConnector');

  forgetPendingRecordExport();
  return [
    ...databasePaths.flatMap((path) => [
      () => deleteClearSnapshot(path),
      () => deleteSetAsideCopies(path),
      () => deletePanicLog(path),
    ]),
    () => forgetActivityMapOverrides(),
    () => forgetSectionsChangedDismissal(),
    () => deleteBackupFiles(),
    () => deleteStagedRidePacks(),
    () => discardHeldImport(),
    () => deleteOpenedActivityFiles(),
    () => clearWebdavConfig(),
    () => backupKey.removeBackupKey(),
    () => disconnectGarmin(),
  ];
}

/** Clears the notification tray, which the wipe does after the image cache. */
export function dismissSettingsNotifications(): unknown {
  const {
    dismissAllNotifications,
  } = require('@/features/settings/lib/notifications/notificationService');
  return dismissAllNotifications();
}

/**
 * The steps that run one at a time after the engine's wipe, whose re-opened
 * handle the backup carrier's settings go through.
 */
export function settingsAfterEngineSteps(): (() => unknown)[] {
  const { forgetBackupCarrier } = require('@/features/settings/lib/autobackup/autoBackup');
  const {
    useNotificationPreferences,
  } = require('@/features/settings/stores/NotificationPreferencesStore');
  const { useNotificationPrompt } = require('@/features/settings/stores/NotificationPromptStore');
  return [
    () => forgetBackupCarrier(),
    () => useNotificationPreferences.getState().reset(),
    () => useNotificationPrompt.getState().reset(),
  ];
}
