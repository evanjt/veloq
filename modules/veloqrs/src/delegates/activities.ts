/**
 * Activity delegates.
 *
 * Wraps activity CRUD, GPS track access, activity metrics, time streams, and
 * debug clone helpers. Most mutations emit notifications on the 'activities',
 * 'groups', and 'sections' channels because adding or removing activities
 * invalidates all three caches downstream.
 */

import type {
  ActivitySportMapping,
  FfiGivenUpTracks,
  FfiActivityBody,
  FfiActivityDetailData,
  FfiActivityEdit,
  FfiActivityEditField,
  FfiActivityPlaces,
  FfiActivityIndicator,
  FfiActivityNewGround,
  FfiActivitySectionCounts,
  FfiActivityNotification,
  FfiPulledRideEntry,
  FfiActivityGone,
  FfiActivityRecord,
  FfiActivityRouteHighlight,
  FfiActivityStreams,
  FfiActivityBodiesQuery,
  FfiFeedCard,
  FfiFeedCardsPage,
  FfiFeedDateSpan,
  FfiFeedFilterBounds,
  FfiSportFamily,
  FfiFeedFilters,
  FfiHealthSessionOutcome,
  FfiLabelChange,
  FfiLibraryLabel,
  FfiLoggedStep,
  FfiPreviewTrack,
  FfiSourceKind,
  FfiStrengthCardSummary,
  FfiTerrainPose,
} from '../generated/veloqrs';
import {
  FfiActivityRead_Tags,
  FfiHealthSessionOutcome_Tags,
  WindowClass,
} from '../generated/veloqrs';
import { validateId } from '../conversions';
import type { DelegateHost } from './host';

export async function addActivities(
  host: DelegateHost,
  activityIds: string[],
  allCoords: number[],
  offsets: number[],
  sportTypes: string[],
  elevations: number[]
): Promise<void> {
  host.write('addActivities', () => {
    host.engine.activities().add(activityIds, allCoords, offsets, sportTypes, elevations);
    host.notifyAll('activities', 'groups');
  });
}

/**
 * Store the track, feed body and metrics together, or leave none of them, and
 * answer the key the ride is stored under. The track is read from the FIT at
 * `fitPath` inside Rust, so no position crosses this boundary. A manual entry
 * passes no path and gets a row with no track. A ride another source already
 * stored is joined to that row, whose key is the answer. Null when the engine
 * is closed.
 */
export async function saveProvisionalActivity(
  host: DelegateHost,
  activityId: string,
  fitPath: string | undefined,
  body: FfiActivityBody
): Promise<string | null> {
  if (!host.ready) return null;
  validateId(activityId, 'activity ID');
  const stored = await host.timed('saveProvisionalActivity', () =>
    host.engine.activities().saveProvisional(activityId, fitPath, body)
  );
  host.notifyAll('activities', 'groups');
  return stored;
}

/** A recording always returns to the same local activity on a save retry. */
export function provisionalActivityId(host: DelegateHost, recordingId: string): string {
  if (!host.ready) return '';
  validateId(recordingId, 'recording ID');
  return host.timed('provisionalActivityId', () =>
    host.engine.activities().provisionalId(recordingId)
  );
}

/**
 * Keeps when each followed step of a saved recording began and ended. Answers false when the log
 * was too large to keep, and the activity stands either way.
 */
export function storePlanStepLog(
  host: DelegateHost,
  activityId: string,
  steps: FfiLoggedStep[]
): boolean {
  if (!host.ready) return false;
  validateId(activityId, 'activity ID');
  const kept = host.timed('storePlanStepLog', () =>
    host.engine.activities().storePlanStepLog(activityId, steps)
  );
  host.notifyAll('activities');
  return kept;
}

export function getActivityIds(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.timed('getActivityIds', () => host.engine.activities().getIds());
}

/**
 * The tracks a GPS pass still owes between two local days (`YYYY-MM-DD`,
 * inclusive), newest first, in the shape the download takes. Tracks the engine
 * holds, refused for good or gave up on are left out.
 */
export function getGpsFetchCandidates(
  host: DelegateHost,
  oldest: string,
  newest: string
): ActivitySportMapping[] {
  if (!host.ready) return [];
  return host.timed('getGpsFetchCandidates', () =>
    host.engine.activities().getGpsFetchCandidates(oldest, newest)
  );
}

