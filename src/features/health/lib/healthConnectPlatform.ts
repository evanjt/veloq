/**
 * Health Connect behind the read logic's platform port.
 *
 * The library is handed in as `HealthConnectApi`, so this file holds the
 * mapping and no native import. Each exercise session is read together with the
 * series recorded inside its time range. Each series comes from the app that
 * wrote the workout, or from one other app when that app wrote none of it, never
 * from two apps at once. Every series keeps the platform's own samples apart
 * from the others, with the library's times as milliseconds.
 * The engine joins them by second. Units are SI (metres, metres per second,
 * watts); the library reports in the unit each record was written with, so the
 * `in...` fields are read.
 *
 * A route comes with its record and a type: only `DATA` carries positions.
 * `CONSENT_REQUIRED` (the athlete has not shared that route) marks the session
 * as withheld, and `requestRoute` shows the platform's dialog for it.
 * A series the athlete has not granted is left out of the session. A series
 * whose read fails rejects the read, so the session is not stored without it
 * and the read is taken again.
 */
import {
  HISTORY_GRANT,
  historyHeld,
  SessionGoneError,
  type CadenceReading,
  type DistanceInterval,
  type HealthPlatform,
  type PlatformDevice,
  type PlatformLap,
  type PlatformSession,
  type Reading,
  type RoutePoint,
  type SessionChanges,
  type SessionPage,
  type SessionQuery,
} from './healthConnectSync';

const SESSION_PAGE_SIZE = 50;
const SERIES_PAGE_SIZE = 5000;

/** The record type a pedalling cadence reading is tagged with, as the library names it. */
const PEDALLING = 'CyclingPedalingCadence';

interface Interval {
  startTime: string;
  endTime: string;
}

interface LibraryMeasure {
  inMeters?: number;
}

interface LibraryRoutePoint {
  time: string;
  latitude: number;
  longitude: number;
  altitude?: LibraryMeasure;
  horizontalAccuracy?: LibraryMeasure;
  verticalAccuracy?: LibraryMeasure;
}

interface LibraryDevice {
  manufacturer?: string;
  model?: string;
  type?: number;
}

interface LibrarySession extends Interval {
  recordType: 'ExerciseSession';
  metadata?: { id?: string; dataOrigin?: string; device?: LibraryDevice };
  startZoneOffset?: { totalSeconds: number };
  endZoneOffset?: { totalSeconds: number };
  exerciseType: number;
  laps?: { startTime: string; endTime: string; length: { inMeters: number } }[];
  exerciseRoute?: { type: string; route: LibraryRoutePoint[] };
}

/** The library's `DeviceType` names, by number. */
const DEVICE_KINDS: Record<number, string> = {
  0: 'TYPE_UNKNOWN',
  2: 'TYPE_PHONE',
  3: 'TYPE_SCALE',
  4: 'TYPE_RING',
  5: 'TYPE_HEAD_MOUNTED',
  6: 'TYPE_FITNESS_BAND',
  7: 'TYPE_CHEST_STRAP',
  8: 'TYPE_SMART_DISPLAY',
};

type Granted = { accessType: string; recordType: string };

/** The part of `react-native-health-connect` the adapter uses. */
export interface HealthConnectApi {
  /** The library's exercise type constants, name to number. */
  ExerciseType: Record<string, number>;
  getGrantedPermissions(): Promise<Granted[]>;
  /**
   * Whether Android holds the history read. The library accepts that grant in a
   * request but never lists it among the granted permissions, so the phone is asked.
   */
  historyAllowed?(): Promise<boolean>;
  requestPermission(permissions: { accessType: 'read'; recordType: string }[]): Promise<Granted[]>;
  /** Rejects when the athlete does not allow the route. */
  requestExerciseRoute(recordId: string): Promise<unknown[]>;
  readRecord(recordType: string, recordId: string): Promise<unknown>;
  readRecords(
    recordType: string,
    options: {
      timeRangeFilter:
        | { operator: 'between'; startTime: string; endTime: string }
        | { operator: 'after'; startTime: string };
      /** Package names; only records those apps wrote are returned. */
      dataOriginFilter?: string[] | undefined;
      ascendingOrder?: boolean;
      pageSize?: number;
      pageToken?: string | undefined;
    }
  ): Promise<{ records: unknown[]; pageToken?: string | undefined }>;
  getChanges(request: { changesToken?: string; recordTypes?: string[] }): Promise<{
    upsertionChanges: { record: { recordType: string } }[];
    deletionChanges: { recordId: string }[];
    nextChangesToken: string;
    changesTokenExpired: boolean;
    hasMore: boolean;
  }>;
}

