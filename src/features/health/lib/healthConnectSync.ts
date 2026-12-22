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
 * re-read from the last stored session start.
 *
 * The token moves only when every session of the read stored, so a failure is
 * read again next time. A first or re-read that fails part way keeps the token
 * it began with and the page it stopped at, and the next read carries on from
 * that page rather than from the start of the history.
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
 * The state names the series types every stored session was read with. When
 * the athlete grants one more, or the state names none, every session is read
 * again after the changes, and the engine gives each ride the series it lacks.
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
  type PlatformWellnessStore,
  type SleepInterval,
  type WellnessReading,
  type WellnessReadings,
} from './platformWellness';

/** The source the engine files these sessions under. */
export const HEALTH_CONNECT_SOURCE = FfiSourceKind.HealthConnect;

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
export interface Reading {
  startMs: number;
  value: number;
}

/** A cadence reading, with the platform record type it came from. */
export interface CadenceReading extends Reading {
  recordType: string;
}

/** The metres covered over an interval. */
export interface DistanceInterval {
  startMs: number;
  endMs: number;
  metres: number;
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
}

export interface HealthPlatform {
  routeGranted(): Promise<boolean>;
  /** The series record types the athlete lets a session read take, sorted. */
  seriesGranted(): Promise<string[]>;
  changesToken(): Promise<string>;
  readSessions(query: SessionQuery): Promise<SessionPage>;
  readChanges(token: string, includeRoute: boolean): Promise<SessionChanges>;
  /** One session again, routes included. */
  readSession(recordId: string): Promise<PlatformSession>;
  /** Show the platform's dialog for one route. Null when the athlete declines. */
  requestRoute(recordId: string): Promise<RoutePoint[] | null>;
}

export interface HealthEngine {
  storeHealthSession(source: FfiSourceKind, sessionJson: string): Promise<unknown>;
  removeHealthSession(source: FfiSourceKind, recordId: string): Promise<unknown>;
}

/** The engine's side of the Health Connect read: the port, and the sessions to read again. */
export interface HealthConnectEngine extends HealthEngine {
  /** Record ids of the source's sessions stored in the last two days, newest first. */
  recentHealthSessions(source: FfiSourceKind, nowUnix: number): Promise<string[]>;
}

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
  /** The series record types every stored session was read with granted. */
  seriesGranted?: string[];
}

export interface HealthSyncResume {
  token: string;
  fromUnix: number | null;
  pageToken?: string | undefined;
}

export interface HealthSyncStore {
  load(): Promise<HealthSyncState>;
  save(state: HealthSyncState): Promise<unknown>;
}

// The engine joins the series by second and keeps the session as read, so the
// app sends each series as the platform returned it and no samples.
function payload(session: PlatformSession): string {
  const { id, routeWithheld: _, ...rest } = session;
  return JSON.stringify({ recordId: id, ...rest });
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
  const granted = await platform.seriesGranted();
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
  const hand = async (session: PlatformSession) => {
    handed.add(session.id);
    const outcome = await engine.storeHealthSession(HEALTH_CONNECT_SOURCE, payload(session));
    noteStart(session.startUnix);
    // A ride another source holds takes its track from that source.
    const linked =
      (outcome as { tag?: string } | undefined)?.tag === FfiHealthSessionOutcome_Tags.Linked;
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
    for (const id of await engine.recentHealthSessions(HEALTH_CONNECT_SOURCE, now)) {
      if (handed.has(id)) continue;
      let session: PlatformSession;
      try {
        session = await platform.readSession(id);
      } catch (error) {
        if (error instanceof SessionGoneError) continue;
        throw error;
      }
      await hand(session);
    }
  };

  const readFrom = async (fromUnix: number | undefined, resumeAt?: HealthSyncResume) => {
    // Taken first: a session written during the read then shows as a change.
    const token = resumeAt?.token ?? (await platform.changesToken());
    let pageToken = resumeAt?.pageToken;
    try {
      do {
        const page = await platform.readSessions({ fromUnix, includeRoute, pageToken });
        for (const session of page.sessions) await hand(session);
        pageToken = page.nextPageToken;
      } while (pageToken);
    } catch (error) {
      // The page that failed is read again first; the sessions already stored are held.
      await save(state.token, { token, fromUnix: fromUnix ?? null, pageToken });
      throw error;
    }
    await readRecent();
    if (fromUnix === undefined) covered = granted;
    await save(token);
    if (includeRoute) await fetchRoutes(token);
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
      await readFrom(seriesOwed() ? undefined : (state.lastSessionStart ?? undefined));
      return withheld;
    }
    for (const session of changes.upserted) await hand(session);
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
  if (seriesOwed()) await readFrom(undefined);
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

function unixOf(iso: string): number {
  return Date.parse(iso) / 1000;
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

async function readAll(api: HealthConnectApi, type: string, startTime: string): Promise<unknown[]> {
  const out: unknown[] = [];
  let pageToken: string | undefined;
  do {
    const page = await api.readRecords(type, {
      timeRangeFilter: { operator: 'after', startTime },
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
  sinceDate: string | null
): Promise<WellnessReadings> {
  const fromUnix = sinceDate === null ? 0 : unixOf(`${sinceDate}T00:00:00Z`) - LOOKBACK_SECS;
  const from = new Date(fromUnix * 1000).toISOString(); // true-instant: a Health Connect query bound is a real instant
  const [restingHr, hrv, sleep, weight, steps] = await Promise.all(
    WELLNESS_TYPES.map((type) =>
      granted.has(type) ? readAll(api, type, from) : Promise.resolve([])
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
  await syncPlatformWellness(
    (sinceDate) => readWellness(api, granted, sinceDate),
    HRV_METHOD,
    engine,
    store,
    today,
    WELLNESS_TYPES.filter((type) => granted.has(type))
  );
}