/**
 * The activities whose track the engine has given up on, newest first, each
 * with its stored name and local start. Refused tracks are not listed.
 */
export function getGivenUpTracks(host: DelegateHost): FfiGivenUpTracks {
  if (!host.ready) return { tracks: [] };
  return host.timed('getGivenUpTracks', () => host.engine.activities().getGivenUpTracks());
}

/**
 * Whether the library already holds this activity.
 *
 * One boolean, answered from the engine's in-memory metadata. Asking
 * `getActivityIds().includes(id)` lifted every id string across the bridge to
 * decide the same thing.
 */
export function hasActivity(host: DelegateHost, activityId: string): boolean {
  if (!host.ready) return false;
  validateId(activityId, 'activity ID');
  return host.timed('hasActivity', () => host.engine.activities().has(activityId));
}

export function getActivityCount(host: DelegateHost): number {
  if (!host.ready) return 0;
  return host.timed('getActivityCount', () => host.engine.activities().getCount());
}

/**
 * The stored track, coordinate-encoded. Put it through `decodeCoords`.
 *
 * An empty buffer is both "no such activity" and "a track with no points", the
 * same as the section line and the representative route, and the decoder answers `[]`
 * to either.
 */
export function getGpsTrack(host: DelegateHost, activityId: string): ArrayBuffer {
  if (!host.ready) return new Uint8Array().buffer;
  validateId(activityId, 'activity ID');
  return host.timed('getGpsTrack', () => host.engine.activities().getGpsTrack(activityId));
}

/**
 * One feed card's preview line, coordinate-encoded. Put it through
 * `decodeCoords`. Undefined when the activity has no signature to draw.
 */
export function getPreviewTrack(
  host: DelegateHost,
  activityId: string
): FfiPreviewTrack | undefined {
  if (!host.ready) return undefined;
  validateId(activityId, 'activity ID');
  return host.timed('getPreviewTrack', () => host.engine.activities().getPreviewTrack(activityId));
}

export function setTimeStreams(
  host: DelegateHost,
  streams: { activityId: string; times: number[] }[]
): void {
  if (streams.length === 0) return;

  const activityIds: string[] = [];
  const allTimes: number[] = [];
  const offsets: number[] = [0];

  for (const stream of streams) {
    activityIds.push(stream.activityId);
    allTimes.push(...stream.times);
    offsets.push(allTimes.length);
  }

  host.write('setTimeStreams', () =>
    host.engine.activities().setTimeStreams(activityIds, allTimes, offsets)
  );
}

export function getActivitiesMissingTimeStreams(
  host: DelegateHost,
  activityIds: string[]
): string[] {
  if (!host.ready || activityIds.length === 0) return [];
  return host.timed('getActivitiesMissingTimeStreams', () =>
    host.engine.activities().getMissingTimeStreams(activityIds)
  );
}

/// A refusal carries the sections that hold the activity as their geometry
/// reference, so the caller can name them.
export type RemoveActivityResult = { ok: true } | { ok: false; reason: string };

