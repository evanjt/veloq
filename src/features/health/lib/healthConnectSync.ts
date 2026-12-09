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
 * read again next time.
 */

/** The source name the engine files these sessions under. */
export const HEALTH_CONNECT_SOURCE = 'health-connect';

export interface TimedValue {
  unix: number;
  value: number;
}

export interface RoutePoint {
  unix: number;
  lat: number;
  lon: number;
  altitude?: number;
}

export interface PlatformLap {
  startUnix: number;
  elapsedSecs: number;
  distance?: number;
}

/** A session with each series as the platform holds it, apart from the others. */
export interface PlatformSession {
  id: string;
  kind: string;
  startUnix: number;
  endUnix?: number;
  utcOffsetSecs?: number;
  /** Empty when the session has no route or its read was not granted. */
  route: RoutePoint[];
  heartRate: TimedValue[];
  power: TimedValue[];
  speed: TimedValue[];
  cadence: TimedValue[];
  distance: TimedValue[];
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
  changesToken(): Promise<string>;
  readSessions(query: SessionQuery): Promise<SessionPage>;
  readChanges(token: string, includeRoute: boolean): Promise<SessionChanges>;
}

export interface HealthEngine {
  storeHealthSession(source: string, sessionJson: string): Promise<unknown>;
  removeHealthSession(source: string, recordId: string): Promise<unknown>;
}

export interface HealthSyncState {
  token: string | null;
  lastSessionStart: number | null;
}

export interface HealthSyncStore {
  load(): Promise<HealthSyncState>;
  save(state: HealthSyncState): Promise<void>;
}

export interface JoinedSample {
  unix: number;
  lat?: number;
  lon?: number;
  altitude?: number;
  heartRate?: number;
  power?: number;
  speed?: number;
  cadence?: number;
  distance?: number;
}

/** The series of a session joined by second, in time order. */
export function joinSamples(session: PlatformSession): JoinedSample[] {
  const bySecond = new Map<number, JoinedSample>();
  const at = (unix: number): JoinedSample => {
    let sample = bySecond.get(unix);
    if (!sample) {
      sample = { unix };
      bySecond.set(unix, sample);
    }
    return sample;
  };
  for (const p of session.route) {
    const sample = at(Math.round(p.unix));
    sample.lat = p.lat;
    sample.lon = p.lon;
    if (p.altitude !== undefined) sample.altitude = p.altitude;
  }
  const series: [TimedValue[], 'heartRate' | 'power' | 'speed' | 'cadence' | 'distance'][] = [
    [session.heartRate, 'heartRate'],
    [session.power, 'power'],
    [session.speed, 'speed'],
    [session.cadence, 'cadence'],
    [session.distance, 'distance'],
  ];
  for (const [values, field] of series) {
    for (const v of values) at(Math.round(v.unix))[field] = v.value;
  }
  return [...bySecond.values()].sort((a, b) => a.unix - b.unix);
}

function payload(session: PlatformSession): string {
  return JSON.stringify({
    recordId: session.id,
    kind: session.kind,
    startUnix: session.startUnix,
    endUnix: session.endUnix,
    utcOffsetSecs: session.utcOffsetSecs,
    samples: joinSamples(session),
    laps: session.laps,
  });
}

/**
 * Run one read. Resolves when the stored token is current, and rejects, with
 * the token unmoved, when a session could not be stored.
 */
export async function syncHealthConnect(
  platform: HealthPlatform,
  engine: HealthEngine,
  store: HealthSyncStore
): Promise<void> {
  const state = await store.load();
  const includeRoute = await platform.routeGranted();
  let lastStart = state.lastSessionStart;
  const noteStart = (unix: number) => {
    if (lastStart === null || unix > lastStart) lastStart = unix;
  };
  const hand = async (session: PlatformSession) => {
    await engine.storeHealthSession(HEALTH_CONNECT_SOURCE, payload(session));
    noteStart(session.startUnix);
  };

  const readFrom = async (fromUnix: number | undefined) => {
    // Taken first: a session written during the read then shows as a change.
    const token = await platform.changesToken();
    let pageToken: string | undefined;
    do {
      const page = await platform.readSessions({ fromUnix, includeRoute, pageToken });
      for (const session of page.sessions) await hand(session);
      pageToken = page.nextPageToken;
    } while (pageToken);
    await store.save({ token, lastSessionStart: lastStart });
  };

  if (state.token === null) {
    await readFrom(undefined);
    return;
  }

  let token = state.token;
  for (;;) {
    const changes = await platform.readChanges(token, includeRoute);
    if (changes.expired) {
      await readFrom(state.lastSessionStart ?? undefined);
      return;
    }
    for (const session of changes.upserted) await hand(session);
    for (const id of changes.deletedIds) {
      await engine.removeHealthSession(HEALTH_CONNECT_SOURCE, id);
    }
    token = changes.nextToken;
    if (!changes.hasMore) break;
  }
  await store.save({ token, lastSessionStart: lastStart });
}
