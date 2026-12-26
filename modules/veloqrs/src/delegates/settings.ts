/**
 * Settings delegates.
 *
 * Wraps SQLite-backed user preferences, athlete profile, sport settings, and
 * name translations. A setting write the open engine refuses throws; the profile
 * and sport settings writes are best-effort and log.
 * Writes go through `host.write`, so one made before the engine opened is
 * replayed rather than dropped.
 */

import type { DelegateHost } from './host';
import type {
  AthleteProfile,
  FfiDisconnectApp,
  FfiAccountScreenData,
  FfiEquipmentSetup,
  SettingPair,
  FfiLayoutBlock,
  FfiLayoutChoice,
  FfiSportFamily,
  FfiPurposeState,
  FfiSyncErrorReason,
  FfiHealthReadRequest,
  ExportPrivacyPreview as FfiExportPrivacyPreview,
  ExportTrimState as FfiExportTrimState,
  GpxFile as FfiGpxFile,
  FitCourseFile as FfiFitCourseFile,
  FfiBackupScope,
  SuggestedHome,
  FfiBackupScreenData,
  FfiBackupFailureKind,
  FfiDestinationFailure,
  FfiDestinationStep,
  FfiExportTrim,
  FfiCacheScreenData,
  FfiHistoryRangeEstimate,
  FfiExperimentalExamples,
  FfiRecordScreenData,
  FfiJobsListData,
  BackgroundJob,
  FfiJobControl,
  FfiJobCommandOutcome,
  FfiJobDetail,
  FfiJobRunDetail,
  FfiJobDetailRun,
  FfiRunCursor,
  FfiRunRole,
  FfiRunRow,
  FfiRunThing,
  FfiFailedActivity,
  FfiFailureCursor,
  FfiJobFailureReason,
  FfiLogCursor,
  FfiLogPage,
  FfiLogQuery,
  FfiProfileFieldEntry,
  FfiThresholdHistory,
  FfiThresholdsScreenData,
  FfiLibrarySourceEntry,
  FfiLibraryState,
  FfiWellnessSource,
  FfiSourceRemoval,
  FfiWellnessConnectors,
  FfiSourceKind,
  FfiSourceAdd,
  FfiSourceScheme,
  SummaryPrefs,
  NotificationPreferences,
  FfiNotificationSportFamilies,
  FfiNotificationType,
  Preset,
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

/**
 * Each profile field with the value its first source gives, that source, and
 * the other sources' values. Empty when the engine is not open.
 */
export function profileFields(host: DelegateHost): FfiProfileFieldEntry[] {
  if (!host.ready) return [];
  return host.timed('profileFields', () => host.engine.settings().profileFields());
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

/** The athlete's bars, plates and fixed pieces in kilograms, or undefined while the engine is closed. */
export function getEquipmentSetup(host: DelegateHost): FfiEquipmentSetup | undefined {
  if (!host.ready) return undefined;
  return host.timed('getEquipmentSetup', () => host.engine.settings().equipmentSetup());
}

/**
 * Store `setup`, in kilograms, in place of the one held; an empty setup clears it. A setup the
 * engine refuses throws and leaves the stored one, as does a write while the engine is closed.
 */
export function replaceEquipmentSetup(host: DelegateHost, setup: FfiEquipmentSetup): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('replaceEquipmentSetup', () => host.engine.settings().replaceEquipmentSetup(setup));
  host.notify('settings');
}

/** The stored equipment setup as the JSON document to share. Throws while the engine is closed. */
export function equipmentSetupJson(host: DelegateHost): string {
  if (!host.ready) throw new Error('The engine is not open');
  return host.timed('equipmentSetupJson', () => host.engine.settings().equipmentSetupJson());
}

/**
 * The setup an equipment document holds, with nothing stored. A document the engine refuses
 * throws, naming the field at fault.
 */
export function parseEquipmentSetupJson(host: DelegateHost, json: string): FfiEquipmentSetup {
  if (!host.ready) throw new Error('The engine is not open');
  return host.timed('parseEquipmentSetupJson', () =>
    host.engine.settings().parseEquipmentSetupJson(json)
  );
}

export function getBackupScreenData(host: DelegateHost): FfiBackupScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getBackupScreenData', () => host.engine.settings().backupScreenData());
}

