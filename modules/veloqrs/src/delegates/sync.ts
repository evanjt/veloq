/**
 * Sync service delegates.
 *
 * Thin wrappers over the Rust `SyncManager` FFI object (the single first-class
 * I/O contract). TypeScript sets credentials once, issues commands, reads a
 * status snapshot, and awaits the writes - it never builds an HTTP request or an
 * auth header itself.
 *
 * Reads are fire-and-forget: the command returns instantly and progress surfaces
 * through the status snapshot. Writes are awaited, because whether an upload was
 * accepted decides what happens to the file on the device.
 *
 * The `host.ready` guard only covers reads made before the engine is
 * initialised, returning safe defaults. Writes go through `host.write`, which
 * holds them until it opens. Field casing matches the generated records
 * (camelCase).
 */

import {
  FfiStartOutcome,
  FfiSwapOutcome,
  FfiGarminUpdateState,
  FfiSwapState,
  GarminKeyStatus,
  type GarminAccount,
  type FfiSourceAdd,
  type FfiSourceKind,
  type FfiStartResult,
  type FfiSwapResult,
  type FfiGarminMatch,
  RangeCoverage,
  type LibraryCoverage,
  type FfiSyncStatus,
  type FfiRemoteActivitySearch,
  type FfiActivityBodiesQuery,
  FfiRemoteSearchStatus,
  type FfiImportProgress,
  FfiImportPhase,
  type FfiImportOrigin,
  type FfiWatchFile,
  type FfiWatchListedFile,
  type FfiImportHistoryRun,
  type FfiImportEntriesPage,
  type FfiImportFilter,
  type FfiImportOutcomeFilter,
  type FfiImportReason,
  type FfiImportResult,
  type FfiImportResultEntry,
  type FfiImportSummary,
  type FfiImportScan,
  type FfiWriterHolder,
  FfiImportHalt,
  type FfiPullAll,
  type FfiPullTrigger,
} from '../generated/veloqrs';
import type { DelegateHost } from './host';
import { hasStarted, startResult } from './start';
import { NO_FEED_FILTERS } from './activities';

/**
 * Auth scheme passed to `setSyncCredentials` (matches Rust `AuthKind::parse`),
 * or `none` for a session with no intervals.icu account.
 */
export type SyncAuthMethod = 'oauth' | 'api_key' | 'none';

/** The generated record. `state` is the `SyncState` enum, not a word. */
export type SyncStatus = FfiSyncStatus;

/** Set the credential once. Never passed per request. */
export function setSyncCredentials(
  host: DelegateHost,
  method: SyncAuthMethod,
  secret: string,
  athleteId: string
): void {
  host.write('setSyncCredentials', () => {
    host.engine.sync().setCredentials(method, secret, athleteId);
    host.notify('settings');
  });
}

/** Forget the credential (logout). */
export function clearSyncCredentials(host: DelegateHost): void {
  host.write('clearSyncCredentials', () => {
    host.engine.sync().clearCredentials();
    host.notify('settings');
  });
}

/**
 * Development builds only. Connect the sources `kinds`, intervals.icu under
 * `athleteId`, and store one ride every one of them holds. The sync service's
 * transport is pointed at nothing on the device first, so a placeholder
 * credential given afterwards never leaves it. Returns the ride's key. Throws
 * while the engine is closed and for a kind the seed does not cover.
 */
export function debugSeedSources(
  host: DelegateHost,
  kinds: FfiSourceKind[],
  athleteId: string
): string {
  if (!host.ready) throw new Error('engine not ready');
  const ride = host.timed('debugSeedSources', () =>
    host.engine.sync().debugSeedSources(kinds, athleteId)
  );
  host.notifyAll('activities', 'settings');
  return ride;
}

/**
 * Development builds only. Park the sync service as a credential the profile
 * confirmed rejected parks it, so the app takes the way out a real refusal does.
 */
export function debugRejectSession(host: DelegateHost): void {
  host.write('debugRejectSession', () => host.engine.sync().debugRejectSession());
}

/**
 * Lift or restore the backfill's daily cap. The engine refuses a session that
 * is not a personal key, and the refusal reaches the caller.
 */
