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

// The engine joins the series by second and keeps the session as read, so the
// app sends each series as the platform returned it and no samples.
function payload(session: PlatformSession): string {
  const { id, ...rest } = session;
  return JSON.stringify({ recordId: id, ...rest });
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
