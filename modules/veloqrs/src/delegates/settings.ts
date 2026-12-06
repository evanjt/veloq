/**
 * Settings delegates.
 *
 * Wraps SQLite-backed user preferences, athlete profile, sport settings, and
 * name translations. All writes are best-effort - failures log but don't throw.
 * Writes go through `host.write`, so one made before the engine opened is
 * replayed rather than dropped.
 */

import type { DelegateHost } from './host';
import type {
  AthleteProfile,
  SettingPair,
  FfiLayoutBlock,
  FfiLayoutChoice,
  FfiPurposeState,
  ExportPrivacyPreview as FfiExportPrivacyPreview,
  GpxFile as FfiGpxFile,
  FitCourseFile as FfiFitCourseFile,
  FfiBackupScreenData,
  FfiCacheScreenData,
  FfiHistoryRangeEstimate,
  FfiExperimentalExamples,
  FfiRecordScreenData,
  FfiBackgroundJobsData,
  FfiThresholdField,
  FfiThresholdsScreenData,
  SummaryPrefs,
} from '../generated/veloqrs';

export function setNameTranslations(
  host: DelegateHost,
  routeWord: string,
  sectionWord: string
): void {
  host.write('setNameTranslations', () => host.engine.setNameTranslations(routeWord, sectionWord));
}

export function setAthleteProfile(host: DelegateHost, json: string): void {
  host.write('setAthleteProfile', () => {
    try {
      host.engine.settings().setAthleteProfile(json);
    } catch (e) {
      console.error('[Engine] setAthleteProfile failed:', e);
    }
  });
}

export function getAthleteProfile(host: DelegateHost): AthleteProfile | null {
  if (!host.ready) return null;
  return host.timed('getAthleteProfile', () => host.engine.settings().getAthleteProfile()) ?? null;
}

export function setSportSettings(host: DelegateHost, json: string): void {
  host.write('setSportSettings', () => {
    try {
      host.engine.settings().setSportSettings(json);
    } catch (e) {
      console.error('[Engine] setSportSettings failed:', e);
    }
  });
}

/**
 * The heart rate zone, numbered from 1, a reading falls in for a sport type,
 * from the athlete's own zones. Null when the engine is not open or the reading
 * is not a positive number. A failed read throws the engine's error.
 */
export function hrZoneFor(host: DelegateHost, sportType: string, bpm: number): number | null {
  if (!host.ready) return null;
  return host.timed('hrZoneFor', () => host.engine.settings().hrZoneFor(sportType, bpm)) ?? null;
}

export function getBackupScreenData(host: DelegateHost): FfiBackupScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getBackupScreenData', () => host.engine.settings().backupScreenData());
}

/** The sports the record screen offers as chips: the library's, most activities first. */
export function getRecordScreenData(host: DelegateHost): FfiRecordScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getRecordScreenData', () => host.engine.settings().recordScreenData());
}

export function getCacheScreenData(host: DelegateHost): FfiCacheScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getCacheScreenData', () => host.engine.settings().cacheScreenData());
}

/** Each offered sport's threshold figures with their sources, and the default heart rate zone percentages. */
export function getThresholdsScreenData(host: DelegateHost): FfiThresholdsScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getThresholdsScreenData', () => host.engine.settings().thresholdsScreenData());
}

/**
 * Set one threshold figure for a sport's family, or clear it with `null` so the
 * activity files answer again. Throws the engine's error for a value that is not
 * a positive number, and when the engine is not open.
 */
export function setThresholdOverride(
  host: DelegateHost,
  sport: string,
  field: FfiThresholdField,
  value: number | null
): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('setThresholdOverride', () =>
    host.engine.settings().setThresholdOverride(sport, field, value ?? undefined)
  );
}

/** How many activities widening the library's start from `from` to `to` (`YYYY-MM-DD`) would download. */
export function getHistoryRangeEstimate(
  host: DelegateHost,
  from: string,
  to: string
): FfiHistoryRangeEstimate | undefined {
  if (!host.ready) return undefined;
  return host.timed('getHistoryRangeEstimate', () =>
    host.engine.settings().historyRangeEstimate(from, to)
  );
}

/** The sections where the experimental features have something to show. */
export function getExperimentalExamples(host: DelegateHost): FfiExperimentalExamples | undefined {
  if (!host.ready) return undefined;
  return host.timed('getExperimentalExamples', () => host.engine.settings().experimentalExamples());
}

