/**
 * The settings stores other features read without loading its components: maps,
 * whose barrel settings' own components import, and the widget snapshot, which
 * runs headless. Beside them, the one owner of where an exported file or a
 * shared link goes, which the recording screen, the feed card and the debug
 * screen reach, and the display choices the display settings screen sets.
 * `scripts/lint-feature-imports.mjs` counts an import of this file as a barrel
 * import and fails it if it ever re-exports with `export *` or reaches
 * `./components` or `./index`.
 */
export { useMapPreferences } from './stores/MapPreferencesContext';
export { useDebugStore } from './stores/DebugStore';
export { useExperimental, useGarminAccountShown } from './lib/experimental';
export { openGarminConnector } from './lib/openGarminConnector';
export {
  useDashboardPreferences,
  type SummaryCardPreferences,
} from './stores/summaryCardPreferences';
export {
  presentActivityNotification,
  isActivityInTray,
} from './lib/notifications/notificationService';
export { refreshPushTokenRegistration } from './lib/notifications/pushTokenRegistration';
export { shareText, type ShareAnchor } from '@/shared/native/shareFile';
export { awaitExportPrivacyAnswer } from './lib/exportPrivacyAnswer';
export {
  parseNotificationPreferences,
  NOTIFICATION_PREFERENCES_KEY,
  type NotificationPreferences,
} from './stores/NotificationPreferencesStore';
export { runLinkWakeDeferred } from './lib/deviceLink/runLinkWakeDeferred';
export { useFormDisplay, type FormDisplay } from './hooks/useFormDisplay';
export { askThenRequestHealth } from './lib/autobackup/healthNotice';
export { sourceFailureNotice } from './lib/sourceFailure';
export {
  clearWatchQuestionNotice,
  postWatchQuestionNotice,
} from './lib/notifications/watchQuestionNotice';
