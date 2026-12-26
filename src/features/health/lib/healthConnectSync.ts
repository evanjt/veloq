/**
 * Reads exercise sessions from the phone's health store and hands each to the
 * engine, which decides whether the library already holds the ride.
 *
 * The platform is a port, so the read logic holds no native import. A first
 * read pages every session in reach and keeps the changes token taken before
 * it began, so a session written meanwhile appears in the next read. A later
 * read asks for the changes since the token: an upserted session is handed over
 * again (the engine treats a repeat as already held) and a deleted one reaches
 * the engine by its id. A token the platform no longer honours is replaced by a
 * re-read from well before the last stored session start, as another app may
 * have written a session late, dated before it. A deletion made while the token
 * was out of reach is never reported, so a read that began at its first page
 * names the ids it saw and the range it covered, and the engine settles every
 * held session of the store in that range that was not among them. The range
 * starts no earlier than the platform lets the read reach: without the history
 * grant, at the first session the read delivered.
 *
 * The token moves only when every session of the read stored, so a failure is
 * read again next time. A first or re-read that fails part way keeps the token
 * it began with and the page it stopped at, and the next read carries on from
 * that page rather than from the start of the history. The page reached is
 * stored after each page, so a read the process does not outlive resumes too.
 *
 * A route the athlete has not shared is asked for after the sessions are stored,
 * newest first, and only on a read the athlete started: the first refusal ends
 * the asking for that read. A ride still without its route is remembered and
 * handed over again once the platform gives the route.
 *
 * A series record written after its session was read is no change to the
 * session, so the engine names the sessions it first stored in the last two
 * days and each is read whole again, before the token is saved. A session the
 * platform no longer holds is passed over, as its deletion arrives as a change.
 *
 * The state names the series types, and the history grant, every stored session
 * was read with. When the athlete grants one more, or the state names none,
 * every session is read again after the changes, and the engine gives each ride
 * the series it lacks. A history grant added later reads every session again
 * with no start bound, which brings in the history the 30 days before the grant
 * left out.
 *
 * The daily vitals (resting heart rate, RMSSD HRV, sleep and body weight) are
 * a second read, one record per day, of the record types the athlete granted.
 * A night is the time its session was asleep; a session with no classified
 * stage counts whole.
 */
import { FfiHealthSessionOutcome_Tags, FfiSourceKind } from 'veloqrs';

import type { HealthConnectApi } from './healthConnectPlatform';
import {
  syncPlatformWellness,
  type PlatformWellnessEngine,
  type PlatformWellnessKind,
  type PlatformWellnessStore,
  type SleepInterval,
  type WellnessReading,
  type WellnessReadings,
} from './platformWellness';

/** The source the engine files these sessions under. */
export const HEALTH_CONNECT_SOURCE = FfiSourceKind.HealthConnect;

/**
 * The grant that lets a read reach past the 30 days before the athlete granted
 * the app. Without it the platform gives only those 30 days.
 */
export const HISTORY_GRANT = 'ReadHealthDataHistory';

/*
 * The field names are the engine's session (`HealthSession` in
 * `persistence/health_session.rs`), so a session is sent as it is held here.
 * Series times are integer Unix milliseconds. The session's start and end and a
 * lap's start are Unix seconds, as the engine takes them.
 */

/** A location, with the accuracies the platform reports for it. */
export interface RoutePoint {
  timeMs: number;
  lat: number;
  lon: number;
  /** Metres. */
  altitude?: number;
  /** Metres. */
  horizontalAccuracy?: number;
  /** Metres. */
  verticalAccuracy?: number;
}

/** A reading of a rate (heart rate, power, speed) at the millisecond it was taken. */
interface Reading {
  startMs: number;
  value: number;
}

/** A cadence reading, with the platform record type it came from. */
interface CadenceReading extends Reading {
  recordType: string;
}