/** When the last backup ran, in milliseconds since the epoch; null before the first, undefined when the engine is not open. */
export function getLastBackupAt(host: DelegateHost): number | null | undefined {
  if (!host.ready) return undefined;
  return host.timed('getLastBackupAt', () => host.engine.settings().lastBackupAt()) ?? null;
}

/** The scopes a backup carries beside the metadata record. Empty when the engine is not open. */
export function getBackupScopes(host: DelegateHost): FfiBackupScope[] {
  if (!host.ready) return [];
  return host.timed('getBackupScopes', () => host.engine.settings().backupScopes());
}

/** The id of the running backup, for `cancelRun`. Undefined when none runs or the engine is not open. */
export function getRunningBackupRun(host: DelegateHost): number | undefined {
  if (!host.ready) return undefined;
  return host.timed('getRunningBackupRun', () => host.engine.settings().runningBackupRun());
}

/** Where the athlete's rides start and finish most often, when no export home is set. */
export function getExportHomeSuggestion(host: DelegateHost): SuggestedHome | undefined {
  if (!host.ready) return undefined;
  return host.timed('getExportHomeSuggestion', () => host.engine.settings().exportHomeSuggestion());
}

/**
 * Record one step of an upload to a backup destination, its objects slot or the phone's own:
 * started, sent with the target it took the copy at, failed with its kind, skipped, or a failure
 * cleared. The engine keeps the owed list and the destination's stamp from the step. Answers whether the upload goes on,
 * false once the athlete stopped the backup while it was in flight. A failed write throws the
 * engine's error.
 */
export function backupDestinationStep(
  host: DelegateHost,
  id: string,
  step: FfiDestinationStep
): boolean {
  if (!host.ready) throw new Error('The engine is not open');
  return host.timed('backupDestinationStep', () =>
    host.engine.settings().backupDestination(id, step)
  );
}

/**
 * Whether a failure of `kind` is still there on the next attempt without the athlete acting, as
 * the engine decides which copies stay owed. False when the engine is not open.
 */
export function backupFailurePermanent(host: DelegateHost, kind: FfiBackupFailureKind): boolean {
  if (!host.ready) return false;
  return host.timed('backupFailurePermanent', () =>
    host.engine.settings().backupFailurePermanent(kind)
  );
}

/**
 * Every backup failure on record, each marked with whether the athlete is told of it now. Empty
 * when the engine is not open.
 */
export function getBackupDestinationFailures(host: DelegateHost): FfiDestinationFailure[] {
  if (!host.ready) return [];
  return host.timed('getBackupDestinationFailures', () =>
    host.engine.settings().backupDestinationFailures()
  );
}

/** The trim an activity's export applies, as the engine answers it. */
export function getExportTrim(host: DelegateHost): FfiExportTrim | undefined {
  if (!host.ready) return undefined;
  return host.timed('getExportTrim', () => host.engine.settings().exportTrim());
}

/** Turn one backup scope on or off for this install. A failed write throws the engine's error. */
export function setBackupScope(host: DelegateHost, scope: FfiBackupScope, on: boolean): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('setBackupScope', () => host.engine.settings().setBackupScope(scope, on));
}

/**
 * The health platforms whose backup notice is owed, with the number of
 * destinations outside the phone that would take health data and the platform
 * about to be connected, if any. Empty when the engine is not open.
 */
export function healthBackupNoticeOwed(
  host: DelegateHost,
  outsideDestinations: number,
  connecting?: FfiSourceKind
): FfiSourceKind[] {
  if (!host.ready) return [];
  return host.timed('healthBackupNoticeOwed', () =>
    host.engine.settings().healthBackupNoticeOwed(outsideDestinations, connecting)
  );
}

/** Record that the athlete accepted the backup notice for a health platform. */
export function acceptHealthBackupNotice(host: DelegateHost, kind: FfiSourceKind): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('acceptHealthBackupNotice', () =>
    host.engine.settings().acceptHealthBackupNotice(kind)
  );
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
 * Every change of the stored figures, the stored threshold pace readings and the
 * cycling eFTP over the whole library. Async because it parses every stored
 * activity body. Undefined while the engine is closed.
 */
