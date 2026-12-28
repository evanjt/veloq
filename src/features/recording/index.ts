import type { DataFieldType } from '@/features/recording/types';
import type {
  ActivityTypeSheetInput,
  FieldPickerSheetInput,
  PlanEntrySheetInput,
  RouteOverlaySheetInput,
  StrengthSetSheetInput,
} from '@/features/recording/lib/recordingSheetInputs';
import type { ActivityType } from '@/shared/native/sportTaxonomy.generated';
import type { PlanAnswer } from '@/features/recording/lib/planAnswer';
import type {
  StrengthBuildResult,
  StrengthBuildSheetInput,
} from '@/features/recording/screens/StrengthBuildSheet';

export { crashRideSource } from './lib/crashRideSource';
export {
  ActivityStatsCard,
  BatteryOptimisationNudge,
  ControlBar,
  DataFieldGrid,
  tileBorders,
  RecordScreen,
  ConnectedDataFieldGrid,
  GrantAccessButton,
  ManualEntry,
  MapCollapseControl,
  MapWaitingStrip,
  OutsideAppNotice,
  PendingUploadsCard,
  PermissionUpgradeBanner,
  RecordFAB,
  RecordingStatusChip,
  RecordingCloseButton,
  RecordingGate,
  MAP_OVERLAY_RIGHT_INSET,
  RecordingMap,
  RecordingReturnPill,
  WatchLiftOffer,
  RecordingTitle,
  ReviewMapHero,
  RpeSlider,
  SaveErrorBanner,
  StatusSlot,
  StrengthRecorder,
  TimerHeader,
  UnlockTrack,
  UploadPermissionNotice,
  UseApiKeyButton,
  WorkoutGuide,
} from './components';
export { styles } from './RecordingScreen.styles';
export {
  generatedActivityName,
  useActivityNameGeneration,
} from './hooks/useActivityNameGeneration';
export { restClock, restOptions } from './lib/strengthRest';
export { followLiveLiftOnWatch } from './lib/liftWatch';
export { readStepVibrate, writeStepVibrate } from './lib/stepCue';
export { useActivitySummary } from './hooks/useActivitySummary';
export type { ActivitySummary } from './hooks/useActivitySummary';
export { useAlwaysLocationPrompt } from './hooks/useAlwaysLocationPrompt';
export { useCanRecord } from './hooks/useCanRecord';
export { useEntryLocation } from './hooks/useEntryLocation';
export { useForgetAbandonedRouteChoice } from './hooks/useForgetAbandonedRouteChoice';
export { useGpsSessionEffect } from './hooks/useGpsSessionEffect';
export { useGpsWarningClearEffect } from './hooks/useGpsWarningClearEffect';
export { useInitRecordingEffect } from './hooks/useInitRecordingEffect';
export { useKmSplitBannerEffect } from './hooks/useKmSplitBannerEffect';
export { useLibrarySports } from './hooks/useLibrarySports';
export { useLapBanner } from './hooks/useLapBanner';
export { useLocationPermission } from './hooks/useLocationPermission';
export { useNearbyRouteOverlay } from './hooks/useNearbyRouteOverlay';
export { usePermissionUpgrade } from './hooks/usePermissionUpgrade';
export { useRecordingColumnLayout } from './hooks/useRecordingColumnLayout';
export {
  libraryIntervalsAccount,
  ownLibraryId,
  recordingOwnerId,
  useRecordingOwner,
} from './lib/recordingOwner';
export { TILE_COLUMNS, tileModeOf } from './lib/recordingColumnLayout';
export type {
  ActivityTypeSheetInput,
  FieldPickerSheetInput,
  PlanEntrySheetInput,
  RouteOverlaySheetInput,
} from './lib/recordingSheetInputs';
export { useRecordingHandlers } from './hooks/useRecordingHandlers';
export { useRecordingKeepAwake } from './hooks/useRecordingKeepAwake';
export { useRecordingLibrary, useVisibleRecording } from './hooks/useRecordingLibrary';
export { useRecordingLock } from './hooks/useRecordingLock';
export { useRecordingScreenColors } from './hooks/useRecordingScreenColors';
export { useRecordingScreenState } from './hooks/useRecordingScreenState';
export { useReviewDraft } from './hooks/useReviewDraft';
export { useReviewSave } from './hooks/useReviewSave';
export { useStatusPulseAnimation } from './hooks/useStatusPulseAnimation';
export { useSwitchToApiKey } from './hooks/useSwitchToApiKey';
export { useClock } from './hooks/useTimer';
export { useWriteAccessMissing } from './hooks/useWriteAccessMissing';
export { armSystemRecordingPath, canStartAfterScopeWarning } from './lib/armCountdown';
export { FAB_VISIBILITY_START, fabVisibility } from './lib/fabVisibility';
export type { FabVisibility } from './lib/fabVisibility';
export {
  heldRideStart,
  holdRecordingOnSignOut,
  resumeHeldRecordingForAthlete,
} from './lib/holdRecordingOnSignOut';
export { promptInterruptedRecording } from './lib/interruptedRecording';
export type { NearbyRouteView } from './lib/nearbyRouteView';
export {
  defaultEntrySport,
  entrySportChips,
  planEntryHref,
  plannedEntryRef,
  recordingEntryHref,
} from './lib/recordEntry';
export { locationServicesOffMessage } from './lib/locationServicesCopy';
export {
  ALL_DATA_FIELDS,
  MAX_DATA_FIELDS,
  fieldsForMode,
  groupDataFields,
  latestSportInMode,
  layoutCards,
  layoutKey,
} from './lib/dataFields';
export { useSuppliedMetrics } from './hooks/useSuppliedMetrics';
export { formatAutoPauseDelay } from './lib/autoPauseDelay';
export { CALORIES_ASSUMED_AGE, useCaloriesWeight } from './hooks/useCaloriesWeight';
export { recordingActions } from './lib/recordingActions';
export { movingSecondsAtIndex } from './lib/pausedTime';
export { uploadStatusTone } from './lib/uploadStatusTone';
export {
  getRecordingMode,
  parsePairedEventId,
  parseRecordingType,
  screenRecordingMode,
} from './lib/recordingModes';
export { installRecordingSession, type SensorSessionPort } from './lib/recordingSession';
export { discardReviewedRecording } from './lib/discardReview';
export { resumeStoppedRecording } from './lib/resumeStoppedRecording';
export { sessionReturnRoute } from './lib/sessionReturnRoute';
export { useSessionReturnRoute } from './hooks/useSessionReturnRoute';
export { shareRecordingFit } from './lib/shareRecordingFit';
export { recordingBackAction } from './lib/recordingBackAction';
export {
  adoptOwnerlessRecordingBackup,
  settleOwnerlessAdoptions,
} from './lib/storage/recordingBackup';
export {
  adoptOwnerlessRecordings,
  holdRecordingsOfOtherAthletes,
  recordingFitExists,
} from './lib/storage/recordingLibrary';
export { startUploadQueue } from './lib/upload/startUploadQueue';
export { uploadRecordingNow } from './lib/upload/intervalsUploads';
export { useRecordingLiveStore } from './stores/RecordingLiveStore';
export {
  ACCURACY_REJECT_BOUNDS_M,
  AUTO_PAUSE_DURATION_BOUNDS_MS,
  AUTO_PAUSE_THRESHOLD_BOUNDS_KMH,
  fineTuningChanged,
  initialiseRecordingPreferences,
  useRecordingPreferences,
} from './stores/RecordingPreferencesStore';
export { useRecordingStore } from './stores/RecordingStore';
export { useUploadPermissionStore } from './stores/UploadPermissionStore';
export type { EntryGpsState } from './lib/recordEntry';
export type { GpsAccuracyMode } from './stores/RecordingPreferencesStore';
export type {
  RecordingStreams,
  RecordingLibraryEntry,
  RecordingBackup,
  DataFieldType,
} from './types';
export { reviewMapHeight } from './lib/reviewMapHeight';
export { positionOf } from './lib/initialRecordingCamera';
export { useLiveStrengthSession } from './hooks/useLiveStrengthSession';
export {
  emptyEntry,
  entryText,
  entryValue,
  keypadEntry,
  type KeypadKey,
  type KeypadMode,
  type KeypadState,
} from './lib/keypadEntry';
export { StrengthImportSheet } from './components/StrengthImportSheet';
export { StrengthWatchSheet } from './components/StrengthWatchSheet';
export { StrengthSetSheet } from './screens/StrengthSetSheet';
export {
  StrengthBuildSheet,
  type StrengthBuildResult,
  type StrengthBuildSheetInput,
} from './screens/StrengthBuildSheet';
export { RecordingDataFieldsScreen } from './screens/RecordingDataFieldsScreen';

/** The sheet routes this feature opens, merged into the shared contract map. */
declare module '@/shared/app/sheetRequest' {
  interface SheetContracts {
    'sheets/activity-type': { input: ActivityTypeSheetInput; result: ActivityType };
    'sheets/plan-entry': { input: PlanEntrySheetInput; result: PlanAnswer };
    'sheets/field-picker': { input: FieldPickerSheetInput; result: DataFieldType };
    'sheets/route-overlay': { input: RouteOverlaySheetInput; result: string | null };
    'sheets/strength-set': { input: StrengthSetSheetInput; result: true | number };
    'sheets/strength-build': { input: StrengthBuildSheetInput; result: StrengthBuildResult };
  }
}