/** The metres covered over an interval. */
interface DistanceInterval {
  startMs: number;
  endMs: number;
  metres: number;
}

/** A reading as the library timed it, an ISO time the engine parses. */
export interface TimedReading {
  start: string;
  value: number;
}

/** The series one app wrote, as the library returned them. */
export interface AppSeries {
  app: string;
  heartRate: TimedReading[];
  power: TimedReading[];
  speed: TimedReading[];
  cadence: (TimedReading & { recordType: string })[];
  distance: { start: string; end: string; metres: number }[];
}

export interface PlatformLap {
  startUnix: number;
  elapsedSecs: number;
  distance?: number;
  startMs: number;
  endMs: number;
}

export interface PlatformDevice {
  manufacturer?: string;
  model?: string;
  kind?: string;
}

/** A session with each series as the platform holds it, apart from the others. */
export interface PlatformSession {
  id: string;
  kind: string;
  startUnix: number;
  endUnix?: number;
  utcOffsetSecs?: number;
  endUtcOffsetSecs?: number;
  /** The package that wrote the session. */
  writingApp?: string;
  device?: PlatformDevice;
  /** Empty when the session has no route or its read was not granted. */
  route: RoutePoint[];
  /** The platform holds a route the athlete has not shared. */
  routeWithheld?: true;
  heartRate: Reading[];
  power: Reading[];
  speed: Reading[];
  cadence: CadenceReading[];
  distance: DistanceInterval[];
  /** Series grouped by the app that wrote them. The engine picks one app per series. */
  byApp?: AppSeries[];
  laps: PlatformLap[];
}

export interface SessionPage {
  sessions: PlatformSession[];
  nextPageToken?: string | undefined;
}

export interface SessionChanges {
  upserted: PlatformSession[];
  deletedIds: string[];
  nextToken: string;
  /** The platform no longer honours the token handed in. */
  expired: boolean;
  /** More changes wait behind `nextToken`. */
  hasMore?: boolean;
}

export interface SessionQuery {
  /** Sessions starting at or after this Unix second; absent reads as far back as the grant allows. */
  fromUnix?: number | undefined;
  includeRoute: boolean;
  pageToken?: string | undefined;
  /** The grants the read began with, so a later grant is not marked as covered by it. */
  granted?: string[];
  /** The sessions the pages already read delivered, with their starts, so a finished read can settle the range. */
  seen?: Record<string, number>;
  /** When the read began, the end of the range it settles. */
  startedUnix?: number;
}

export interface HealthPlatform {
  routeGranted(): Promise<boolean>;
  /** The series record types the athlete lets a session read take, sorted. */
  seriesGranted(): Promise<string[]>;
  /** Whether the athlete granted the history read. */
  historyGranted(): Promise<boolean>;
  changesToken(): Promise<string>;
  readSessions(query: SessionQuery): Promise<SessionPage>;
  readChanges(token: string, includeRoute: boolean): Promise<SessionChanges>;
  /** One session again, routes included. */
  readSession(recordId: string): Promise<PlatformSession>;
  /** Show the platform's dialog for one route. Null when the athlete declines. */
  requestRoute(recordId: string): Promise<RoutePoint[] | null>;
}

interface HealthEngine {
  storeHealthSession(source: FfiSourceKind, sessionJson: string): Promise<unknown>;
  /** A page of sessions stored together, one outcome each in the page's order. */
  storeHealthSessions(source: FfiSourceKind, sessionJsons: string[]): Promise<unknown[]>;
  removeHealthSession(source: FfiSourceKind, recordId: string): Promise<unknown>;
}

/** The engine's side of the Health Connect read: the port, and the sessions to read again. */
export interface HealthConnectEngine extends HealthEngine {
  /** Record ids of the source's sessions stored in the last two days, newest first. */
  recentHealthSessions(source: FfiSourceKind, nowUnix: number): Promise<string[]>;
  /**
   * Settle the source's held sessions that start within the range and are not
   * among the ids a full read of it delivered, as a reported deletion would.
   * A store whose engine does not carry it settles only reported deletions.
   */
  settleUnseenHealthSessions?(
    source: FfiSourceKind,
    seenIds: string[],
    fromUnix: number,
    toUnix: number
  ): Promise<number>;
}

