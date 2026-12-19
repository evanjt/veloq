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
export { presentActivityNotification } from './lib/notifications/notificationService';
export { refreshPushTokenRegistration } from './lib/notifications/pushTokenRegistration';
export { shareCopyAs, shareText, type ShareAnchor } from '@/shared/native/shareFile';
export {
  getNotificationPreferences,
  parseNotificationPreferences,
  NOTIFICATION_PREFERENCES_KEY,
  type NotificationPreferences,
} from './stores/NotificationPreferencesStore';
export { runLinkWakeDeferred } from './lib/deviceLink/runLinkWakeDeferred';
export { useComputedFigures } from './hooks/useComputedFigures';
export { useFormDisplay, type FormDisplay } from './hooks/useFormDisplay';