export async function getThresholdHistory(
  host: DelegateHost
): Promise<FfiThresholdHistory | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('getThresholdHistory', () => host.engine.settings().thresholdHistory());
}

/**
 * The account page's providers: the connected ones with their state and actions,
 * the removed ones, and which of `offers`, the kinds this build and phone can
 * connect, the library has yet to add. Undefined while the engine is closed.
 */
export function getAccountScreenData(
  host: DelegateHost,
  offers: FfiSourceKind[]
): FfiAccountScreenData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getAccountScreenData', () => host.engine.settings().accountScreenData(offers));
}

/** Every source the library has had, connected ones first, or undefined while the engine is closed. */
export function getLibrarySources(host: DelegateHost): FfiLibrarySourceEntry[] | undefined {
  if (!host.ready) return undefined;
  return host.timed('getLibrarySources', () => host.engine.settings().librarySources());
}

/** What the connected sources say together: which failed and why, and when the earliest paused one resumes. Undefined while the engine is closed. */
export function getLibraryState(host: DelegateHost): FfiLibraryState | undefined {
  if (!host.ready) return undefined;
  return host.timed('getLibraryState', () => host.engine.settings().libraryState());
}

/** Whether a connected source serves wellness, and which, or undefined while the engine is closed. */
export function getWellnessSource(host: DelegateHost): FfiWellnessSource | undefined {
  if (!host.ready) return undefined;
  return host.timed('getWellnessSource', () => host.engine.settings().wellnessSource());
}

/** The connected connectors that serve wellness in the athlete's order, and the one chosen alone, or undefined while the engine is closed. */
export function wellnessConnectors(host: DelegateHost): FfiWellnessConnectors | undefined {
  if (!host.ready) return undefined;
  return host.timed('wellnessConnectors', () => host.engine.settings().wellnessConnectors());
}

/**
 * Store the connector order and the connector wellness comes from alone, none to let the order
 * decide. The engine resolves every wellness day again on a blocking thread, so the promise ends
 * when that is done. Throws when the engine is not open.
 */
export function setWellnessConnectors(
  host: DelegateHost,
  order: FfiSourceKind[],
  exclusive: FfiSourceKind | undefined
): Promise<void> {
  if (!host.ready) return Promise.reject(new Error('The engine is not open'));
  return host.timedAsync('setWellnessConnectors', () =>
    host.engine.settings().setWellnessConnectors(order, exclusive)
  );
}

/**
 * Connect a source to the library, or say again how it signs in. A removed one
 * is connected again on the same row. A different account than the source held
 * replaces it, and the answer says how many rides the first account leaves.
 * Throws when the engine is not open.
 */
export function addLibrarySource(
  host: DelegateHost,
  kind: FfiSourceKind,
  scheme: FfiSourceScheme | null,
  accountRef: string | null
): FfiSourceAdd {
  if (!host.ready) throw new Error('The engine is not open');
  const result = host.timed('addLibrarySource', () =>
    host.engine.settings().addLibrarySource(kind, scheme ?? undefined, accountRef ?? undefined)
  );
  host.notify('settings');
  return result;
}

/**
 * Disconnect a source, stopping its run and forgetting the credential the engine
 * holds; every row it brought stays. The answer says whether a connected source
 * went, how many rides it left with no connected holder and which kinds are still
 * connected. Removing the connector wellness came from alone resolves every day
 * again on a blocking thread, so the promise ends when that is done. Rejects when
 * the engine is not open.
 */
export async function removeLibrarySource(
  host: DelegateHost,
  kind: FfiSourceKind
): Promise<FfiSourceRemoval> {
  if (!host.ready) throw new Error('The engine is not open');
  const result = await host.timedAsync('removeLibrarySource', () =>
    host.engine.settings().removeLibrarySource(kind)
  );
  host.notify('settings');
  return result;
}