/**
 * How far before the last stored session start an expired-token read begins. A
 * token lapses after about a month, and another app can write a session late.
 */
const EXPIRED_LOOKBACK_SECS = 90 * 86400;

/** `readSession` could not find the session: the platform no longer holds it. */
export class SessionGoneError extends Error {
  constructor(recordId: string) {
    super(`The session ${recordId} is no longer held`);
    this.name = 'SessionGoneError';
  }
}

export interface HealthSyncState {
  token: string | null;
  lastSessionStart: number | null;
  /** Sessions stored without the route the platform withheld, oldest first. */
  pendingRoutes?: string[];
  /**
   * A session read that failed on a page: the changes token it began with, the
   * bound it read from (null for none) and the page token it had reached.
   */
  resume?: HealthSyncResume;
  /**
   * The series record types, and the history grant, every stored session was
   * read with granted.
   */
  seriesGranted?: string[];
}

export interface HealthSyncResume {
  token: string;
  fromUnix: number | null;
  pageToken?: string | undefined;
  /** The grants the read began with, which a resume carries from its first page. */
  granted?: string[];
  /** Each session the earlier pages delivered, by id, with its start. */
  seen?: Record<string, number>;
  /** The second the read began, the end of the range it covers. */
  startedUnix?: number;
  /** Set when the read replaced an expired token, so its resume settles unseen sessions too. */
  settle?: boolean;
}

export interface HealthSyncStore {
  load(): Promise<HealthSyncState>;
  save(state: HealthSyncState): Promise<unknown>;
}

// The engine joins the series by second and keeps the session as read, so the
// app sends each series as the platform returned it and no samples.
function payload(session: PlatformSession, changed?: string[]): string {
  const { id, routeWithheld: _, ...rest } = session;
  return JSON.stringify({ recordId: id, ...rest, ...(changed ? { changed } : {}) });
}

/**
 * Run one read. Resolves when the stored token is current, and rejects, with
 * the token unmoved, when a session could not be stored.
 */