export function setBackfillCapLifted(host: DelegateHost, lifted: boolean): void {
  host.write('setBackfillCapLifted', () => host.engine.sync().setBackfillCapLifted(lifted));
}

/**
 * Download every original the library owes, past the originals' tenth, for
 * this process only. The engine refuses unless the daily cap is lifted on a
 * personal key, and the refusal reaches the caller.
 */
export function downloadEveryOriginalNow(host: DelegateHost): void {
  host.write('downloadEveryOriginalNow', () => host.engine.sync().downloadEveryOriginalNow());
}

/**
 * Draw an upgrade's catch-up at the install's own daily share, or put the slower pace back.
 */
export function setCatchUpFaster(host: DelegateHost, faster: boolean): void {
  host.write('setCatchUpFaster', () => host.engine.sync().setCatchUpFaster(faster));
}

/** Ask Garmin whether a pasted Personal key works, holding it in the engine
 *  for this process only when it does. Unreachable before the engine opens:
 *  nothing is known about the key then. */
export async function connectGarmin(host: DelegateHost, key: string): Promise<GarminKeyStatus> {
  if (!host.ready) return GarminKeyStatus.Unreachable;
  const status = await host.timedAsync('connectGarmin', () =>
    host.engine.sync().connectGarmin(key)
  );
  host.notify('settings');
  return status;
}

/** The replacement the last accepted key made on the library's Garmin source, read once. Nothing before the engine opens. */
export function takeGarminReplacement(host: DelegateHost): FfiSourceAdd | undefined {
  if (!host.ready) return undefined;
  return host.engine.sync().takeGarminReplacement();
}

/** The account behind the key held in the engine, read after a connect. Unreachable before the engine opens: no key is held then. */
export async function garminAccount(host: DelegateHost): Promise<GarminAccount | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('garminAccount', () => host.engine.sync().garminAccount());
}

/** Hand the engine the key the keychain gave back, unchecked. */
export function holdGarminKey(host: DelegateHost, key: string): void {
  host.write('holdGarminKey', () => {
    host.engine.sync().holdGarminKey(key);
    host.notify('settings');
  });
}

/** Forget the Garmin key in the engine. Nothing fetched with it is removed. */
export function clearGarminKey(host: DelegateHost): void {
  host.write('clearGarminKey', () => {
    host.engine.sync().clearGarminKey();
    host.notify('settings');
  });
}

/** Retry the Garmin rides the pull gave up on: the next pass lists them again.
 *  False when the engine is not open or no pass started, which it does not
 *  while one runs. It refers to the athlete's tap, so it is not held and
 *  replayed at open. */
export function retryGarminGivenUp(host: DelegateHost): boolean {
  if (!host.ready) return false;
  const running = host.timed('retryGarminGivenUp', () => host.engine.sync().retryGarminGivenUp());
  if (running) host.notify('sync');
  return running;
}

/** Whether an import job started, and the writer that refused it when it did not. A Garmin pass
 *  holding the library is waited out, so it is never the refusing writer. `heldBy` is absent when
 *  the engine is not open. */
export interface ImportStart {
  started: boolean;
  heldBy?: FfiWriterHolder | undefined;
}

/** Start importing the FIT files at `path`: a file, directory, zip or zip of zips. Refused with
 *  the holder when another import or a record restore runs. */
export function startImport(host: DelegateHost, path: string): ImportStart {
  if (!host.ready) return { started: false };
  const heldBy = host.timed('startImport', () => host.engine.sync().startImport(path));
  return { started: heldBy === undefined, heldBy };
}

function unstorableScan(): FfiImportScan {
  return {
    halt: new FfiImportHalt.Unstorable(),
    totals: {
      new: 0,
      enhances: 0,
      held: 0,
      notActivity: 0,
      unsupported: 0,
      unreadable: 0,
      copies: 0,
    },
    imported: false,
  };
}

/** Scan the file, directory or zip at `path`, storing nothing, for the preview to read. A
 *  single opened or shared file that scans as new is stored straight away. `displayName` is the
 *  name the athlete picked it under, which labels the run. Unstorable while
 *  the engine is closed. */
