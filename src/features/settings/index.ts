import type { PairingAnswer, PairingAsk } from '@/features/settings/components/PairingAskSheet';
import type {
  RecoveryKeySheetInput,
  RecoveryKeySheetResult,
} from '@/features/settings/lib/backup/recoveryKeySheet';
import type { ThresholdEditorInput } from '@/features/settings/lib/thresholdEditor';
import type { TileCacheBudgetSheetInput } from '@/features/settings/lib/tileCacheBudgetSheet';
import type { ExportForm } from '@/features/settings/lib/backup/backup';

export { MapPreferencesProvider, useMapPreferences } from './stores/MapPreferencesContext';
export type { ActivityCameraState } from './stores/MapPreferencesContext';
export {
  useDashboardPreferences,
  initialiseDashboardPreferences,
  shownSupportingMetrics,
  type MetricId,
} from './stores/summaryCardPreferences';
export { setBackfillCapLifted, downloadEveryOriginalNow } from './lib/backfillCap';
export { useNotificationPreferences } from './stores/NotificationPreferencesStore';
export { LibraryRebuiltNotice } from './components/LibraryRebuiltNotice';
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
export { useFeedAsk, useSupportEligible } from './hooks/useFeedAsk';
export { useGarminOffer } from './hooks/useGarminOffer';
export { RestoreChooser } from './components/RestoreChooser';
export { captureQuarantineReport } from './lib/backup/quarantineReport';
export { cleanUpRetiredBackupSettings } from './lib/autobackup/autoBackup';
export {
  excludeLocalBackupsFromDeviceBackup,
  moveOlderBackupsToSharedFolder,
} from './lib/autobackup/backends/localBackend';
export { applyOpenedFile, receiveOpenedFile } from './lib/backup/openedBackup';
export { runLaunchRestores } from './lib/backup/launchRestore';
export { resumeImportAtLaunch } from './lib/importResume';
export {
  useBackupRowDate,
  useAutoBackupEnabled,
  useBackupPausedForKey,
} from './hooks/useLastBackupTimestamp';
export { resumeRecordImport, type ExportForm } from './lib/backup/backup';
export { ExportFormSheet } from './components/ExportFormSheet';
export { WebdavSheet } from './components/WebdavSheet';
export { ExportPrivacyRow } from './components/ExportPrivacyRow';
export { PairingAskSheet, type PairingAnswer, type PairingAsk } from './components/PairingAskSheet';
export { sweepIdleBackupFiles } from './lib/backup/backupCache';
export { settingsStyles } from './components/settingsStyles';
export { SettingsCard } from './components/SettingsCard';
export { SettingsScreen } from './components/SettingsScreen';
export { AppLockSection } from './components/AppLockSection';
export { mapsHubSubtitle } from './lib/mapOverrides';
export { accountSubtitle } from './lib/accountSubtitle';
export { ExperimentalFeatures } from './components/ExperimentalFeatures';
export { ExperimentalOnly } from './components/ExperimentalOnly';
export { GarminAccountOnly } from './components/GarminAccountOnly';
export { useDebugStore, initialiseDebugStore } from './stores/DebugStore';
export { developerLinksOpen } from './lib/developerLinks';
export type { SectionRowStyle } from './lib/sectionRowStyles';
export { useExperimental, useGarminAccountShown } from './lib/experimental';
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
export { WhatsNewModal, TourReturnPill } from './components/whatsNew';
export {
  ActivityHistoryRow,
  BackgroundJobsActivityBar,
  BackgroundJobPage,
  JobErrorActivities,
  JobRunDetail,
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
  PurposeChooser,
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
export { GARMIN_KEY_PAGE, connectGarminKey, restoreGarminKey } from './lib/garmin/garminConnector';
export { useAccountScreen } from './hooks/useAccountScreen';
export { LinkedDevices } from './components/LinkedDevices';
export { LinkedDeviceScreen } from './components/LinkedDeviceScreen';
export { RemoteLinkBanner } from './components/RemoteLinkBanner';
export { RemoteLinkHeaderItem } from './components/RemoteLinkHeaderItem';
export { RemoteLinkSheet } from './components/RemoteLinkSheet';
export { remoteLink } from './lib/deviceLink/remoteLinkSession';
export { AthleteThresholds } from './components/AthleteThresholds';
export { ImportCollection } from './components/ImportCollection';
export { ImportEntries, type EntryFilter } from './components/ImportEntries';
export type { TileCacheBudgetSheetInput } from './lib/tileCacheBudgetSheet';
export { PURPOSES, writePurpose } from './lib/purposes';
export type { ThresholdEditorInput } from './lib/thresholdEditor';
export { LicensesScreen } from './components/LicensesScreen';
export { useAppStorageBytes } from './hooks/useAppStorageBytes';
export { AccountInitials } from './components/AccountInitials';
export { CrashLogSheet } from './components/CrashLogSheet';
export { useCrashLog } from './hooks/useCrashLog';
export { AccountScreen } from './components/AccountScreen';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/export-form': { input: null; result: ExportForm };
    'sheets/pairing-ask': { input: PairingAsk; result: PairingAnswer };
    'sheets/recovery-key': { input: RecoveryKeySheetInput; result: RecoveryKeySheetResult };
    'sheets/threshold-editor': { input: ThresholdEditorInput; result: void };
    'sheets/tile-cache-budget': { input: TileCacheBudgetSheetInput; result: number };
  }
}