export async function syncHealthConnect(
  platform: HealthPlatform,
  engine: HealthConnectEngine,
  store: HealthSyncStore,
  { askForRoutes = false }: { askForRoutes?: boolean } = {}
): Promise<boolean> {
  // Set when a route was left because this read may not ask for it.
  let withheld = false;
  const state = await store.load();
  const pending = new Set(state.pendingRoutes);
  const includeRoute = await platform.routeGranted();
  // The series types, then the history grant, beside them in the same list.
  const granted = [...(await platform.seriesGranted())];
  if (await platform.historyGranted()) granted.push(HISTORY_GRANT);
  // What every stored session was read with: a type taken away since is no
  // longer, so granting it back reads every session again.
  let covered = (state.seriesGranted ?? []).filter((type) => granted.includes(type));
  const seriesOwed = () => granted.some((type) => !covered.includes(type));
  let lastStart = state.lastSessionStart;
  const noteStart = (unix: number) => {
    if (lastStart === null || unix > lastStart) lastStart = unix;
  };
  // The sessions handed over in this read, so none is read twice.
  const handed = new Set<string>();
  // `changed` is set only for a session the platform reported changed: the ids
  // it reported deleted in the same read. A read asked for again leaves it unset.
  const hand = async (session: PlatformSession, changed?: string[]) => {
    handed.add(session.id);
    const outcome = await engine.storeHealthSession(
      HEALTH_CONNECT_SOURCE,
      payload(session, changed)
    );
    handled(session, outcome);
  };
  // A page stored together, which works out the library's curves once.
  // `changed` is carried by each session of a changes page, as `hand` carries it.
  const handPage = async (sessions: PlatformSession[], changed?: string[]) => {
    if (sessions.length === 0) return;
    for (const session of sessions) handed.add(session.id);
    const outcomes = await engine.storeHealthSessions(
      HEALTH_CONNECT_SOURCE,
      sessions.map((session) => payload(session, changed))
    );
    sessions.forEach((session, i) => handled(session, outcomes[i]));
  };
  const handled = (session: PlatformSession, outcome: unknown) => {
    noteStart(session.startUnix);
    const tag = (outcome as { tag?: string } | undefined)?.tag;
    // A session the engine refused is stored nowhere, so no route of it waits
    // for a later read: the read has gone on past it.
    if (tag === FfiHealthSessionOutcome_Tags.Refused) {
      pending.delete(session.id);
      return;
    }
    // A ride another source holds takes its track from that source.
    const linked = tag === FfiHealthSessionOutcome_Tags.Linked;
    if (session.routeWithheld && !linked) pending.add(session.id);
    else pending.delete(session.id);
  };

  const save = (token: string | null, resume?: HealthSyncResume) => {
    const next: HealthSyncState = { token, lastSessionStart: lastStart };
    if (pending.size > 0) next.pendingRoutes = [...pending];
    if (resume) next.resume = resume;
    if (covered.length > 0) next.seriesGranted = covered;
    return store.save(next);
  };

  // Each waiting ride, newest first. A read the athlete did not start stops at
  // the first route still withheld, as the platform shares none of the rest
  // unasked.
  const fetchRoutes = async (token: string) => {
    const waiting = pending.size;
    for (const id of [...pending].reverse()) {
      let session: PlatformSession;
      try {
        session = await platform.readSession(id);
      } catch {
        // empty-on-error: the ride waits for the next read.
        continue;
      }
      if (session.routeWithheld) {
        if (!askForRoutes) {
          withheld = true;
          break;
        }
        const route = await platform.requestRoute(id);
        if (route === null) break;
        session = { ...session, route };
        delete session.routeWithheld;
      }
      await hand(session);
    }
    if (pending.size !== waiting) await save(token);
  };

  // Sessions stored in the last two days, whose series may have been written
  // after they were read. A read that fails here leaves the token as it was.
  const readRecent = async () => {
    const now = Math.floor(Date.now() / 1000); // true-instant: the engine compares it with when a session was first stored
    const again: PlatformSession[] = [];
    for (const id of await engine.recentHealthSessions(HEALTH_CONNECT_SOURCE, now)) {
      if (handed.has(id)) continue;
      let session: PlatformSession;
      try {
        session = await platform.readSession(id);
      } catch (error) {
        if (error instanceof SessionGoneError) continue;
        throw error;
      }
      again.push(session);
    }
    await handPage(again);
  };

  // Only a read that replaces a token this store issued may settle unseen
  // sessions: a first read has no token, and a restored library's holders
  // name records in another phone's store, which this one never held.
  const readFrom = async (
    fromUnix: number | undefined,
    resumeAt?: HealthSyncResume,
    settleRequested = false
  ) => {
    const settle = settleRequested || resumeAt?.settle === true;
    // Taken first: a session written during the read then shows as a change.
    const token = resumeAt?.token ?? (await platform.changesToken());
    let pageToken = resumeAt?.pageToken;
    // The grants this read began with, which a resume carries from its first page.
    const startGrants = resumeAt?.granted ?? granted;
    const seen = new Map<string, number>(Object.entries(resumeAt?.seen ?? {}));
    // A resume that carries what the earlier pages delivered has seen all.
    const sawAll = pageToken === undefined || resumeAt?.seen !== undefined;
    const readStartedUnix = resumeAt?.startedUnix ?? Math.floor(Date.now() / 1000); // true-instant: the end of the range a read covers
    const resumeFor = (next: string | undefined): HealthSyncResume => ({
      token,
      fromUnix: fromUnix ?? null,
      pageToken: next,
      granted: startGrants,
      ...(sawAll ? { seen: Object.fromEntries(seen) } : {}),
      startedUnix: readStartedUnix,
      ...(settle ? { settle: true } : {}),
    });
    try {
      do {
        const page = await platform.readSessions({ fromUnix, includeRoute, pageToken });
        for (const session of page.sessions) seen.set(session.id, session.startUnix);
        await handPage(page.sessions);
        pageToken = page.nextPageToken;
        // Kept after every page, so a read the process does not survive carries
        // on from here and not from the oldest session.
        if (pageToken) await save(state.token, resumeFor(pageToken));
      } while (pageToken);
    } catch (error) {
      // The page that failed is read again first; the sessions already stored are held.
      await save(state.token, resumeFor(pageToken));
      throw error;
    }
    await readRecent();
    if (sawAll && settle) await settleUnseen(seen, fromUnix, readStartedUnix);
    // Only a type held at both ends is covered: one granted part way through
    // was not on the earlier pages.
    if (fromUnix === undefined) covered = granted.filter((type) => startGrants.includes(type));
    await save(token);
    if (includeRoute) await fetchRoutes(token);
  };

  // The held sessions in the range a full read covered that it did not deliver.
  const settleUnseen = async (
    seen: Map<string, number>,
    fromUnix: number | undefined,
    toUnix: number
  ) => {
    // A store that delivered nothing is a reset or a new one, not a deletion.
    if (seen.size === 0) return;
    let from = fromUnix ?? 0;
    if (!granted.includes(HISTORY_GRANT)) {
      // The platform gives only the 30 days before the grant, which this read
      // cannot name, so the range begins at the oldest session it delivered.
      from = Math.max(from, Math.min(...seen.values()));
    }
    try {
      await engine.settleUnseenHealthSessions?.(
        HEALTH_CONNECT_SOURCE,
        [...seen.keys()],
        from,
        toUnix
      );
    } catch (error) {
      // The token has to move on, or one refusal stops every read behind it.
      console.warn('[HealthConnect] Unseen sessions not settled:', error);
    }
  };

  if (state.resume) {
    await readFrom(state.resume.fromUnix ?? undefined, state.resume);
    return withheld;
  }

  if (state.token === null) {
    await readFrom(undefined);
    return withheld;
  }

  let token = state.token;
  for (;;) {
    const changes = await platform.readChanges(token, includeRoute);
    if (changes.expired) {
      const lastStored = state.lastSessionStart;
      await readFrom(
        seriesOwed() || lastStored === null
          ? undefined
          : Math.max(0, lastStored - EXPIRED_LOOKBACK_SECS),
        undefined,
        true
      );
      return withheld;
    }
    await handPage(changes.upserted, changes.deletedIds);
    for (const id of changes.deletedIds) {
      // A refused deletion is stepped past: the token has to move on, or the
      // same change repeats on every read and stops the sessions behind it.
      try {
        await engine.removeHealthSession(HEALTH_CONNECT_SOURCE, id);
      } catch (error) {
        console.warn('[HealthConnect] Deletion not applied:', error);
      }
      pending.delete(id);
    }
    token = changes.nextToken;
    if (!changes.hasMore) break;
  }
  await readRecent();
  await save(token);
  if (includeRoute) await fetchRoutes(token);
  // After the changes, so a session deleted since the token is removed first.
  if (seriesOwed()) await readFrom(undefined, undefined, true);
  return withheld;
}