export async function scanImport(
  host: DelegateHost,
  path: string,
  origin: FfiImportOrigin,
  displayName?: string
): Promise<FfiImportScan> {
  if (!host.ready) return unstorableScan();
  return host.timedAsync('scanImport', () =>
    host.engine.sync().scanImport(path, origin, displayName)
  );
}

/** Scan the watch's FIT at `path` for the preview, storing nothing. Unstorable while the engine is
 *  closed. */
export async function scanWatchImport(
  host: DelegateHost,
  path: string,
  device: string,
  displayName: string | undefined,
  files: FfiWatchListedFile[]
): Promise<FfiImportScan> {
  if (!host.ready) return unstorableScan();
  return host.timedAsync('scanWatchImport', () =>
    host.engine.sync().scanWatchImport(path, device, displayName, files)
  );
}

/** What the library has of each file the watch `device` lists, newest first. Nothing while the
 *  engine is closed. */
export async function watchFiles(
  host: DelegateHost,
  device: string,
  files: FfiWatchListedFile[]
): Promise<FfiWatchFile[]> {
  if (!host.ready) return [];
  return host.timedAsync('watchFiles', () => host.engine.sync().watchFiles(device, files));
}

/** What importing a scanned run would do, in one read. Nothing while the engine is closed or when
 *  there is no such run. */
export function importSummary(host: DelegateHost, runId: number): FfiImportSummary | undefined {
  if (!host.ready) return undefined;
  return host.timed('importSummary', () => host.engine.sync().importSummary(runId));
}

/** What an import did, in one read. Nothing while the engine is closed or when there is no such
 *  run. */
export function importResult(host: DelegateHost, runId: number): FfiImportResult | undefined {
  if (!host.ready) return undefined;
  return host.timed('importResult', () => host.engine.sync().importResult(runId));
}

/** One page of an import's result under an outcome filter. Empty while the engine is closed. */
export function importResultPage(
  host: DelegateHost,
  runId: number,
  filter: FfiImportOutcomeFilter,
  reason: FfiImportReason | undefined,
  offset: number,
  limit: number
): FfiImportResultEntry[] {
  if (!host.ready) return [];
  return host.timed('importResultPage', () =>
    host.engine.sync().importResultPage(runId, filter, reason, offset, limit)
  );
}

/** One page of the entries a scanned run holds under a filter, newest start first, with the
 *  filter's count and, on the first page, its months. Nothing while the engine is closed or when
 *  there is no such run. */
export function importEntriesPage(
  host: DelegateHost,
  runId: number,
  filter: FfiImportFilter,
  offset: number,
  limit: number
): FfiImportEntriesPage | undefined {
  if (!host.ready) return undefined;
  return host.timed('importEntriesPage', () =>
    host.engine.sync().importEntriesPage(runId, filter, offset, limit)
  );
}

/** The import runs started last, newest first, with what each scanned and did and whether it was
 *  confirmed. Empty while the engine is closed. */
export function importHistory(host: DelegateHost, limit: number): FfiImportHistoryRun[] {
  if (!host.ready) return [];
  return host.timed('importHistory', () => host.engine.sync().importHistory(limit));
}

/** Drop a scanned import the athlete dismissed, with its entries. False when the engine is
 *  closed or the run is confirmed, still scanning or unknown. */
export function dropImportScan(host: DelegateHost, runId: number): boolean {
  if (!host.ready) return false;
  return host.timed('dropImportScan', () => host.engine.sync().dropImportScan(runId));
}

/** Store what a scanned import classed new or enhances. Not started when the engine is not open,
 *  and refused with the holder when another import or a record restore runs. */
export function confirmImport(host: DelegateHost, runId: number): ImportStart {
  if (!host.ready) return { started: false };
  const heldBy = host.timed('confirmImport', () => host.engine.sync().confirmImport(runId));
  return { started: heldBy === undefined, heldBy };
}

/** Go on with an import a kill left running, with nothing picked: a confirmed scan stores what it
 *  has not stored yet, any other import walks on from its next entry. Answers
 *  where its collection sits when a job started; null when none did or the engine is closed. */
export function resumeImport(host: DelegateHost): string | null {
  if (!host.ready) return null;
  return host.timed('resumeImport', () => host.engine.sync().resumeImport()) ?? null;
}