/**
 * End the athlete's intervals.icu link with the OAuth token the session holds.
 * It removes no source and forgets no credential: call `removeLibrarySource`
 * next, whatever it answered. Throws when the engine is not open.
 */
export async function disconnectIntervalsApp(host: DelegateHost): Promise<FfiDisconnectApp> {
  if (!host.ready) throw new Error('The engine is not open');
  return host.timedAsync('disconnectIntervalsApp', () =>
    host.engine.settings().disconnectIntervalsApp()
  );
}

/**
 * Say that a read of the phone's own health store started. `stampSource` ends
 * it. Throws when the engine is not open.
 */
export function beginSourceRead(host: DelegateHost, kind: FfiSourceKind): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('beginSourceRead', () => host.engine.settings().beginSourceRead(kind));
  host.notify('sync');
}

/**
 * What the athlete asked of the health read from the jobs page since the app
 * last took it, oldest first. Throws when the engine is not open.
 */
export function takeHealthReadRequests(host: DelegateHost): FfiHealthReadRequest[] {
  if (!host.ready) throw new Error('The engine is not open');
  return host.timed('takeHealthReadRequests', () =>
    host.engine.settings().takeHealthReadRequests()
  );
}

/**
 * Stamp a source the phone's own health store feeds: no reason is a read that ran
 * to its end, a reason is one that failed. The engine refuses a source it pulls.
 * Throws when the engine is not open.
 */