const HRV_METHOD = 'rmssd';
const WELLNESS_PAGE_SIZE = 1000;
export const WELLNESS_TYPES = [
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'SleepSession',
  'Weight',
  'Steps',
] as const;

const WELLNESS_KIND: Record<(typeof WELLNESS_TYPES)[number], PlatformWellnessKind> = {
  RestingHeartRate: 'restingHr',
  HeartRateVariabilityRmssd: 'hrv',
  SleepSession: 'sleep',
  Weight: 'weight',
  Steps: 'steps',
};

/** Without the history grant, Health Connect answers only for this many days back. */
const HISTORY_FREE_DAYS = 30;

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

/** A night, or a reading, can start this long before the local day it lands on. */
const LOOKBACK_SECS = 2 * 86400;

/** The library's sleep stage numbers: sleeping, light, deep and REM; then unknown. */
const ASLEEP_STAGES = new Set([2, 4, 5, 6]);
const UNKNOWN_STAGE = 0;

interface Offset {
  totalSeconds: number;
}

interface Instant {
  time: string;
  zoneOffset?: Offset;
}

interface SleepSession {
  startTime: string;
  endTime: string;
  startZoneOffset?: Offset;
  endZoneOffset?: Offset;
  stages?: { startTime: string; endTime: string; stage: number }[];
}