/**
 * Sessions, the series recorded inside them, the daily vitals, and the history
 * read, without which the platform gives only the 30 days before the grant.
 */
export const HEALTH_CONNECT_PERMISSIONS = [
  'ExerciseSession',
  'HeartRate',
  'Power',
  'Speed',
  'CyclingPedalingCadence',
  'Distance',
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'SleepSession',
  'Weight',
  HISTORY_GRANT,
].map((recordType) => ({ accessType: 'read' as const, recordType }));

/** Ask for the permissions; true when sessions themselves may be read. */
export async function requestHealthConnectPermissions(api: HealthConnectApi): Promise<boolean> {
  const granted = await api.requestPermission(HEALTH_CONNECT_PERMISSIONS);
  return holdsSessionRead(granted);
}

/** Whether the athlete has granted the read of exercise sessions. */
export async function healthConnectSessionsGranted(api: HealthConnectApi): Promise<boolean> {
  return holdsSessionRead(await api.getGrantedPermissions());
}

/** Whether the athlete has granted the history read, past the 30 days before a grant. */
export async function healthConnectHistoryGranted(api: HealthConnectApi): Promise<boolean> {
  return historyHeld(api);
}

/** The series a session read takes, by the record type the platform names. */
export const SESSION_SERIES = ['HeartRate', 'Power', 'Speed', 'CyclingPedalingCadence', 'Distance'];

function holdsRead(granted: Granted[], recordType: string): boolean {
  return granted.some((p) => p.accessType === 'read' && p.recordType === recordType);
}

function holdsSessionRead(granted: Granted[]): boolean {
  return holdsRead(granted, 'ExerciseSession');
}

// The library reports instants as ISO 8601 strings.
function unixOf(iso: string): number {
  return Date.parse(iso) / 1000;
}

function isoOf(unix: number): string {
  return new Date(unix * 1000).toISOString(); // true-instant: a Health Connect query bound is a real instant
}

// A value the engine can take: a finite number, otherwise absent.
function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function millisOf(iso: string): number {
  return Date.parse(iso);
}

/**
 * The records one app wrote: the app that wrote the most of them, and on a tie
 * the name that sorts first. Records from two apps are never returned together.
 */
function oneOrigin(records: unknown[]): unknown[] {
  const byOrigin = new Map<string, unknown[]>();
  for (const record of records) {
    const origin = (record as { metadata?: { dataOrigin?: string } }).metadata?.dataOrigin ?? '';
    const group = byOrigin.get(origin);
    if (group) group.push(record);
    else byOrigin.set(origin, [record]);
  }
  let chosen: unknown[] = [];
  let chosenOrigin = '';
  for (const [origin, group] of byOrigin) {
    if (group.length > chosen.length || (group.length === chosen.length && origin < chosenOrigin)) {
      chosen = group;
      chosenOrigin = origin;
    }
  }
  return chosen;
}