export function stampSource(
  host: DelegateHost,
  kind: FfiSourceKind,
  reason: FfiSyncErrorReason | null,
  wellnessReason: FfiSyncErrorReason | null = null
): void {
  if (!host.ready) throw new Error('The engine is not open');
  host.timed('stampSource', () =>
    host.engine.settings().stampSource(kind, reason ?? undefined, wellnessReason ?? undefined)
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
 * Every engine job as one row, with the day's request share and the newest
 * past runs. Read when a job settles or activities land, never on the
 * progress poll.
 */
export function getJobsListData(host: DelegateHost): FfiJobsListData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getJobsListData', () => host.engine.settings().jobsListData());
}

/**
 * Take one control on one job, one of those its row offers. Refused with the
 * row's reason, and nothing is called, when the row does not offer it now.
 * It sets a flag or starts a thread, so it returns at once.
 */
export function jobCommand(
  host: DelegateHost,
  job: BackgroundJob,
  control: FfiJobControl
): FfiJobCommandOutcome | undefined {
  if (!host.ready) return undefined;
  return host.timed('jobCommand', () => host.engine.settings().jobCommand(job, control));
}

/**
 * Ask again for one failed row of a job, by the activity id the row carries.
 * Refused as the job's Retry failed is, for offline and a hold.
 */
export function jobRetryRow(
  host: DelegateHost,
  job: BackgroundJob,
  id: string
): FfiJobCommandOutcome | undefined {
  if (!host.ready) return undefined;
  return host.timed('jobRetryRow', () => host.engine.settings().jobRetryRow(job, id));
}

/**
 * One job's page: its row, progress with the activity in hand and the time
 * left, what limits it and its last runs. Read on a tick while the page is
 * open: counts and keyed lookups only.
 */
export function getJobDetailData(host: DelegateHost, job: string): FfiJobDetail | undefined {
  if (!host.ready) return undefined;
  return host.timed('getJobDetailData', () => host.engine.settings().jobDetailData(job));
}

/**
 * One past run of a job, by the id its page lists it under: start, finish,
 * counts, why it ended, what it left and the errors it left standing.
 * Undefined when the history no longer holds it.
 */
export function getJobRunData(host: DelegateHost, id: number): FfiJobRunDetail | undefined {
  if (!host.ready) return undefined;
  return host.timed('getJobRunData', () => host.engine.settings().jobRunData(id));
}

/**
 * A later page of one group of a past run, after the `offset` rows its page
 * already shows: 50 at most, empty once the group holds no more.
 */
export function getJobRunRows(
  host: DelegateHost,
  id: number,
  role: FfiRunRole,
  thing: FfiRunThing,
  offset: number
): FfiRunRow[] {
  if (!host.ready) return [];
  return host.timed('getJobRunRows', () =>
    host.engine.settings().jobRunRows(id, role, thing, offset)
  );
}

/**
 * The job's runs older than `before`, the oldest run its page lists, newest
 * first, 20 at most.
 */
export function getJobRunsBefore(
  host: DelegateHost,
  job: string,
  before: FfiRunCursor
): FfiJobDetailRun[] {
  if (!host.ready) return [];
  return host.timed('getJobRunsBefore', () => host.engine.settings().jobRunsBefore(job, before));
}

/**
 * One page, 50 at most, of the activities a job failed on for one reason,
 * newest first. `after` is the last row of the page before.
 */
export function getJobFailureActivities(
  host: DelegateHost,
  job: string,
  reason: FfiJobFailureReason,
  after: FfiFailureCursor | undefined,
  limit: number
): FfiFailedActivity[] {
  if (!host.ready) return [];
  return host.timed('getJobFailureActivities', () =>
    host.engine.settings().jobFailureActivities(job, reason, after, limit)
  );
}

/**
 * One page, 50 at most, of the full log, newest first, under one filter.
 * `after` is the last entry of the page before, undefined for the first.
 * Undefined before the engine opens.
 */
export function getLibraryLog(
  host: DelegateHost,
  query: FfiLogQuery,
  after: FfiLogCursor | undefined
): FfiLogPage | undefined {
  if (!host.ready) return undefined;
  return host.timed('getLibraryLog', () => host.engine.settings().libraryLog(query, after));
}

/**
 * Leave one failed activity alone under a job: the job stops asking for it,
 * counting it and listing it, and its retry leaves it out. False when the job
 * does not offer it or no failure of the job stands for the activity.
 */
export function leaveJobFailureAlone(host: DelegateHost, job: string, activityId: string): boolean {
  if (!host.ready) return false;
  return host.timed('leaveJobFailureAlone', () =>
    host.engine.settings().leaveJobFailureAlone(job, activityId)
  );
}

/**
 * Ask again for an activity left alone under a job, so its failure lists again
 * and the job's retry asks for it. False when it was not left alone.
 */
export function askJobFailureAgain(host: DelegateHost, job: string, activityId: string): boolean {
  if (!host.ready) return false;
  return host.timed('askJobFailureAgain', () =>
    host.engine.settings().askJobFailureAgain(job, activityId)
  );
}

/**
 * One page, 50 at most, of the activities left alone under a job, newest
 * first. `after` is the last row of the page before.
 */
export function getJobLeftAloneActivities(
  host: DelegateHost,
  job: string,
  after: FfiFailureCursor | undefined,
  limit: number
): FfiFailedActivity[] {
  if (!host.ready) return [];
  return host.timed('getJobLeftAloneActivities', () =>
    host.engine.settings().jobLeftAloneActivities(job, after, limit)
  );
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
 * The trim an activity export applies now, so the row and sheet say what the
 * engine does rather than what three settings rows suggest. A read, so null
 * rather than queued.
 */
export function getExportTrimState(host: DelegateHost): FfiExportTrimState | null {
  if (!host.ready) return null;
  return host.timed('getExportTrimState', () => host.engine.settings().exportTrimState());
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
 * The FIT file for a recording the library holds no activity for, read by the
 * path of the recording's file and written through the export privacy trim.
 * Null when the file holds no samples or the trim leaves too little of its
 * track. Throws when the file or the privacy setting cannot be read, or the
 * engine cannot answer.
 */
export function buildRecordingFitFile(
  host: DelegateHost,
  path: string,
  name: string
): FfiFitCourseFile | null {
  if (!host.ready) throw new Error('Engine not ready');
  return (
    host.timed('buildRecordingFitFile', () =>
      host.engine.settings().buildRecordingFitFile(path, name)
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

/** Throws when an open engine refuses the value, so the writer knows what is stored. */
export function setSetting(host: DelegateHost, key: string, value: string): void {
  host.write('setSetting', () => {
    host.engine.settings().setSetting(key, value);
  });
}

/**
 * Write several settings in one transaction, skipping each pair whose value
 * is already stored. A batch written before the engine opens is held and
 * replayed at `initWithPath`, like every other write here. One commit is two
 * fsyncs on the calling thread, so a launch that changes several keys pays it
 * once. Throws when an open engine refuses the batch, so the writer can tell
 * what is stored from what it asked for.
 */
export function setSettings(host: DelegateHost, pairs: SettingPair[]): void {
  if (pairs.length === 0) return;
  host.write('setSettings', () => {
    host.engine.settings().setSettings(pairs);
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
 * Store the sport families an Insights category switches off, replacing its list. An empty list
 * switches every family back on; a category that carries no sport stores nothing.
 */
export function setInsightsSportFamilies(
  host: DelegateHost,
  category: string,
  off: FfiSportFamily[]
): void {
  host.write('setInsightsSportFamilies', () =>
    host.engine.settings().setInsightsSportFamilies(category, off)
  );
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

/**
 * How many supporting metrics the summary card draws, as the engine holds it.
 * Null before the engine opens.
 */
export function getSummaryCardSupportingMax(host: DelegateHost): number | null {
  if (!host.ready) return null;
  const read = () => host.engine.settings().summaryCardSupportingMax();
  return host.timed('getSummaryCardSupportingMax', read) ?? null;
}

/** Store what the summary card shows. The engine holds it to what the card can draw. */
export function setSummaryCardChoice(host: DelegateHost, choice: SummaryPrefs): void {
  host.write('setSummaryCardChoice', () => host.engine.settings().setSummaryCardChoice(choice));
}

/**
 * The athlete's notification choices as the engine reads the stored row: a row
 * a released build wrote reads with every kind it did not name on. Null before
 * the engine opens and when no row is stored.
 */
export function getNotificationPreferences(host: DelegateHost): NotificationPreferences | null {
  if (!host.ready) return null;
  return (
    host.timed('getNotificationPreferences', () =>
      host.engine.settings().notificationPreferences()
    ) ?? null
  );
}

/**
 * Store the athlete's notification choices and answer what was stored. Before
 * the engine opens the write is held and replayed once it does, and the answer
 * is null; a write the open engine refuses throws.
 */
export function setNotificationPreferences(
  host: DelegateHost,
  preferences: NotificationPreferences
): NotificationPreferences | null {
  if (!host.ready) {
    host.write('setNotificationPreferences', () => {
      host.engine.settings().setNotificationPreferences(preferences);
    });
    return null;
  }
  return host.timed('setNotificationPreferences', () =>
    host.engine.settings().setNotificationPreferences(preferences)
  );
}

/**
 * Set the type switches a preset names, leaving the rest of the row as it is,
 * and answer what was stored. Null before the engine opens.
 */
export function applyNotificationPreset(
  host: DelegateHost,
  preset: Preset
): NotificationPreferences | null {
  if (!host.ready) return null;
  return host.timed('applyNotificationPreset', () =>
    host.engine.settings().applyNotificationPreset(preset)
  );
}

/**
 * Every kind of entry the athlete can turn off on its own, in the order the
 * settings screen lists them. Empty before the engine opens.
 */
export function notificationTypes(host: DelegateHost): FfiNotificationType[] {
  if (!host.ready) return [];
  return host.timed('notificationTypes', () => host.engine.settings().notificationTypes()) ?? [];
}

/**
 * The sport families the library holds, each with whether the Personal bests and
 * Faster than usual kinds keep it. Empty lists before the engine opens.
 */
export function notificationSportFamilies(host: DelegateHost): FfiNotificationSportFamilies {
  if (!host.ready) return { prSports: [], fasterSports: [] };
  return host.timed('notificationSportFamilies', () =>
    host.engine.settings().notificationSportFamilies()
  );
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

export function deleteSetting(host: DelegateHost, key: string): void {
  host.write('deleteSetting', () => {
    try {
      host.engine.settings().deleteSetting(key);
    } catch {
      // Settings delete failed - non-critical
    }
  });
}

/** Let the export home go: the marker, the radius and any held home, so the export trim is off. */
export function disregardExportHome(host: DelegateHost): void {
  host.write('disregardExportHome', () => {
    host.engine.settings().disregardExportHome();
  });
}