/**
 * The whole second an ISO instant falls in, rounded down as the iPhone readers
 * do. The engine takes these as integers, so a fraction would refuse the session.
 */
export function unixOf(iso: string): number {
  return Math.floor(Date.parse(iso) / 1000);
}

/** The record's own offset, or the phone's at that instant when it has none. */
function offsetOf(offset: Offset | undefined, unix: number): number {
  return offset?.totalSeconds ?? -new Date(unix * 1000).getTimezoneOffset() * 60; // true-instant: the record time is a real instant
}

function reading<R extends Instant>(
  records: unknown[],
  pick: (record: R) => number | undefined
): WellnessReading[] {
  return (records as R[]).map((r) => {
    const unix = unixOf(r.time);
    return {
      unix,
      utcOffsetSecs: offsetOf(r.zoneOffset, unix),
      value: pick(r) ?? Number.NaN,
    };
  });
}

function asleep(session: SleepSession): SleepInterval[] {
  const nightEndUnix = unixOf(session.endTime);
  const utcOffsetSecs = offsetOf(session.endZoneOffset, nightEndUnix);
  const stages = session.stages ?? [];
  const classified = stages.some((s) => s.stage !== UNKNOWN_STAGE);
  const spans = classified ? stages.filter((s) => ASLEEP_STAGES.has(s.stage)) : [session];
  return spans.map((s) => ({
    startUnix: unixOf(s.startTime),
    endUnix: unixOf(s.endTime),
    utcOffsetSecs,
    nightEndUnix,
  }));
}

async function readAll(
  api: HealthConnectApi,
  type: string,
  startTime: string,
  endTime: string | null
): Promise<unknown[]> {
  const out: unknown[] = [];
  let pageToken: string | undefined;
  do {
    const page = await api.readRecords(type, {
      timeRangeFilter:
        endTime === null
          ? { operator: 'after', startTime }
          : { operator: 'between', startTime, endTime },
      ascendingOrder: true,
      pageSize: WELLNESS_PAGE_SIZE,
      pageToken,
    });
    out.push(...page.records);
    pageToken = page.pageToken;
  } while (pageToken);
  return out;
}