/** Whether the import reads a file of this name. False while the engine is closed. */
export function importReadsName(host: DelegateHost, name: string): boolean {
  if (!host.ready) return false;
  return host.timed('importReadsName', () => host.engine.sync().importReadsName(name));
}

/** Stop the import at its next file. What is stored stays. */
export function cancelImport(host: DelegateHost): void {
  if (!host.ready) return;
  host.timed('cancelImport', () => host.engine.sync().cancelImport());
}

/** The import's state, counts and failures; idle with zero counts while the engine is closed. */
export function importProgress(host: DelegateHost): FfiImportProgress {
  if (!host.ready) {
    return {
      phase: FfiImportPhase.Idle,
      seen: 0,
      stored: 0,
      alreadyStored: 0,
      linked: 0,
      ambiguous: 0,
      failed: 0,
      notActivity: 0,
      copies: 0,
      otherFormat: 0,
      skipped: 0,
      failures: [],
    };
  }
  return host.timed('importProgress', () => host.engine.sync().importProgress());
}

/** A webhook named this activity: the engine starts a Garmin pass when
 *  intervals.icu says Garmin supplied it. */
export function pullGarminForActivity(host: DelegateHost, activityId: string): boolean {
  if (!host.ready) return false;
  return host.timed('pullGarminForActivity', () =>
    host.engine.sync().pullGarminForActivity(activityId)
  );
}

/** What the activity offers from Garmin: a check, Garmin's own file, an undo of
 *  an earlier swap, or nothing. It makes no request, and is nothing before the
 *  engine opens. */
export async function garminSwapState(
  host: DelegateHost,
  activityId: string
): Promise<FfiSwapState> {
  if (!host.ready) return FfiSwapState.Hidden;
  return host.timedAsync('garminSwapState', () => host.engine.sync().garminSwapState(activityId));
}

/** Compare Garmin's original with intervals.icu's file, on the athlete's tap,
 *  and answer what the activity offers now. The engine remembers the answer. */
export async function garminSwapCheck(
  host: DelegateHost,
  activityId: string
): Promise<FfiSwapState> {
  if (!host.ready) return FfiSwapState.Hidden;
  return host.timedAsync('garminSwapCheck', () => host.engine.sync().garminSwapCheck(activityId));
}

/** What the last check of the activity found: Garmin's activity id, both files
 *  and the fields only Garmin's holds. It makes no request. */
export async function garminSwapMatch(
  host: DelegateHost,
  activityId: string
): Promise<FfiGarminMatch | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('garminSwapMatch', () => host.engine.sync().garminSwapMatch(activityId));
}

/** Replace intervals.icu's file for the activity with Garmin's original. */
export async function garminSwapReplace(
  host: DelegateHost,
  activityId: string
): Promise<FfiSwapResult> {
  if (!host.ready) return { outcome: FfiSwapOutcome.Failed };
  return host.timedAsync('garminSwapReplace', () =>
    host.engine.sync().garminSwapReplace(activityId)
  );
}

/** Put the file intervals.icu held before the swap back. */
export async function garminSwapUndo(
  host: DelegateHost,
  activityId: string
): Promise<FfiSwapResult> {
  if (!host.ready) return { outcome: FfiSwapOutcome.Failed };
  return host.timedAsync('garminSwapUndo', () => host.engine.sync().garminSwapUndo(activityId));
}

/** What the lift offers for its Garmin copy on intervals.icu: nothing, an
 *  update owed, current, or an undo. It makes no request. */
export async function garminUpdateState(
  host: DelegateHost,
  activityId: string
): Promise<FfiGarminUpdateState> {
  if (!host.ready) return FfiGarminUpdateState.Hidden;
  return host.timedAsync('garminUpdateState', () =>
    host.engine.sync().garminUpdateState(activityId)
  );
}

/** Put the phone's sets into intervals.icu's Garmin copy of the lift, on the
 *  athlete's tap. Undo is `garminSwapUndo`. */