/**
 * Each background job's last run and what the jobs still owe. Read when a job
 * settles or activities land, never on the progress poll.
 */
export function getBackgroundJobsData(host: DelegateHost): FfiBackgroundJobsData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getBackgroundJobsData', () => host.engine.settings().backgroundJobsData());
}

/**
 * What a trim at this home and radius would reach, so the row can name rides
 * rather than metres. A read, so it returns null rather than queueing.
 */
export function exportPrivacyPreview(
  host: DelegateHost,
  homeLat: number,
  homeLng: number,
  radiusM: number
): FfiExportPrivacyPreview | null {
  if (!host.ready) return null;
  return host.timed('exportPrivacyPreview', () =>
    host.engine.settings().exportPrivacyPreview(homeLat, homeLng, radiusM)
  );
}

/**
 * The GPX file for one stored activity, read by its id so the engine writes
 * each point's elevation, the name, the sport and the start, through the
 * export privacy trim. Null when the activity has no stored track or the trim
 * leaves too little to be a track. Throws when the engine cannot answer.
 */
export function buildActivityGpxFile(host: DelegateHost, activityId: string): FfiGpxFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildActivityGpxFile', () =>
      host.engine.settings().buildActivityGpxFile(activityId)
    ) ?? null
  );
}

/**
 * The FIT file for one stored activity, written by the engine from its stored
 * samples through the export privacy trim. Null when the library holds no
 * samples for it or the trim leaves too little of its track. Throws when the
 * engine cannot answer.
 */
export function buildActivityFitFile(
  host: DelegateHost,
  activityId: string
): FfiFitCourseFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildActivityFitFile', () =>
      host.engine.settings().buildActivityFitFile(activityId)
    ) ?? null
  );
}

/**
 * The GPX file for a route's representative track, read by the route's id so
 * the engine writes each point's elevation under the name the route is shown
 * by. Null when the trim leaves too little to be a track. Throws when the
 * engine cannot answer.
 */
export function buildRouteGpxFile(
  host: DelegateHost,
  groupId: string,
  sport: string | undefined
): FfiGpxFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildRouteGpxFile', () =>
      host.engine.settings().buildRouteGpxFile(groupId, sport)
    ) ?? null
  );
}

/**
 * The GPX file for a section's stored line, read by the section's id so the
 * engine writes each point's elevation under the name the section is shown
 * by. Null when the trim leaves too little to be a track. Throws when the
 * engine cannot answer.
 */
export function buildSectionGpxFile(
  host: DelegateHost,
  sectionId: string,
  sport: string | undefined
): FfiGpxFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildSectionGpxFile', () =>
      host.engine.settings().buildSectionGpxFile(sectionId, sport)
    ) ?? null
  );
}

/**
 * The FIT course file for a route's representative track, read by the route's
 * id, through the same export privacy trim as the GPX file. Null when the trim
 * leaves too little to be a line. Throws when the engine cannot answer.
 */
export function buildRouteFitCourse(
  host: DelegateHost,
  groupId: string,
  sport: string | undefined
): FfiFitCourseFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildRouteFitCourse', () =>
      host.engine.settings().buildRouteFitCourse(groupId, sport)
    ) ?? null
  );
}

/**
 * The FIT course file for a section's stored line, read by the section's id,
 * through the same export privacy trim as the GPX file. Null when the trim
 * leaves too little to be a line. Throws when the engine cannot answer.
 */
export function buildSectionFitCourse(
  host: DelegateHost,
  sectionId: string,
  sport: string | undefined
): FfiFitCourseFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildSectionFitCourse', () =>
      host.engine.settings().buildSectionFitCourse(sectionId, sport)
    ) ?? null
  );
}

export function engineInstall(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('engineInstall', () => host.engine.settings().engineInstall());
}

export function getSetting(host: DelegateHost, key: string): string | undefined {
  if (!host.ready) return undefined;
  return host.timed('getSetting', () => host.engine.settings().getSetting(key)) ?? undefined;
}

export function setSetting(host: DelegateHost, key: string, value: string): void {
  host.write('setSetting', () => {
    try {
      host.engine.settings().setSetting(key, value);
    } catch {
      // Settings write failed - non-critical
    }
  });
}

