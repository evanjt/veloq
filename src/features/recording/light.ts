/**
 * What a module that must not load the Recording components needs: the stores,
 * the preference setup, the sport tables other screens read, and ending a
 * session.
 * `scripts/lint-feature-imports.mjs` counts an import of it as a barrel import.
 */
export {
  getRecentRecordingTypes,
  getRecordedRecordingTypes,
  setRecordedRecordingTypes,
  setRecentRecordingTypes,
} from './lib/lastRecordingType';
export {
  DEFAULT_AUTO_PAUSE_KMH,
  stoppedSpeedMs,
  type SportCategory,
} from './lib/sportCategoryDetector';
export { endRecordingSession } from './lib/endRecordingSession';
export { DOCUMENTS_ROOT } from './lib/storage/recordingFiles';
export type { NearbyRouteView } from './lib/nearbyRouteView';
export { useRecordingLiveStore } from './stores/RecordingLiveStore';
export {
  initialiseRecordingPreferences,
  useRecordingPreferences,
} from './stores/RecordingPreferencesStore';
export { useRecordingStore, SENSOR_STALE_MS } from './stores/RecordingStore';
export {
  initialiseUploadPermission,
  useUploadPermissionStore,
} from './stores/UploadPermissionStore';
export {
  getStrengthWatchHistory,
  getStrengthWatchView,
  getWatchTest,
  holdWatchLink,
  restartWatchLink,
  runWatchTest,
  sendPlanNow,
  subscribeStrengthWatch,
} from './lib/strengthWatch';
export type { StrengthWatchView, WatchLinkEntry, WatchTestResult } from './lib/strengthWatch';
export { formatFfiTarget } from './lib/planFollow';