export async function garminUpdateSend(
  host: DelegateHost,
  activityId: string
): Promise<FfiSwapResult> {
  if (!host.ready) return { outcome: FfiSwapOutcome.Failed };
  return host.timedAsync('garminUpdateSend', () => host.engine.sync().garminUpdateSend(activityId));
}

/** Start the pull of every source the library has connected, naming the ones
 *  started, the phone stores the app is to read and the ones refused with why.
 *  Null when the engine is not open. */
export function pullAll(host: DelegateHost, trigger: FfiPullTrigger): FfiPullAll | null {
  if (!host.ready) return null;
  const pulled = host.timed('pullAll', () => host.engine.sync().pullAll(trigger)) as FfiPullAll;
  if (pulled.started.length > 0) host.notify('sync');
  return pulled;
}

/** Start a sync. Returns instantly, naming why when it refuses so a caller can
 *  tell a held slot from a missing credential. Progress surfaces through
 *  `getSyncStatus`. `force` fetches the athlete profile whatever its age;
 *  without it the engine asks for the profile at most once in six hours.
 *  Inside a refusal's cooldown it answers held with the time the cooldown
 *  ends, sends nothing, and the engine starts the sync itself then. */
export function syncNow(host: DelegateHost, force: boolean): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  const result = host.timed('syncNow', () => host.engine.sync().syncNow(force)) as FfiStartResult;
  if (hasStarted(result)) host.notify('sync');
  return result;
}

/** Fetch and store one date window of activities. Returns instantly, naming why
 *  when it refuses. The feed asks for windows older than the default sync
 *  covers. */
export function syncActivitiesWindow(
  host: DelegateHost,
  oldest: string,
  newest: string
): FfiStartOutcome {
  if (!host.ready) return FfiStartOutcome.NotReady;
  const outcome = host.timed('syncActivitiesWindow', () =>
    host.engine.sync().syncActivitiesWindow(oldest, newest)
  ) as FfiStartOutcome;
  if (hasStarted(outcome)) host.notify('sync');
  return outcome;
}

/** What a date range holds: nothing, a download still owed, or every activity
 *  in it local and current. A chart drawing an empty axis cannot say why on its
 *  own, and "no data" was the answer for both of the first two.
 *
 *  An engine that is not open yet answers `NotFetched`: nothing is known about
 *  the range either way, and `Empty` would be a claim. */
export function rangeCoverage(host: DelegateHost, oldest: string, newest: string): RangeCoverage {
  if (!host.ready) return RangeCoverage.NotFetched;
  return host.timed('rangeCoverage', () =>
    host.engine.sync().rangeCoverage(oldest, newest)
  ) as RangeCoverage;
}

/** How much of the signed-in athlete's library is on the device: the activity
 *  pages and the GPS tracks, each as stored against upstream. Every other
 *  progress figure is the running pass's own queue, which says nothing about
 *  the rides no pass has queued.
 *
 *  An engine that is not open yet answers zeros, which every surface reads as
 *  nothing to report. */
export function libraryCoverage(host: DelegateHost): LibraryCoverage {
  if (!host.ready) return NOTHING_KNOWN;
  return host.timed('libraryCoverage', () =>
    host.engine.sync().libraryCoverage()
  ) as LibraryCoverage;
}

const NOTHING_KNOWN: LibraryCoverage = {
  upstream: 0,
  fetched: 0,
  tracksUpstream: 0,
  tracksStored: 0,
};

/** Ask Rust to fetch and store a power curve. The verdict says whether waiting
 *  helps: `Busy` is the same curve already in flight, `NotConfigured` is no
 *  credential and never becomes one by asking again. */
export function syncPowerCurve(host: DelegateHost, sport: string, days: number): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncPowerCurve', () => host.engine.sync().syncPowerCurve(sport, days));
}

/** Ask Rust to fetch and store a pace curve. `gap` is honoured for running only. */
export function syncPaceCurve(
  host: DelegateHost,
  sport: string,
  days: number,
  gap: boolean
): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncPaceCurve', () => host.engine.sync().syncPaceCurve(sport, days, gap));
}

/** Ask Rust to fetch and store an activity's work/recovery intervals. */
export function syncActivityIntervals(host: DelegateHost, activityId: string): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncActivityIntervals', () =>
    host.engine.sync().syncActivityIntervals(activityId)
  );
}