/**
 * Write several settings in one transaction, skipping each pair whose value
 * is already stored. A batch written before the engine opens is held and
 * replayed at `initWithPath`, like every other write here. One commit is two
 * fsyncs on the calling thread, so a launch that changes several keys pays it
 * once.
 */
export function setSettings(host: DelegateHost, pairs: SettingPair[]): void {
  if (pairs.length === 0) return;
  host.write('setSettings', () => {
    try {
      host.engine.settings().setSettings(pairs);
    } catch {
      // Settings write failed - non-critical
    }
  });
}

/**
 * Store the blocks a screen draws and their order. The engine settles the
 * list, so the next read of the screen returns what was kept: an unknown id is
 * dropped, a block the list lacks takes its default place, and an anchor stays
 * shown. Throws the engine's error when the screen has no layout.
 */
export function setScreenLayout(
  host: DelegateHost,
  screen: string,
  blocks: FfiLayoutChoice[]
): void {
  host.write('setScreenLayout', () => host.engine.settings().setScreenLayout(screen, blocks));
}

/**
 * The purpose preset in force and whether a screen has been edited away from
 * it. Null before the engine opens.
 */
export function getPurposeState(host: DelegateHost): FfiPurposeState | null {
  if (!host.ready) return null;
  return host.timed('getPurposeState', () => host.engine.settings().purposeState()) ?? null;
}

/** Choose a purpose preset. Every screen returns to that preset's layout. */
export function setPurpose(host: DelegateHost, purpose: string): void {
  host.write('setPurpose', () => host.engine.settings().setPurpose(purpose));
}

/** Return a screen to the layout of the purpose in force. */
export function resetScreenLayout(host: DelegateHost, screen: string): void {
  host.write('resetScreenLayout', () => host.engine.settings().resetScreenLayout(screen));
}

/**
 * The names of the screens whose blocks the athlete arranges, in the engine's
 * order. Empty before the engine opens.
 */
export function layoutScreens(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('layoutScreens', () => host.engine.settings().layoutScreens()) ?? [];
}

/** The blocks a screen draws now, hidden ones included. Empty before the engine opens. */
export function screenLayout(host: DelegateHost, screen: string): FfiLayoutBlock[] {
  if (!host.ready) return [];
  return host.timed('screenLayout', () => host.engine.settings().screenLayout(screen)) ?? [];
}

/**
 * What the feed's summary card shows. A choice an older build stored in its
 * own shape is adopted first, once. Null before the engine opens.
 */
export function getSummaryCardChoice(host: DelegateHost): SummaryPrefs | null {
  if (!host.ready) return null;
  return (
    host.timed('getSummaryCardChoice', () => host.engine.settings().summaryCardChoice()) ?? null
  );
}

/** Store what the summary card shows. The engine holds it to what the card can draw. */
export function setSummaryCardChoice(host: DelegateHost, choice: SummaryPrefs): void {
  host.write('setSummaryCardChoice', () => host.engine.settings().setSummaryCardChoice(choice));
}

/**
 * Hand the engine the notification templates for the locale the app is
 * running in, so a push handler woken with no JavaScript alive can still write
 * a sentence. Answers whether anything was written, which is false for the
 * ordinary launch that re-pushes the bundle it pushed last time.
 *
 * Durable, unlike `setNameTranslations` beside it, which keeps its two words
 * in a process global a fresh process cannot read.
 */
export function setNotificationTemplates(
  host: DelegateHost,
  locale: string,
  templates: SettingPair[]
): boolean {
  if (!host.ready || templates.length === 0) return false;
  try {
    return host.timed('setNotificationTemplates', () =>
      host.engine.settings().setNotificationTemplates(locale, templates)
    );
  } catch {
    // A stored bundle that stays one locale behind beats a throw on launch.
    return false;
  }
}

/** Set the window and evict what now falls outside it. */
export function setStreamRetentionDays(host: DelegateHost, days: number): void {
  host.write('setStreamRetentionDays', () => {
    try {
      host.engine.settings().setStreamRetentionDays(days);
    } catch {
      // A failed write leaves the previous window in force, which is the safe
      // side: nothing is evicted that the athlete did not ask to evict.
    }
  });
}

export function deleteSetting(host: DelegateHost, key: string): void {
  host.write('deleteSetting', () => {
    try {
      host.engine.settings().deleteSetting(key);
    } catch {
      // Settings delete failed - non-critical
    }
  });
}