export function removeActivity(host: DelegateHost, activityId: string): RemoveActivityResult {
  if (!host.ready) return { ok: false, reason: 'engine not ready' };
  try {
    host.timed('removeActivity', () => host.engine.activities().remove(activityId));
    host.notifyAll('activities', 'groups', 'sections');
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Set the athlete's name, sport, description and effort on one activity, each undefined for the
 * source's value. Only the fields in `changed` are written, over what the activity holds now.
 * Whether the edit was stored. A new sport settles the library's curves again, so the write runs on
 * a worker thread and resolves when it is done.
 */
export async function setActivityEdit(
  host: DelegateHost,
  activityId: string,
  edit: FfiActivityEdit,
  changed: FfiActivityEditField[]
): Promise<boolean> {
  if (!host.ready) return false;
  try {
    validateId(activityId, 'activityId');
    await host.timedAsync('setActivityEdit', () =>
      host.engine.activities().setActivityEdit(activityId, edit, changed)
    );
    host.notifyAll('activities');
    return true;
  } catch (e) {
    console.warn('[EngineClient] Failed to store the edit of an activity:', e);
    return false;
  }
}

/** A pairing or parting's answer: the key the activity is held under, or why it was refused. */
export type LiftPairingWrite =
  { ok: true; key: string } | { ok: false; reason: LiftPairingRefusal; detail: string };

/** Why the engine refused a pairing or a parting, as a code the app words in the athlete's language. */
export type LiftPairingRefusal =
  'notPhoneLift' | 'notPartner' | 'notPaired' | 'noFile' | 'notReady' | 'other';

/** The code of the engine's sentence for a refusal, `other` for one it does not know. */
export function liftPairingRefusalOf(sentence: string): LiftPairingRefusal {
  if (sentence.includes('is not a lift this phone recorded')) return 'notPhoneLift';
  if (sentence.includes('cannot be paired with that activity')) return 'notPartner';
  if (sentence.includes('is not a pair')) return 'notPaired';
  if (sentence.includes('has no file of its own')) return 'noFile';
  return 'other';
}

function refused(e: unknown): LiftPairingWrite {
  const detail = refusalOf(e);
  return { ok: false, reason: liftPairingRefusalOf(detail), detail };
}

/**
 * Announce a pairing or a parting. The set table of each key it touched and the
 * strength totals read the parsed sets, so each key is announced as parsed, and
 * the lists that hold the rows hear of the store.
 */
function announceLiftChange(host: DelegateHost, keys: string[]): void {
  for (const key of new Set(keys)) host.announce('fitParsed', key);
  host.announce('activitiesStored');
}

/**
 * Pair the lift this phone recorded with a recording of the same workout from elsewhere on its
 * day. The pair is held under the partner's key, which the answer names.
 */
export async function pairLift(
  host: DelegateHost,
  phoneId: string,
  partnerId: string
): Promise<LiftPairingWrite> {
  if (!host.ready) return { ok: false, reason: 'notReady', detail: 'engine not ready' };
  try {
    validateId(phoneId, 'phoneId');
    validateId(partnerId, 'partnerId');
    const key = await host.timedAsync('pairLift', () =>
      host.engine.activities().pairLift(phoneId, partnerId)
    );
    announceLiftChange(host, [phoneId, partnerId, key]);
    return { ok: true, key };
  } catch (e) {
    return refused(e);
  }
}

/** Part a paired lift. The answer names the key the recording that left is stored under. */
export async function partLift(host: DelegateHost, activityId: string): Promise<LiftPairingWrite> {
  if (!host.ready) return { ok: false, reason: 'notReady', detail: 'engine not ready' };
  try {
    validateId(activityId, 'activityId');
    const key = await host.timedAsync('partLift', () =>
      host.engine.activities().partLift(activityId)
    );
    announceLiftChange(host, [activityId, key]);
    return { ok: true, key };
  } catch (e) {
    return refused(e);
  }
}

/**
 * Where one activity sits: this phone's copy and every service or store, with each one's status,
 * read on a Rust thread. Undefined before the engine opens.
 */
export async function activityPlaces(
  host: DelegateHost,
  activityId: string
): Promise<FfiActivityPlaces | undefined> {
  if (!host.ready) return undefined;
  validateId(activityId, 'activityId');
  return host.timedAsync('activityPlaces', () =>
    host.engine.activities().activityPlaces(activityId)
  );
}

/** A label write's answer, or the engine's sentence for why it refused. */
export type LabelWrite<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * The engine's words for a refusal. Across the binding an error's `message` is
 * the variant's name, and the sentence is in `inner.msg`.
 */
function refusalOf(e: unknown): string {
  const msg = (e as { inner?: { msg?: unknown } } | null)?.inner?.msg;
  if (typeof msg === 'string') return msg;
  return e instanceof Error ? e.message : String(e);
}

function labelWrite<T>(host: DelegateHost, name: string, run: () => T): LabelWrite<T> {
  if (!host.ready) return { ok: false, reason: 'engine not ready' };
  try {
    const value = host.timed(name, run);
    host.notifyAll('activities');
    return { ok: true, value };
  } catch (e) {
    return { ok: false, reason: refusalOf(e) };
  }
}

/**
 * Add labels to activities and take labels off them, as one change that writes every activity or
 * none. Answers, per label, the activities it changed, which an undo reverses.
 */
export function setActivityLabels(
  host: DelegateHost,
  activityIds: string[],
  add: string[],
  remove: string[]
): LabelWrite<FfiLabelChange[]> {
  return labelWrite(host, 'setActivityLabels', () =>
    host.engine.activities().setActivityLabels(activityIds, add, remove)
  );
}

/** Rename a label everywhere, merging it into `to` when that is held. The activities it changed. */
export function renameLabel(host: DelegateHost, from: string, to: string): LabelWrite<string[]> {
  return labelWrite(host, 'renameLabel', () => host.engine.activities().renameLabel(from, to));
}

/** Take a label off every activity. The activities that carried it. */
export function removeLabel(host: DelegateHost, label: string): LabelWrite<string[]> {
  return labelWrite(host, 'removeLabel', () => host.engine.activities().removeLabel(label));
}

/** Every label of the library with how many activities carry it, the most used first. */
export function getLibraryLabels(host: DelegateHost): FfiLibraryLabel[] {
  if (!host.ready) return [];
  return host.timed('libraryLabels', () => host.engine.activities().libraryLabels());
}

/**
 * Whether an outcome wrote or linked a ride. A session the engine holds already
 * or refuses changed nothing.
 */
function wroteRide(outcome: FfiHealthSessionOutcome): boolean {
  return (
    outcome.tag !== FfiHealthSessionOutcome_Tags.AlreadyHeld &&
    outcome.tag !== FfiHealthSessionOutcome_Tags.Refused
  );
}

/**
 * Hand the engine one exercise session from a health platform's store. Throws
 * while the engine is not open or when the store fails, so a read never moves
 * its token past a session that was not stored. A session that does not parse
 * is answered `Refused` and the read goes on. Returns whether a ride was
 * written or linked.
 */
export function storeHealthSession(
  host: DelegateHost,
  source: FfiSourceKind,
  sessionJson: string
): boolean {
  if (!host.ready) throw new Error('engine not ready');
  const outcome = host.timed('storeHealthSession', () =>
    host.engine.activities().storeHealthSession(source, sessionJson)
  );
  const changed = wroteRide(outcome);
  if (changed) host.notifyAll('activities', 'groups', 'sections');
  return changed;
}

/**
 * Hand the engine a page of exercise sessions from a health platform's store,
 * stored on a worker thread with the page's curves and fitness worked out
 * once. Rejects while the engine is not open or when the store fails, so a read
 * never moves its token past a page that was not stored. A session that does
 * not parse is answered `Refused` at its place and the rest are stored.
 * Resolves to the outcome of each session, in the page's order.
 */
export async function storeHealthSessions(
  host: DelegateHost,
  source: FfiSourceKind,
  sessionJsons: string[]
): Promise<FfiHealthSessionOutcome[]> {
  if (!host.ready) throw new Error('engine not ready');
  if (sessionJsons.length === 0) return [];
  const outcomes = await host.timedAsync('storeHealthSessions', () =>
    host.engine.activities().storeHealthSessions(source, sessionJsons)
  );
  if (outcomes.some(wroteRide)) {
    host.notifyAll('activities', 'groups', 'sections');
  }
  return outcomes;
}

/**
 * Take a deleted platform session off the library, on a worker thread. Rejects while the engine is
 * not open.
 */
export async function removeHealthSession(
  host: DelegateHost,
  source: FfiSourceKind,
  recordId: string
): Promise<boolean> {
  if (!host.ready) throw new Error('engine not ready');
  const removed = await host.timedAsync('removeHealthSession', () =>
    host.engine.activities().removeHealthSession(source, recordId)
  );
  if (removed) host.notifyAll('activities', 'groups', 'sections');
  return removed;
}

/**
 * The record ids of the health store's sessions stored within the last two
 * days, newest first, which a read hands over again. Throws while the engine is
 * not open.
 */
export function recentHealthSessions(
  host: DelegateHost,
  source: FfiSourceKind,
  nowUnix: number
): string[] {
  if (!host.ready) throw new Error('engine not ready');
  return host.timed('recentHealthSessions', () =>
    host.engine.activities().recentHealthSessions(source, nowUnix)
  );
}

/**
 * Settle the source's held sessions that a full read of the range did not
 * deliver. Returns how many rides were removed.
 */
export async function settleUnseenHealthSessions(
  host: DelegateHost,
  source: FfiSourceKind,
  seenIds: string[],
  fromUnix: number,
  toUnix: number
): Promise<number> {
  if (!host.ready) throw new Error('engine not ready');
  const removed = await host.timedAsync('settleUnseenHealthSessions', () =>
    host.engine.activities().settleUnseenHealthSessions(source, seenIds, fromUnix, toUnix)
  );
  // A removed row leaves the feed, the groups it sat in and the sections it was
  // detected on, so each of those is announced as the engine announces a removal.
  if (removed > 0) {
    host.announce('activitiesStored');
    host.announce('groupsChanged');
    host.announce('detectionApplied');
  }
  return removed;
}

export function debugCloneActivity(host: DelegateHost, sourceId: string, count: number): number {
  if (!host.ready) return 0;
  const created = host.timed('debugCloneActivity', () =>
    host.engine.activities().debugClone(sourceId, count)
  );
  if (created > 0) {
    host.notifyAll('activities', 'groups', 'sections');
  }
  return created;
}

export interface ActivityHighlightsBundle {
  indicators: FfiActivityIndicator[];
  routeHighlights: FfiActivityRouteHighlight[];
  newGround: FfiActivityNewGround[];
  /** One row per strength activity among the ids, with what its feed card paints. */
  strengthCards: FfiStrengthCardSummary[];
  /** Each activity's sections counted by card, a section crossed both ways once. */
  sectionCounts: FfiActivitySectionCounts[];
}

/**
 * Single-call bundle of section indicators, route highlights, new-ground
 * coverage and strength cards for a batch of activity IDs. Replaces the two-FFI sequence in
 * `useActivitySectionHighlights`.
 */
export function getActivityHighlightsBundle(
  host: DelegateHost,
  activityIds: string[]
): ActivityHighlightsBundle {
  if (!host.ready || activityIds.length === 0) {
    return {
      indicators: [],
      routeHighlights: [],
      newGround: [],
      strengthCards: [],
      sectionCounts: [],
    };
  }
  return host.timed('getActivityHighlightsBundle', () =>
    host.engine.activities().getHighlightsBundle(activityIds)
  );
}

/**
 * Every read the activity detail screen paints with, in one round-trip:
 * engine counts, route groups, matched and custom sections, encounters,
 * indicator highlights, per-section traces and the sections this activity
 * holds the record on.
 */
export function getActivityDetailData(
  host: DelegateHost,
  activityId: string,
  minRouteActivities: number
): FfiActivityDetailData | undefined {
  if (!host.ready || !activityId) return undefined;
  return host.timed('getActivityDetailData', () =>
    host.engine.activities().getDetailData(activityId, minRouteActivities)
  );
}

/**
 * The 3D angle the engine keeps for an activity in a window class: the stored one, or one it chooses now on its
 * elevation grid and stores, off the JS thread. Undefined when the engine is closed, the activity
 * has no track or an elevation tile cannot be had.
 */
export async function resolveTerrainPose(
  host: DelegateHost,
  activityId: string,
  windowClass: 'sheet' | 'panel'
): Promise<FfiTerrainPose | undefined> {
  if (!host.ready || !activityId) return undefined;
  const engineClass = windowClass === 'panel' ? WindowClass.Panel : WindowClass.Sheet;
  return host.timedAsync('resolveTerrainPose', () =>
    host.engine.activities().resolveTerrainPose(activityId, engineClass)
  );
}

export interface ActivityBodyInput {
  activityId: string;
  /** Start time as epoch seconds. */
  date: number;
  /** The untyped intervals.icu activity payload. */
  raw: string;
}

/**
 * Store untyped activity bodies. Demo seeding writes the same table a live
 * sync fills, so every downstream read is identical in both modes.
 */
export function upsertActivityBodies(host: DelegateHost, rows: ActivityBodyInput[]): void {
  if (rows.length === 0) return;
  host.write('upsertActivityBodies', () =>
    host.engine.activities().upsertActivityBodies(
      rows.map((r) => ({
        activityId: r.activityId,
        date: r.date,
        raw: r.raw,
      }))
    )
  );
}

/**
 * One stored activity typed as the detail screen reads it, or null when the
 * engine has not got it.
 *
 * `activity_bodies` is keyed by the id, so this is a primary-key lookup. A
 * caller after one activity uses this rather than a window read.
 */
export function getActivityRecord(
  host: DelegateHost,
  activityId: string
): FfiActivityRecord | null {
  if (!host.ready) return null;
  validateId(activityId, 'activity ID');
  return host.timed(
    'getActivityRecord',
    () => host.engine.activities().getActivityRecord(activityId) ?? null
  );
}

/** Why an activity the detail screen asked for has no record to open. */
export type ActivityAbsence =
  { kind: 'removed'; gone: FfiActivityGone } | { kind: 'detailsLost'; gone: FfiActivityGone };

/**
 * Why an activity has no record, when the engine knows: it was removed, or its
 * stored details were damaged and no copy is left. Null for an activity that
 * is held or not yet downloaded, where a download may still fill it.
 */
export function getActivityAbsence(host: DelegateHost, activityId: string): ActivityAbsence | null {
  if (!host.ready) return null;
  validateId(activityId, 'activity ID');
  return host.timed('getActivityAbsence', () => {
    const read = host.engine.activities().getActivityRead(activityId);
    switch (read.tag) {
      case FfiActivityRead_Tags.Removed:
        return { kind: 'removed', gone: read.inner.gone };
      case FfiActivityRead_Tags.DetailsLost:
        return { kind: 'detailsLost', gone: read.inner.gone };
      default:
        return null;
    }
  });
}

/**
 * Every activity in an inclusive timestamp window as a feed card, newest
 * first, typed by the engine from the stored body. Empty when the engine is
 * not ready.
 */
export function getFeedCards(
  host: DelegateHost,
  oldestTs: number,
  newestTs: number
): FfiFeedCard[] {
  if (!host.ready) return [];
  return host.timed(
    'getFeedCards',
    () => host.engine.activities().getFeedCards(windowQuery(oldestTs, newestTs)).cards
  );
}

/** Filters that pass every row. */
export const NO_FEED_FILTERS: FfiFeedFilters = {
  figures: [],
  sports: [],
  devices: [],
  flags: [],
  labels: [],
};

function windowQuery(oldestTs: number, newestTs: number): FfiActivityBodiesQuery {
  return { oldestTs, newestTs, needle: '', sportFamilies: [], offset: 0, filters: NO_FEED_FILTERS };
}

/** A feed search: the text and the chip, paged, over every stored activity. */
export type FeedCardsSearch = Pick<
  FfiActivityBodiesQuery,
  | 'needle'
  | 'sportFamilies'
  | 'offset'
  | 'limit'
  | 'oldestTs'
  | 'newestTs'
  | 'minDistance'
  | 'maxDistance'
  | 'minMovingTime'
  | 'maxMovingTime'
> & { filters?: Partial<FfiFeedFilters> };

/**
 * The feed's search and sport family chips over every stored activity as
 * cards, newest first, with the count of everything matched. The same engine
 * read as the windowed feed with no window, so a search reaches activities no
 * loaded window holds. Undefined when the engine is not ready.
 */
export function searchFeedCards(
  host: DelegateHost,
  query: FeedCardsSearch
): FfiFeedCardsPage | undefined {
  if (!host.ready) return undefined;
  return host.timed('searchFeedCards', () =>
    host.engine.activities().getFeedCards({
      ...query,
      filters: { ...NO_FEED_FILTERS, ...query.filters },
    })
  );
}

/** The first and last stored start, read without the filter ranges. */
export function getFeedDateSpan(host: DelegateHost): FfiFeedDateSpan | undefined {
  if (!host.ready) return undefined;
  return host.timed('getFeedDateSpan', () => host.engine.activities().getFeedDateSpan());
}

/** The span of the library the feed's filter bars draw across, as the engine reads it. */
export function getFeedFilterBounds(
  host: DelegateHost,
  sportFamilies: FfiSportFamily[] = []
): FfiFeedFilterBounds | undefined {
  if (!host.ready) return undefined;
  return host.timed('getFeedFilterBounds', () =>
    host.engine.activities().getFeedFilterBounds(sportFamilies)
  );
}

/** One activity's display name, as the engine knows it. */
export interface ActivityName {
  activityId: string;
  name: string;
  /** Start time as epoch seconds. */
  date: number;
}

/**
 * Display names for a batch of activity ids, in the order asked for.
 *
 * Ids the engine has no name for are absent rather than carrying an empty
 * string, so a caller can tell "no name" from "a blank name" and fall back to
 * the id. Batched because the callers draw a row at a time and a call per id
 * is a blocking FFI hop each.
 */
export function getActivityNames(host: DelegateHost, activityIds: string[]): ActivityName[] {
  if (!host.ready || activityIds.length === 0) return [];
  return (
    host
      .timed('getActivityNames', () => host.engine.activities().getActivityNames(activityIds))
      ?.map((row) => ({
        activityId: row.activityId,
        name: row.name,
        date: Number(row.date),
      })) ?? []
  );
}

/**
 * An activity's chart series for a series selection, as float buffers, or null
 * when it has not been fetched or has aged out of the bounded cache. The
 * engine has parsed the stored body, so nothing here parses text.
 */
export function getActivityStreams(
  host: DelegateHost,
  activityId: string,
  types: string
): FfiActivityStreams | null {
  if (!host.ready) return null;
  return (
    host.timed('getActivityStreams', () =>
      host.engine.activities().getActivityStreams(activityId, types)
    ) ?? null
  );
}

/**
 * The series the detail screen reads, as the engine keeps the list. Empty
 * until the engine is up, which a caller treats as not yet known.
 */
export function detailStreamTypes(host: DelegateHost): string[] {
  if (!host.ready) return [];
  return host.engine.activities().detailStreamTypes();
}

export interface CalendarEventBodyInput {
  eventId: string;
  /** Event day as epoch seconds. */
  date: number;
  raw: string;
}

/** Store an activity's interval payload directly, for demo seeding. */
export function setIntervalBody(host: DelegateHost, activityId: string, raw: string): void {
  host.write('setIntervalBody', () => host.engine.activities().setIntervalBody(activityId, raw));
}

/** Store a curve payload directly, for demo seeding. */
export function setCurveBody(
  host: DelegateHost,
  kind: 'power' | 'pace',
  sport: string,
  days: number,
  gap: boolean,
  raw: string
): void {
  host.write('setCurveBody', () =>
    host.engine.activities().setCurveBody(kind, sport, days, gap, raw)
  );
}

/** Replace the calendar events in a window, for demo seeding. */
export function replaceCalendarEvents(
  host: DelegateHost,
  oldestTs: number,
  newestTs: number,
  rows: CalendarEventBodyInput[]
): void {
  const events = rows.map((r) => ({ eventId: r.eventId, date: r.date, raw: r.raw }));
  host.write('replaceCalendarEvents', () =>
    host.engine.activities().replaceCalendarEvents(oldestTs, newestTs, events)
  );
}

/**
 * What one activity was worth: the title and body a lock screen shows, and the
 * same finding whole for a screen.
 *
 * The engine reads the kinds the athlete has on from the stored choices; the
 * master switch is the caller's, which has already decided to post.
 *
 * Null before the engine opens, and on an install where no templates have
 * been pushed yet, which is a body of raw keys avoided rather than a failure.
 */
export function activityNotification(
  host: DelegateHost,
  activityId: string,
  activityName: string
): FfiActivityNotification | null {
  if (!host.ready) return null;
  validateId(activityId, 'activity ID');
  return (
    host.timed('activityNotification', () =>
      host.engine.activities().activityNotification(activityId, activityName)
    ) ?? null
  );
}

/**
 * The title and body the engine recorded when it announced a pulled Garmin
 * ride, the entry the app posts. Null before the engine opens, and when none
 * was recorded for the ride.
 */
export function pulledRideEntry(host: DelegateHost, activityId: string): FfiPulledRideEntry | null {
  if (!host.ready) return null;
  validateId(activityId, 'activity ID');
  return (
    host.timed('pulledRideEntry', () => host.engine.activities().pulledRideEntry(activityId)) ??
    null
  );
}

/**
 * Record that the app presented the entry for a pulled Garmin ride, with the
 * title and body it showed. Until it does, the engine holds the ride as owed:
 * a failed presentation is offered again at the next registration and a later
 * push for the ride still posts.
 */
export function confirmPulledRidePosted(
  host: DelegateHost,
  activityId: string,
  title: string,
  body: string
): void {
  if (!host.ready) return;
  validateId(activityId, 'activity ID');
  host.timed('confirmPulledRidePosted', () =>
    host.engine.activities().confirmPulledRidePosted(activityId, title, body)
  );
}
