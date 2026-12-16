/**
 * Health Connect behind the read logic's platform port.
 *
 * The library is handed in as `HealthConnectApi`, so this file holds the
 * mapping and no native import. Each exercise session is read together with the
 * series recorded inside its time range, and every series keeps the platform's
 * own samples apart from the others, with the library's times as milliseconds.
 * The engine joins them by second. Units are SI (metres, metres per second,
 * watts); the library reports in the unit each record was written with, so the
 * `in...` fields are read.
 *
 * A route comes with its record and a type: only `DATA` carries positions.
 * `CONSENT_REQUIRED` (the athlete has not shared that route) marks the session
 * as withheld, and `requestRoute` shows the platform's dialog for it.
 * A series whose read is refused leaves the session without it, never without
 * the session.
 */
import type {
  CadenceReading,
  DistanceInterval,
  HealthPlatform,
  PlatformDevice,
  PlatformLap,
  PlatformSession,
  Reading,
  RoutePoint,
  SessionChanges,
  SessionPage,
  SessionQuery,
} from './healthConnectSync';

const SESSION_PAGE_SIZE = 50;
const SERIES_PAGE_SIZE = 5000;

/** The record types a cadence reading is tagged with, as the library names them. */
const PEDALLING = 'CyclingPedalingCadence';
const STEPS = 'StepsCadence';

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
  'StepsCadence',
  'Distance',
  'ElevationGained',
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'SleepSession',
  'Weight',
  'ReadHealthDataHistory',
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

// A value the engine can take: a finite number, otherwise absent.
function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function millisOf(iso: string): number {
  return Date.parse(iso);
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
    const cadence: CadenceReading[] = [
      ...samplesOf<{ time: string; revolutionsPerMinute: number }>(
        pedalling,
        (s) => s.revolutionsPerMinute
      ).map((r) => ({ ...r, recordType: PEDALLING })),
      ...samplesOf<{ time: string; rate: number }>(steps, (s) => s.rate).map((r) => ({
        ...r,
        recordType: STEPS,
      })),
    ].sort((a, b) => a.startMs - b.startMs);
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
    for (const record of records) {
      if (record.metadata?.id) sessions.push(await toSession(record, includeRoute));
    }
    return sessions;
  };

  return {
    async routeGranted() {
      return healthConnectSessionsGranted(api);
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
      const record = (await api.readRecord('ExerciseSession', recordId)) as LibrarySession;
      return toSession({ ...record, recordType: 'ExerciseSession' }, true);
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