function samplesOf<S extends { time: string }>(
  records: unknown[],
  pick: (sample: S) => number | undefined
): Reading[] {
  const out: Reading[] = [];
  for (const record of records) {
    for (const sample of (record as { samples?: S[] }).samples ?? []) {
      const value = finite(pick(sample));
      if (value !== undefined) out.push({ startMs: millisOf(sample.time), value });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

function distanceIntervals(records: unknown[]): DistanceInterval[] {
  const out: DistanceInterval[] = [];
  for (const r of records as (Interval & { distance?: { inMeters?: number } })[]) {
    const metres = finite(r.distance?.inMeters);
    if (metres !== undefined) {
      out.push({ startMs: millisOf(r.startTime), endMs: millisOf(r.endTime), metres });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

function routeOf(record: LibrarySession, includeRoute: boolean): RoutePoint[] {
  if (!includeRoute || record.exerciseRoute?.type !== 'DATA') return [];
  return pointsOf(record.exerciseRoute.route);
}

function pointsOf(route: LibraryRoutePoint[]): RoutePoint[] {
  return route.map((p) => {
    const point: RoutePoint = {
      timeMs: millisOf(p.time),
      lat: p.latitude,
      lon: p.longitude,
    };
    const altitude = finite(p.altitude?.inMeters);
    const horizontalAccuracy = finite(p.horizontalAccuracy?.inMeters);
    const verticalAccuracy = finite(p.verticalAccuracy?.inMeters);
    if (altitude !== undefined) point.altitude = altitude;
    if (horizontalAccuracy !== undefined) point.horizontalAccuracy = horizontalAccuracy;
    if (verticalAccuracy !== undefined) point.verticalAccuracy = verticalAccuracy;
    return point;
  });
}

function lapsOf(record: LibrarySession): PlatformLap[] {
  return (record.laps ?? []).map((lap) => {
    const out: PlatformLap = {
      startUnix: unixOf(lap.startTime),
      elapsedSecs: unixOf(lap.endTime) - unixOf(lap.startTime),
      startMs: millisOf(lap.startTime),
      endMs: millisOf(lap.endTime),
    };
    const distance = finite(lap.length.inMeters);
    if (distance !== undefined) out.distance = distance;
    return out;
  });
}

function deviceOf(record: LibrarySession): PlatformDevice | undefined {
  const device = record.metadata?.device;
  if (!device) return undefined;
  const out: PlatformDevice = {};
  if (device.manufacturer !== undefined) out.manufacturer = device.manufacturer;
  if (device.model !== undefined) out.model = device.model;
  const kind = device.type === undefined ? undefined : DEVICE_KINDS[device.type];
  if (kind !== undefined) out.kind = kind;
  return out;
}

function isExerciseSession(record: { recordType?: string }): record is LibrarySession {
  return record.recordType === 'ExerciseSession';
}

/** The bound the engine's expired-token branch reads from a rejected call. */
function tokenExpired(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /token/i.test(text) && /(expired|invalid)/i.test(text);
}

/** The platform's answer for a record id it does not hold. */
function recordMissing(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /not\s*found|no record|does not exist/i.test(text);
}

export function createHealthConnectPlatform(api: HealthConnectApi): HealthPlatform {
  const kindNames = new Map(Object.entries(api.ExerciseType).map(([name, n]) => [n, name]));

  // The record types the athlete granted for reading, asked once for this
  // platform. The read logic makes one platform per read, so every page and
  // session of that read shares the one answer.
  let granted: Promise<ReadonlySet<string>> | undefined;
  const grantedTypes = (): Promise<ReadonlySet<string>> => {
    if (granted === undefined) {
      granted = api
        .getGrantedPermissions()
        .then(
          (list) => new Set(list.filter((p) => p.accessType === 'read').map((p) => p.recordType))
        );
    }
    return granted;
  };

  async function readAll(
    type: string,
    range: Interval,
    dataOrigins?: string[]
  ): Promise<unknown[]> {
    const out: unknown[] = [];
    let pageToken: string | undefined;
    do {
      const page = await api.readRecords(type, {
        timeRangeFilter: {
          operator: 'between',
          startTime: range.startTime,
          endTime: range.endTime,
        },
        dataOriginFilter: dataOrigins,
        ascendingOrder: true,
        pageSize: SERIES_PAGE_SIZE,
        pageToken,
      });
      out.push(...page.records);
      pageToken = page.pageToken;
    } while (pageToken);
    return out;
  }

  // A series not granted has nothing to read, so the session has none of it. A
  // series the workout's own app wrote is read from that app alone. A series it
  // wrote none of is read from one other app, never a mix. A granted series that
  // fails to read rejects, through readAll, and the caller.
  const seriesOf = async (
    type: string,
    range: Interval,
    granted: ReadonlySet<string>,
    workoutApp: string | undefined
  ): Promise<unknown[]> => {
    if (!granted.has(type)) return [];
    if (workoutApp) {
      const own = await readAll(type, range, [workoutApp]);
      if (own.length > 0) return own;
    }
    return oneOrigin(await readAll(type, range));
  };

  async function toSession(
    record: LibrarySession,
    includeRoute: boolean,
    granted: ReadonlySet<string>
  ): Promise<PlatformSession> {
    const range = { startTime: record.startTime, endTime: record.endTime };
    const workoutApp = record.metadata?.dataOrigin;
    const [heartRate, power, speed, pedalling, distance] = await Promise.all([
      seriesOf('HeartRate', range, granted, workoutApp),
      seriesOf('Power', range, granted, workoutApp),
      seriesOf('Speed', range, granted, workoutApp),
      seriesOf('CyclingPedalingCadence', range, granted, workoutApp),
      seriesOf('Distance', range, granted, workoutApp),
    ]);
    const cadence: CadenceReading[] = samplesOf<{ time: string; revolutionsPerMinute: number }>(
      pedalling,
      (s) => s.revolutionsPerMinute
    )
      .map((r) => ({ ...r, recordType: PEDALLING }))
      .sort((a, b) => a.startMs - b.startMs);
    const session: PlatformSession = {
      id: record.metadata?.id ?? '',
      kind: kindNames.get(record.exerciseType) ?? 'OTHER_WORKOUT',
      startUnix: unixOf(record.startTime),
      endUnix: unixOf(record.endTime),
      route: routeOf(record, includeRoute),
      heartRate: samplesOf<{ time: string; beatsPerMinute: number }>(
        heartRate,
        (s) => s.beatsPerMinute
      ),
      power: samplesOf<{ time: string; power: { inWatts: number } }>(
        power,
        (s) => s.power?.inWatts
      ),
      speed: samplesOf<{ time: string; speed: { inMetersPerSecond: number } }>(
        speed,
        (s) => s.speed?.inMetersPerSecond
      ),
      cadence,
      distance: distanceIntervals(distance),
      laps: lapsOf(record),
    };
    if (includeRoute && record.exerciseRoute?.type === 'CONSENT_REQUIRED') {
      session.routeWithheld = true;
    }
    if (record.startZoneOffset) session.utcOffsetSecs = record.startZoneOffset.totalSeconds;
    if (record.endZoneOffset) session.endUtcOffsetSecs = record.endZoneOffset.totalSeconds;
    if (record.metadata?.dataOrigin) session.writingApp = record.metadata.dataOrigin;
    const device = deviceOf(record);
    if (device) session.device = device;
    return session;
  }

  const toSessions = async (records: LibrarySession[], includeRoute: boolean) => {
    const sessions: PlatformSession[] = [];
    if (records.length === 0) return sessions;
    const granted = await grantedTypes();
    for (const record of records) {
      if (record.metadata?.id) sessions.push(await toSession(record, includeRoute, granted));
    }
    return sessions;
  };

  return {
    async routeGranted() {
      return healthConnectSessionsGranted(api);
    },

    async seriesGranted() {
      const granted = await api.getGrantedPermissions();
      return SESSION_SERIES.filter((type) => holdsRead(granted, type)).sort();
    },

    async historyGranted() {
      return healthConnectHistoryGranted(api);
    },

    async requestRoute(recordId: string) {
      try {
        const route = pointsOf((await api.requestExerciseRoute(recordId)) as LibraryRoutePoint[]);
        return route.length > 0 ? route : null;
      } catch {
        // empty-on-error: a route not shared is a route the athlete declined.
        return null;
      }
    },

    async readSession(recordId: string) {
      let record: LibrarySession;
      try {
        record = (await api.readRecord('ExerciseSession', recordId)) as LibrarySession;
      } catch (error) {
        if (recordMissing(error)) throw new SessionGoneError(recordId);
        throw error;
      }
      return toSession({ ...record, recordType: 'ExerciseSession' }, true, await grantedTypes());
    },

    async changesToken() {
      const result = await api.getChanges({ recordTypes: ['ExerciseSession'] });
      return result.nextChangesToken;
    },

    async readSessions(query: SessionQuery): Promise<SessionPage> {
      const after = query.fromUnix === undefined ? 0 : query.fromUnix;
      const page = await api.readRecords('ExerciseSession', {
        timeRangeFilter: { operator: 'after', startTime: isoOf(after) },
        ascendingOrder: true,
        pageSize: SESSION_PAGE_SIZE,
        pageToken: query.pageToken,
      });
      return {
        sessions: await toSessions(page.records as LibrarySession[], query.includeRoute),
        nextPageToken: page.pageToken,
      };
    },

    async readChanges(token: string, includeRoute: boolean): Promise<SessionChanges> {
      const gone: SessionChanges = {
        upserted: [],
        deletedIds: [],
        nextToken: token,
        expired: true,
      };
      let changes;
      try {
        changes = await api.getChanges({ changesToken: token });
      } catch (error) {
        if (tokenExpired(error)) return gone;
        throw error;
      }
      if (changes.changesTokenExpired) return gone;
      const records = changes.upsertionChanges.map((c) => c.record).filter(isExerciseSession);
      return {
        upserted: await toSessions(records, includeRoute),
        deletedIds: changes.deletionChanges.map((d) => d.recordId),
        nextToken: changes.nextChangesToken,
        expired: false,
        hasMore: changes.hasMore,
      };
    },
  };
}