/** Ask Rust to refresh the calendar events in a date window. */
export function syncCalendarEvents(
  host: DelegateHost,
  oldest: string,
  newest: string
): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncCalendarEvents', () =>
    host.engine.sync().syncCalendarEvents(oldest, newest)
  );
}

/** Ask Rust to fetch and store an activity's streams for a series selection.
 *  The types string is the cache key, so callers must pass it consistently. */
export function syncActivityStreams(
  host: DelegateHost,
  activityId: string,
  types: string
): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncActivityStreams', () =>
    host.engine.sync().syncActivityStreams(activityId, types)
  );
}

/** Ask Rust to fetch and store an activity's full detail body. */
export function syncActivityDetail(host: DelegateHost, activityId: string): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  return host.timed('syncActivityDetail', () => host.engine.sync().syncActivityDetail(activityId));
}

/** Ask Rust to fetch what one activity still lacks for a screen that opens
 *  with no network, resolving with whether it lacks nothing afterwards. */
export async function readyActivityBodies(
  host: DelegateHost,
  activityId: string
): Promise<boolean> {
  if (!host.ready) return false;
  return host.timedAsync('readyActivityBodies', () =>
    host.engine.sync().readyActivityBodies(activityId)
  );
}

/** What a search of the athlete's account takes: the feed's own filter. */
export type RemoteActivityQuery = Pick<
  FfiActivityBodiesQuery,
  | 'needle'
  | 'sportFamilies'
  | 'oldestTs'
  | 'newestTs'
  | 'minDistance'
  | 'maxDistance'
  | 'minMovingTime'
  | 'maxMovingTime'
>;

/**
 * Search the athlete's account for the activities the library does not hold,
 * under the feed's filter. Resolves `Unavailable` before the engine opens, and
 * `Failed` rather than throwing when the request does not complete.
 */
export async function searchRemoteActivities(
  host: DelegateHost,
  query: RemoteActivityQuery
): Promise<FfiRemoteActivitySearch> {
  const none = { rows: [], fetched: 0, capped: false };
  if (!host.ready) return { status: FfiRemoteSearchStatus.Unavailable, ...none };
  try {
    return await host.timedAsync('searchRemoteActivities', () =>
      host.engine.sync().searchRemoteActivities({ ...query, offset: 0, filters: NO_FEED_FILTERS })
    );
  } catch {
    return { status: FfiRemoteSearchStatus.Failed, ...none };
  }
}

/** Ask Rust to fetch the `time` streams the section maths needs. Activities
 *  that already have one are skipped inside Rust. */
export function syncTimeStreams(host: DelegateHost, activityIds: string[]): FfiStartResult {
  if (!host.ready) return startResult(FfiStartOutcome.NotReady);
  // Nothing asked for is no work, not a refusal to do it.
  if (activityIds.length === 0) return startResult(FfiStartOutcome.NotOwed);
  return host.timed('syncTimeStreams', () => host.engine.sync().syncTimeStreams(activityIds));
}

/**
 * Soft-cancel the running sync.
 *
 * Guarded, not written: a cancel held from before the engine opened refers to
 * a sync that never started, and replaying it would cancel the launch sync the
 * athlete did start.
 */
export function cancelSync(host: DelegateHost): void {
  if (!host.ready) return;
  host.timed('cancelSync', () => host.engine.sync().cancel());
  host.notify('sync');
}

/**
 * How many on-demand bodies Rust has stored this session.
 *
 * An on-demand fetch settles on a Rust thread, which cannot reach the
 * TypeScript listener map, so a reader waiting on a body watches this count and
 * fans a change out over the engine channel when it moves. Zero before the
 * engine is ready, which reads as "nothing has landed yet".
 */
export function getBodiesStored(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('getBodiesStored', () => host.engine.sync().bodiesStored());
}

/** Current status snapshot (null before the engine is ready). */
export function getSyncStatus(host: DelegateHost): SyncStatus | null {
  if (!host.ready) return null;
  return (host.timed('getSyncStatus', () => host.engine.sync().getSyncStatus()) ??
    null) as SyncStatus | null;
}