async function readWellness(
  api: HealthConnectApi,
  granted: ReadonlySet<string>,
  sinceDate: string | null,
  untilDate: string | null
): Promise<WellnessReadings> {
  const fromUnix = sinceDate === null ? 0 : unixOf(`${sinceDate}T00:00:00Z`) - LOOKBACK_SECS;
  const from = new Date(fromUnix * 1000).toISOString(); // true-instant: a Health Connect query bound is a real instant
  // The first day not read, widened as the start is so a reading in another zone is not cut.
  const to =
    untilDate === null
      ? null
      : new Date((unixOf(`${untilDate}T00:00:00Z`) + LOOKBACK_SECS) * 1000).toISOString(); // true-instant: a Health Connect query bound is a real instant
  const [restingHr, hrv, sleep, weight, steps] = await Promise.all(
    WELLNESS_TYPES.map((type) =>
      granted.has(type) ? readAll(api, type, from, to) : Promise.resolve([])
    )
  );
  return {
    restingHr: reading<Instant & { beatsPerMinute?: number }>(
      restingHr ?? [],
      (r) => r.beatsPerMinute
    ),
    hrv: reading<Instant & { heartRateVariabilityMillis?: number }>(
      hrv ?? [],
      (r) => r.heartRateVariabilityMillis
    ),
    bodyMass: reading<Instant & { weight?: { inKilograms?: number } }>(
      weight ?? [],
      (r) => r.weight?.inKilograms
    ),
    sleep: ((sleep ?? []) as SleepSession[]).flatMap(asleep),
    steps: (steps ?? []).map((r) => {
      const record = r as { startTime: string; startZoneOffset?: Offset; count?: number };
      const unix = unixOf(record.startTime);
      return {
        unix,
        utcOffsetSecs: offsetOf(record.startZoneOffset, unix),
        value: record.count ?? Number.NaN,
      };
    }),
  };
}

/** The day of the oldest record of the granted wellness types, or undefined when they hold none. */
async function oldestRecordDay(
  api: HealthConnectApi,
  granted: ReadonlySet<string>
): Promise<string | undefined> {
  const firsts = await Promise.all(
    WELLNESS_TYPES.filter((type) => granted.has(type)).map(async (type) => {
      const page = await api.readRecords(type, {
        timeRangeFilter: { operator: 'after', startTime: new Date(0).toISOString() }, // true-instant: a query bound
        ascendingOrder: true,
        pageSize: 1,
      });
      const record = page.records[0] as { time?: string; startTime?: string } | undefined;
      const iso = record?.startTime ?? record?.time;
      return iso === undefined ? undefined : unixOf(iso);
    })
  );
  const unix = firsts.filter((u): u is number => u !== undefined);
  if (unix.length === 0) return undefined;
  const oldest = Math.min(...unix);
  return new Date(oldest * 1000).toISOString().slice(0, 10); // true-instant: a platform reading time
}

/**
 * Whether the history read is held. The library never lists that grant, so the
 * phone's own answer comes first, then the list.
 */
export async function historyHeld(api: HealthConnectApi): Promise<boolean> {
  try {
    if ((await api.historyAllowed?.()) === true) return true;
  } catch {
    // empty-on-error: a grant that cannot be read is not held.
  }
  return (await api.getGrantedPermissions()).some(
    (p) => p.accessType === 'read' && p.recordType === HISTORY_GRANT
  );
}

/** Run one wellness read. With no wellness type granted it reads and writes nothing. */
export async function syncHealthConnectWellness(
  api: HealthConnectApi,
  engine: PlatformWellnessEngine,
  store: PlatformWellnessStore,
  today: string
): Promise<void> {
  const granted = new Set(
    (await api.getGrantedPermissions())
      .filter((p) => p.accessType === 'read')
      .map((p) => p.recordType)
  );
  if (!WELLNESS_TYPES.some((type) => granted.has(type))) return;
  const history = await historyHeld(api);
  await syncPlatformWellness(
    (sinceDate, _zones, untilDate) => readWellness(api, granted, sinceDate, untilDate),
    HRV_METHOD,
    engine,
    store,
    today,
    // The history grant beside the types: held for the first time, it reads
    // the whole history rather than the days beside the watermark.
    [...WELLNESS_TYPES.filter((type) => granted.has(type)), ...(history ? [HISTORY_GRANT] : [])],
    {
      kinds: WELLNESS_TYPES.filter((type) => granted.has(type)).map((type) => WELLNESS_KIND[type]),
      // Without the history grant the store gives only the last 30 days, so an older day
      // reads empty without having been deleted.
      earliest: history ? undefined : shiftDays(today, -HISTORY_FREE_DAYS),
      oldest: () => oldestRecordDay(api, granted),
    }
  );
}
