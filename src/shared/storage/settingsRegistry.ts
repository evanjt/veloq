/**
 * The one list of persisted preference keys and what a restore owes each.
 *
 * Each key names how it reloads after a restore: an `initialise*` or `reload*`
 * function in the restore table, the restore signal for a component that holds
 * the value in its own state, or `onDemand` for a key read from storage each
 * time it is used. The restore mirror and the legacy `.veloq` import derive from
 * the flags, so a key added here cannot be forgotten by either.
 */

type SettingReload = string | 'signal' | 'onDemand';

interface SettingEntry {
  key: string;
  reload: SettingReload;
  /** Needed before the engine opens, so a restore copies it back to AsyncStorage. */
  mirrorToAsyncStorage?: true;
  /** A legacy `.veloq` backup may carry it as a preference. */
  legacyRestorable?: true;
  /** A linked browser may write it, so the running app follows the engine's row. */
  writtenByLink?: true;
}

const entry = (
  key: string,
  reload: SettingReload,
  flags: Pick<SettingEntry, 'mirrorToAsyncStorage' | 'legacyRestorable' | 'writtenByLink'> = {}
): SettingEntry => ({ key, reload, ...flags });

const legacy = { legacyRestorable: true } as const;
const mirrored = { mirrorToAsyncStorage: true, legacyRestorable: true } as const;
const linked = { legacyRestorable: true, writtenByLink: true } as const;

export const SETTINGS_REGISTRY: readonly SettingEntry[] = [
  entry('veloq-theme-preference', 'initialiseTheme', { ...mirrored, writtenByLink: true }),
  entry('veloq-language-preference', 'initialiseLanguage', mirrored),
  entry('veloq-language-follows-system-checked', 'initialiseLanguage'),
  entry('veloq-unit-preference', 'initialiseUnitPreference', linked),
  entry('veloq-device-unit-system', 'initialiseUnitPreference'),
  entry('veloq-primary-sport', 'initialiseSportPreference', linked),
  entry('veloq-wellness-smoothing', 'signal'),
  entry('veloq-map-preferences', 'reloadMapPreferences', legacy),
  entry('veloq-route-settings', 'initialiseRouteSettings', legacy),
  entry('veloq-map-routes-visible', 'initialiseHeatmapPreference'),
  entry('veloq-map-heatmap-visible', 'initialiseHeatmapPreference'),
  entry('veloq-map-activities-visible', 'initialiseHeatmapPreference'),
  entry('veloq-map-filter-on-heatmap', 'initialiseHeatmapPreference'),
  entry('veloq-map-heatmap-detail-activity', 'initialiseHeatmapPreference'),
  entry('veloq-map-heatmap-detail-section', 'initialiseHeatmapPreference'),
  entry('veloq-map-heatmap-detail-route', 'initialiseHeatmapPreference'),
  entry('veloq-map-sections-detail-activity', 'initialiseHeatmapPreference'),
  entry('veloq-map-sections-detail-section', 'initialiseHeatmapPreference'),
  entry('veloq-map-sections-detail-route', 'initialiseHeatmapPreference'),
  entry('veloq-map-routes-detail-activity', 'initialiseHeatmapPreference'),
  entry('veloq-map-routes-detail-section', 'initialiseHeatmapPreference'),
  entry('veloq-map-routes-detail-route', 'initialiseHeatmapPreference'),
  entry('veloq-debug-mode', 'initialiseDebugStore'),
  entry('veloq-experimental', 'initialiseDebugStore'),
  entry('dashboard_summary_card', 'initialiseDashboardPreferences', legacy),
  entry('@terrain_camera_overrides', 'reloadCameraOverrides', legacy),
  entry('@map_camera_state', 'reloadMapCameraState', legacy),
  entry('veloq-map-activity-overrides', 'reloadMapPreferences', legacy),
  entry('veloq-tile-cache', 'initialiseTileCacheSettings', legacy),
  entry('veloq-whats-new-seen', 'initialiseWhatsNewStore', legacy),
  entry('veloq-insights-fingerprint', 'initialiseInsightsStore', legacy),
  entry('veloq-recording-preferences', 'initialiseRecordingPreferences', legacy),
  entry('veloq-insight-push-history', 'onDemand'),
  entry('veloq-notification-preferences', 'initialiseNotificationPreferences', mirrored),
  entry('veloq-upload-permission', 'initialiseUploadPermission'),
  entry('veloq-usage', 'onDemand'),
  entry('veloq-known-sensors', 'initialiseKnownSensors', legacy),
  entry('veloq-support-store', 'initialiseSupportStore', legacy),
  entry('veloq-notification-prompt-dismissed', 'initialiseNotificationPrompt', legacy),
  entry('veloq-heatmap-enabled', 'initialiseHeatmapPreference'),
  entry('veloq-track-fetch-dismissed', 'onDemand'),
];

const keysWhere = (flag: 'mirrorToAsyncStorage' | 'legacyRestorable'): readonly string[] =>
  SETTINGS_REGISTRY.filter((e) => e[flag]).map((e) => e.key);

export const MIRRORED_PREFERENCE_KEYS = keysWhere('mirrorToAsyncStorage');
/**
 * AsyncStorage keys for legacy JSON backup.
 *
 * Deliberately excluded (cache or device state, re-derivable, wrong to restore
 * onto another install): 'veloq-query-cache', 'terrain-preview-cache-version', 'veloq-recording-library' (the pre-table
 * index, points at local FIT files that are not in the backup),
 * 'veloq-section-health-check-v1',
 * 'veloq-push-token-refreshed-at' (device-local refresh throttle; restoring a
 * stale timestamp could suppress a needed re-registration for a day). A
 * stale timestamp must not move to another install.
 * 'veloq-upload-permission' is the scope of this install's OAuth token, which
 * only the server that granted it can state, so a restore keeps the one here.
 * Also excluded because nothing reads them any more: 'veloq-section-dismissals',
 * 'veloq-geocoded-route-ids' and 'veloq-geocoded-section-ids'.
 * 'veloq-disabled-sections' and 'veloq-superseded-sections' are not settings
 * rows either: each id converts to its own unplaced record below.
 */
export const LEGACY_PREFERENCE_KEYS = keysWhere('legacyRestorable');

/** The settings a linked browser can write, each with the reload that makes the app show it. */
export const LINK_WRITABLE_SETTINGS = SETTINGS_REGISTRY.filter((e) => e.writtenByLink);
