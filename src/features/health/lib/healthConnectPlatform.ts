/**
 * Health Connect behind the read logic's platform port.
 *
 * The library is handed in as `HealthConnectApi`, so this file holds the
 * mapping and no native import. Each exercise session is read together with the
 * series recorded inside its time range, and every series keeps the platform's
 * own samples apart from the others: the read logic joins them by second.
 * Units are SI (metres, metres per second, watts); the library reports in the
 * unit each record was written with, so the `in...` fields are read.
 *
 * A route comes with its record and a type: only `DATA` carries positions, and
 * `CONSENT_REQUIRED` (the athlete has not shared that route) reads as no route.
 * A series whose read is refused leaves the session without it, never without
 * the session.
 */
import type {
  HealthPlatform,
  PlatformLap,
  PlatformSession,
  RoutePoint,
  SessionChanges,
  SessionPage,
  SessionQuery,
  TimedValue,
} from './healthConnectSync';

const SESSION_PAGE_SIZE = 50;
const SERIES_PAGE_SIZE = 5000;

interface Interval {
  startTime: string;
  endTime: string;
}

interface LibraryRoutePoint {
  time: string;
  latitude: number;
  longitude: number;
  altitude?: { inMeters: number };
}

interface LibrarySession extends Interval {
  recordType: 'ExerciseSession';
  metadata?: { id?: string };
  startZoneOffset?: { totalSeconds: number };
  exerciseType: number;
  laps?: { startTime: string; endTime: string; length: { inMeters: number } }[];
  exerciseRoute?: { type: string; route: LibraryRoutePoint[] };
}

type Granted = { accessType: string; recordType: string };

/** The part of `react-native-health-connect` the adapter uses. */
export interface HealthConnectApi {
  /** The library's exercise type constants, name to number. */
  ExerciseType: Record<string, number>;
  getGrantedPermissions(): Promise<Granted[]>;
  requestPermission(permissions: { accessType: 'read'; recordType: string }[]): Promise<Granted[]>;
  readRecords(
    recordType: string,
    options: {
      timeRangeFilter:
        | { operator: 'between'; startTime: string; endTime: string }
        | { operator: 'after'; startTime: string };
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

/** What the first slice reads: sessions and the series recorded inside them. */
export const HEALTH_CONNECT_PERMISSIONS = [
  'ExerciseSession',
  'HeartRate',
  'Power',
  'Speed',
  'CyclingPedalingCadence',
  'StepsCadence',
  'Distance',
  'ElevationGained',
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

function holdsSessionRead(granted: Granted[]): boolean {
  return granted.some((p) => p.accessType === 'read' && p.recordType === 'ExerciseSession');
}

// The library reports instants as ISO 8601 strings.
function unixOf(iso: string): number {
  return Date.parse(iso) / 1000;
}

function isoOf(unix: number): string {
  return new Date(unix * 1000).toISOString(); // true-instant: a Health Connect query bound is a real instant
}

function numberOf(record: unknown, pick: (r: never) => number | undefined): number | undefined {
  const value = pick(record as never);
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function samplesOf<S extends { time: string }>(
  records: unknown[],
  pick: (sample: S) => number | undefined
): TimedValue[] {
  const out: TimedValue[] = [];
  for (const record of records) {
    for (const sample of (record as { samples?: S[] }).samples ?? []) {
      const value = numberOf(sample, pick as (r: never) => number | undefined);
      if (value !== undefined) out.push({ unix: unixOf(sample.time), value });
    }
  }
  return out.sort((a, b) => a.unix - b.unix);
}

/** Distance records are intervals; the series is the distance from the start at each interval's end. */
function distanceFromStart(records: unknown[]): TimedValue[] {
  const intervals = (records as (Interval & { distance?: { inMeters: number } })[])
    .filter((r) => typeof r.distance?.inMeters === 'number')
    .sort((a, b) => unixOf(a.endTime) - unixOf(b.endTime));
  let total = 0;
  return intervals.map((r) => {
    total += r.distance?.inMeters ?? 0;
    return { unix: unixOf(r.endTime), value: total };
  });
}

function routeOf(record: LibrarySession, includeRoute: boolean): RoutePoint[] {
  if (!includeRoute || record.exerciseRoute?.type !== 'DATA') return [];
  return record.exerciseRoute.route.map((p) => {
    const point: RoutePoint = { unix: unixOf(p.time), lat: p.latitude, lon: p.longitude };
    if (p.altitude && Number.isFinite(p.altitude.inMeters)) point.altitude = p.altitude.inMeters;
    return point;
  });
}

function lapsOf(record: LibrarySession): PlatformLap[] {
  return (record.laps ?? []).map((lap) => ({
    startUnix: unixOf(lap.startTime),
    elapsedSecs: unixOf(lap.endTime) - unixOf(lap.startTime),
    distance: lap.length.inMeters,
  }));
}

function isExerciseSession(record: { recordType?: string }): record is LibrarySession {
  return record.recordType === 'ExerciseSession';
}

/** The bound the engine's expired-token branch reads from a rejected call. */
function tokenExpired(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /token/i.test(text) && /(expired|invalid)/i.test(text);
}

export function createHealthConnectPlatform(api: HealthConnectApi): HealthPlatform {
  const kindNames = new Map(Object.entries(api.ExerciseType).map(([name, n]) => [n, name]));

  async function readAll(type: string, range: Interval): Promise<unknown[]> {
    const out: unknown[] = [];
    let pageToken: string | undefined;
    do {
      const page = await api.readRecords(type, {
        timeRangeFilter: {
          operator: 'between',
          startTime: range.startTime,
          endTime: range.endTime,
        },
        ascendingOrder: true,
        pageSize: SERIES_PAGE_SIZE,
        pageToken,
      });
      out.push(...page.records);
      pageToken = page.pageToken;
    } while (pageToken);
    return out;
  }

  // A refused or failed series read leaves the session without that series.
  const seriesOf = (type: string, range: Interval) => readAll(type, range).catch(() => []);

  async function toSession(
    record: LibrarySession,
    includeRoute: boolean
  ): Promise<PlatformSession> {
    const range = { startTime: record.startTime, endTime: record.endTime };
    const [heartRate, power, speed, pedalling, steps, distance] = await Promise.all([
      seriesOf('HeartRate', range),
      seriesOf('Power', range),
      seriesOf('Speed', range),
      seriesOf('CyclingPedalingCadence', range),
      seriesOf('StepsCadence', range),
      seriesOf('Distance', range),
    ]);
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
      cadence: [
        ...samplesOf<{ time: string; revolutionsPerMinute: number }>(
          pedalling,
          (s) => s.revolutionsPerMinute
        ),
        ...samplesOf<{ time: string; rate: number }>(steps, (s) => s.rate),
      ].sort((a, b) => a.unix - b.unix),
      distance: distanceFromStart(distance),
      laps: lapsOf(record),
    };
    if (record.startZoneOffset) session.utcOffsetSecs = record.startZoneOffset.totalSeconds;
    return session;
  }

  const toSessions = async (records: LibrarySession[], includeRoute: boolean) => {
    const sessions: PlatformSession[] = [];
    for (const record of records) {
      if (record.metadata?.id) sessions.push(await toSession(record, includeRoute));
    }
    return sessions;
  };

  return {
    async routeGranted() {
      return healthConnectSessionsGranted(api);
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
