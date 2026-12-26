import type { PairingAnswer, PairingAsk } from '@/features/settings/components/PairingAskSheet';
import type {
  RecoveryKeySheetInput,
  RecoveryKeySheetResult,
} from '@/features/settings/lib/backup/recoveryKeySheet';
import type { TileCacheBudgetSheetInput } from '@/features/settings/lib/tileCacheBudgetSheet';
import type { ExportForm } from '@/features/settings/lib/backup/backup';

export { MapPreferencesProvider, useMapPreferences } from './stores/MapPreferencesContext';
export type { ActivityCameraState } from './stores/MapPreferencesContext';
export {
  useDashboardPreferences,
  initialiseDashboardPreferences,
  stepSummaryCardPeriod,
  shownSupportingMetrics,
  type MetricId,
} from './stores/summaryCardPreferences';
export { setBackfillCapLifted, downloadEveryOriginalNow } from './lib/backfillCap';
export { useNotificationPreferences } from './stores/NotificationPreferencesStore';
export { HeldKeyCard } from './components/HeldKeyWaiting';
export { RestoreOfferCard } from './components/RestoreOfferCard';
export { RestoredPacksCard } from './hooks/useRestoredPacks';
export type { RecoveryKeySheetInput } from './lib/backup/recoveryKeySheet';
export { RecoveryKeyScreen } from './components/RecoveryKeyScreen';
export { WhatsNewCard } from './components/WhatsNewCard';
export { OFFER_PREVIEWS, OfferPreview, type PreviewableOffer } from './components/OfferPreview';
export { TourOfferCard } from './components/TourOfferCard';
export { GarminOfferCard } from './components/GarminOfferCard';
export { NotificationsCard } from './components/NotificationsCard';
export { SectionsChangedCard } from './components/SectionsChangedCard';
export { useDaysOfUse } from './hooks/useLaunchSurfaces';
export { useFeedAsk, useSupportEligible, useTourOnDemand } from './hooks/useFeedAsk';
export { useGarminOffer } from './hooks/useGarminOffer';
export { RestoreChooser } from './components/RestoreChooser';
export { captureQuarantineReport, warnWhenLibraryReplaced } from './lib/backup/quarantineReport';
export { cleanUpRetiredBackupSettings } from './lib/autobackup/autoBackup';
export { startBackupKeyReminder } from './lib/autobackup/backupKeyReminder';
export { startPlanReminder } from './lib/planReminder/planReminder';
export {
  excludeLocalBackupsFromDeviceBackup,
  moveOlderBackupsToSharedFolder,
} from './lib/autobackup/backends/localBackend';
export { applyOpenedFile, receiveOpenedFile, startsFilesLibrary } from './lib/backup/openedBackup';
export { runLaunchRestores } from './lib/backup/launchRestore';
export { resumeImportAtLaunch } from './lib/importResume';
export {
  useBackupRowDate,
  useAutoBackupEnabled,
  useBackupPausedForKey,
} from './hooks/useLastBackupTimestamp';
export { resumeRecordImport, type ExportForm } from './lib/backup/backup';
export { resumePausedRecordImport } from './lib/backup/pausedImport';
export { ExportFormSheet } from './components/ExportFormSheet';
export { WebdavSheet } from './components/WebdavSheet';
export { ExportPrivacyRow } from './components/ExportPrivacyRow';
export { PairingAskSheet, type PairingAnswer, type PairingAsk } from './components/PairingAskSheet';
export { sweepIdleBackupFiles } from './lib/backup/backupCache';
export { settingsStyles } from './components/settingsStyles';
export { SettingsCard, SettingsNotice } from './components/SettingsCard';
export { SettingsScreen } from './components/SettingsScreen';
export { AppLockSection } from './components/AppLockSection';
export { mapsHubSubtitle } from './lib/mapOverrides';
export { accountSubtitle } from './lib/accountSubtitle';
export { ExperimentalFeatures } from './components/ExperimentalFeatures';
export { ExperimentalOnly } from './components/ExperimentalOnly';
export { GarminAccountOnly } from './components/GarminAccountOnly';
export { useDebugStore, initialiseDebugStore } from './stores/DebugStore';
export { developerLinksOpen, developmentBuild } from './lib/developerLinks';
export { devSourcesAction, runDevSourcesAction } from './lib/devSources';
export type { SectionRowStyle } from './lib/sectionRowStyles';
export { useExperimental, useGarminAccountShown, useSurfaceShown } from './lib/experimental';
export {
  getNotificationPreferences,
  initialiseNotificationPreferences,
} from './stores/NotificationPreferencesStore';
export { initialiseNotificationPrompt } from './stores/NotificationPromptStore';
export {
  initialiseWhatsNewStore,
  overrideDaysOfUse,
  overrideSessionAsk,
} from './stores/WhatsNewStore';
export { onAppForeground, initWebdavConfig } from './lib/autobackup';
export {
  refreshPushTokenRegistration,
  registerPushToken,
} from './lib/notifications/pushTokenRegistration';
export {
  reconcilePushRegistrationOnLaunch,
  reconcilePushRegistrationOnForeground,
} from './lib/notifications/reconcilePushRegistration';
export { withDatabaseSnapshot } from './lib/clearSnapshot';
export { useGpxExport, useImportDatabaseBackup } from './hooks/exportIndex';
export { GarminAllowPrompt } from './components/GarminAllowPrompt';
export { WhatsNewModal, TourReturnPill } from './components/whatsNew';
export {
  ActivityHistoryRow,
  BackgroundJobsActivityBar,
  BackgroundJobPage,
  JobErrorActivities,
  JobLeftAloneActivities,
  JobRunDetail,
  LibraryLog,
  BackgroundJobsHeaderItem,
  useBackgroundJobsMapMark,
  BackupHistoryScreen,
  BackupDestinations,
  BackupExport,
  BackupRestore,
  BackupSummary,
  DataAttribution,
  DataCacheSection,
  AccountConnectionsSection,
  SourcesList,
  SourceDetail,
  AddSourceSheet,
  WellnessConnectorOrder,
  DisplaySettings,
  EditScreensRow,
  DebugScreen,
  DeveloperSection,
  FooterSection,
  MapsSection,
  MapOverridesSection,
  MapOverrideChoices,
  ExploreMapStyleChoices,
  NotificationSection,
  NotificationFasterPage,
  PlanSettingsPage,
  NotificationRecordsPage,
  NotificationMilestonesPage,
  NotificationKindLink,
  InsightCategoryPage,
  ProfileAccountSection,
  LibraryActionsSection,
  DemoLeaveSection,
  OfflineRow,
  RecordingPermissionSection,
  SummaryCardSection,
  SupportSection,
  SyncRangePanel,
} from './components';
export {
  initialiseNotifications,
  setupNotificationReceivedHandler,
  setupNotificationResponseHandler,
  handleInitialNotificationResponse,
  presentActivityNotification,
  dismissLinkWakeNotifications,
} from './lib/notifications/notificationService';
export { GarminConnector } from './components/GarminConnector';
export { GarminWatchPage, refreshWatchPage } from './components/GarminWatchPage';
export { WatchImportPage, WatchImportView } from './components/WatchImportPage';
export { useWatchCableNotice } from './lib/notifications/watchCableNotice';
export { usePlanExchangeNotices } from './lib/notifications/planExchangeNotice';
export { GARMIN_KEY_PAGE, connectGarminKey, restoreGarminKey } from './lib/garmin/garminConnector';
export {
  getWatchSectionSync,
  subscribeWatchSectionSync,
  syncSectionsToWatch,
  type WatchSectionSyncPhase,
  type WatchSectionSyncView,
} from './lib/garmin/watchSectionSync';
export { useAccountScreen } from './hooks/useAccountScreen';
export { LinkedDevices } from './components/LinkedDevices';
export { LinkedDeviceScreen } from './components/LinkedDeviceScreen';
export { RemoteLinkBanner } from './components/RemoteLinkBanner';
export { RemoteLinkHeaderItem } from './components/RemoteLinkHeaderItem';
export { RemoteLinkSheet } from './components/RemoteLinkSheet';
export { remoteLink } from './lib/deviceLink/remoteLinkSession';
export { AthleteThresholds } from './components/AthleteThresholds';
export { ThresholdChanges } from './components/ThresholdChanges';
export { ImportCollection } from './components/ImportCollection';
export { ImportEntries, type EntryFilter } from './components/ImportEntries';
export { importReasonFromToken } from './lib/importReasons';
export type { TileCacheBudgetSheetInput } from './lib/tileCacheBudgetSheet';
export { LicensesScreen } from './components/LicensesScreen';
export { useAppStorageBytes } from './hooks/useAppStorageBytes';
export { AccountInitials } from './components/AccountInitials';
export { CrashLogSheet } from './components/CrashLogSheet';
export { useCrashLog } from './hooks/useCrashLog';
export { AccountScreen } from './components/AccountScreen';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/export-form': { input: { keySaved: boolean }; result: ExportForm };
    'sheets/pairing-ask': { input: PairingAsk; result: PairingAnswer };
    'sheets/recovery-key': { input: RecoveryKeySheetInput; result: RecoveryKeySheetResult };
    'sheets/tile-cache-budget': { input: TileCacheBudgetSheetInput; result: number };
  }
}
export { useLinkedSettingsFollowEngine } from './hooks/useLinkedSettingsFollowEngine';
export { useLinkNoticesFollowEngine } from './hooks/useLinkNoticesFollowEngine';
