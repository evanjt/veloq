/**
 * Scenario: the adapter turns what the Health Connect library returns into the
 * sessions the read logic hands to the engine.
 *
 * Expected behaviour: an exercise session carries its heart rate, power, speed,
 * cadence, distance and route as separate series in SI units; a route the
 * athlete has not consented to is left out; a changes token the platform no
 * longer honours reads as expired; a deletion reaches the read logic by id.
 */
import {
  HEALTH_CONNECT_PERMISSIONS,
  createHealthConnectPlatform,
  requestHealthConnectPermissions,
  type HealthConnectApi,
} from '@/features/health/lib/healthConnectPlatform';

const START = '2026-03-01T08:00:00.000Z';
const END = '2026-03-01T08:10:00.000Z';
const START_UNIX = Date.parse(START) / 1000; // true-instant: a fixture timestamp
const START_MS = Date.parse(START); // true-instant: a fixture timestamp

function at(secs: number): string {
  return new Date(Date.parse(START) + secs * 1000).toISOString(); // true-instant: a fixture timestamp
}

const WATCH = 'com.example.watch';
const STEPS = 'com.example.steps';
const BAND = 'com.example.band';

/** The package that wrote a record, as the library names it in its metadata. */
function originOf(record: unknown): string {
  return (record as { metadata?: { dataOrigin?: string } }).metadata?.dataOrigin ?? '';
}

function sessionRecord(extra: Record<string, unknown> = {}) {
  return {
    recordType: 'ExerciseSession' as const,
    metadata: { id: 'hc-1' },
    startTime: START,
    endTime: END,
    startZoneOffset: { id: 'Europe/Zurich', totalSeconds: 3600 },
    exerciseType: 8,
    laps: [{ startTime: START, endTime: at(300), length: { inMeters: 2500 } }],
    exerciseRoute: {
      type: 'DATA',
      route: [
        { time: at(0), latitude: 46.5, longitude: 7.25, altitude: { inMeters: 500 } },
        { time: at(5), latitude: 46.6, longitude: 7.26 },
      ],
    },
    ...extra,
  };
}

function fakeApi(overrides: Partial<HealthConnectApi> = {}) {
  const series: Record<string, unknown[]> = {
    HeartRate: [
      { startTime: START, endTime: END, samples: [{ time: at(0), beatsPerMinute: 120 }] },
    ],
    Power: [
      {
        startTime: START,
        endTime: END,
        samples: [{ time: at(0), power: { inWatts: 210, inKilocaloriesPerDay: 0 } }],
      },
    ],
    Speed: [
      {
        startTime: START,
        endTime: END,
        samples: [{ time: at(0), speed: { inMetersPerSecond: 7.5, inKilometersPerHour: 27 } }],
      },
    ],
    CyclingPedalingCadence: [
      { startTime: START, endTime: END, samples: [{ time: at(0), revolutionsPerMinute: 88 }] },
    ],
    Distance: [
      { startTime: START, endTime: at(300), distance: { inMeters: 2500 } },
      { startTime: at(300), endTime: END, distance: { inMeters: 2400 } },
    ],
    ExerciseSession: [sessionRecord()],
  };
  const api: HealthConnectApi = {
    ExerciseType: { BIKING: 8, RUNNING: 56 },
    getGrantedPermissions: jest.fn(async () =>
      ['ExerciseSession', 'HeartRate', 'Power', 'Speed', 'CyclingPedalingCadence', 'Distance'].map(
        (recordType) => ({ accessType: 'read', recordType })
      )
    ),
    requestPermission: jest.fn(async (wanted) => wanted),
    requestExerciseRoute: jest.fn(async () => sessionRecord().exerciseRoute.route),
    readRecord: jest.fn(async () => sessionRecord()),
    readRecords: jest.fn(async (type: string, options?: { dataOriginFilter?: string[] }) => ({
      records: (series[type] ?? []).filter(
        (r) => !options?.dataOriginFilter || options.dataOriginFilter.includes(originOf(r))
      ),
    })),
    getChanges: jest.fn(async () => ({
      upsertionChanges: [],
      deletionChanges: [],
      nextChangesToken: 'next',
      changesTokenExpired: false,
      hasMore: false,
    })),
    ...overrides,
  } as HealthConnectApi;
  return { api, series };
}

describe('readSessions', () => {
  it('maps a session to its series in SI units', async () => {
    const { api } = fakeApi();
    const page = await createHealthConnectPlatform(api).readSessions({ includeRoute: true });
    expect(page.sessions).toHaveLength(1);
    const [s] = page.sessions;
    expect(s).toMatchObject({
      id: 'hc-1',
      kind: 'BIKING',
      startUnix: START_UNIX,
      endUnix: START_UNIX + 600,
      utcOffsetSecs: 3600,
      heartRate: [{ startMs: START_MS, value: 120 }],
      power: [{ startMs: START_MS, value: 210 }],
      speed: [{ startMs: START_MS, value: 7.5 }],
      cadence: [{ startMs: START_MS, value: 88, recordType: 'CyclingPedalingCadence' }],
      laps: [
        {
          startUnix: START_UNIX,
          elapsedSecs: 300,
          distance: 2500,
          startMs: START_MS,
          endMs: START_MS + 300_000,
        },
      ],
    });
    expect(s?.route).toEqual([
      { timeMs: START_MS, lat: 46.5, lon: 7.25, altitude: 500 },
      { timeMs: START_MS + 5_000, lat: 46.6, lon: 7.26 },
    ]);
  });

  it('reads a session start, end and lap start that carry a fraction of a second as whole seconds, and keeps the fraction in a lap', async () => {
    const start = '2026-03-01T08:00:00.123Z';
    const end = '2026-03-01T08:10:00.456Z';
    const lapEnd = '2026-03-01T08:05:00.623Z';
    const { api, series } = fakeApi();
    series.ExerciseSession = [
      sessionRecord({
        startTime: start,
        endTime: end,
        laps: [{ startTime: start, endTime: lapEnd, length: { inMeters: 2500 } }],
      }),
    ];
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(Number.isInteger(s?.startUnix)).toBe(true);
    expect(s).toMatchObject({
      startUnix: START_UNIX,
      endUnix: START_UNIX + 600,
      laps: [
        {
          startUnix: START_UNIX,
          elapsedSecs: 300.5,
          startMs: Date.parse(start),
          endMs: Date.parse(lapEnd),
        },
      ],
    });
  });

  it('keeps each distance interval as the library wrote it', async () => {
    const { api } = fakeApi();
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s?.distance).toEqual([
      { startMs: START_MS, endMs: START_MS + 300_000, metres: 2500 },
      { startMs: START_MS + 300_000, endMs: START_MS + 600_000, metres: 2400 },
    ]);
  });

  it('reads each series from the app that wrote the workout, not from another app over the same minutes', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [sessionRecord({ metadata: { id: 'hc-1', dataOrigin: WATCH } })];
    series.Distance = [
      {
        startTime: START,
        endTime: END,
        distance: { inMeters: 10000 },
        metadata: { dataOrigin: WATCH },
      },
      {
        startTime: START,
        endTime: END,
        distance: { inMeters: 10000 },
        metadata: { dataOrigin: STEPS },
      },
    ];
    series.HeartRate = [
      {
        startTime: START,
        endTime: END,
        samples: [{ time: at(0), beatsPerMinute: 120 }],
        metadata: { dataOrigin: WATCH },
      },
      {
        startTime: START,
        endTime: END,
        samples: [{ time: at(0), beatsPerMinute: 60 }],
        metadata: { dataOrigin: STEPS },
      },
    ];
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s?.distance).toEqual([{ startMs: START_MS, endMs: START_MS + 600_000, metres: 10000 }]);
    expect(s?.heartRate).toEqual([{ startMs: START_MS, value: 120 }]);
    expect(api.readRecords).toHaveBeenCalledWith(
      'Distance',
      expect.objectContaining({ dataOriginFilter: [WATCH] })
    );
  });

  it('reads one other app for a series the workout app wrote none of, never a mix of apps', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [sessionRecord({ metadata: { id: 'hc-1', dataOrigin: WATCH } })];
    series.HeartRate = [
      {
        startTime: START,
        endTime: at(300),
        samples: [{ time: at(0), beatsPerMinute: 120 }],
        metadata: { dataOrigin: BAND },
      },
      {
        startTime: at(300),
        endTime: END,
        samples: [{ time: at(300), beatsPerMinute: 124 }],
        metadata: { dataOrigin: BAND },
      },
      {
        startTime: START,
        endTime: END,
        samples: [{ time: at(0), beatsPerMinute: 90 }],
        metadata: { dataOrigin: STEPS },
      },
    ];
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s?.heartRate).toEqual([
      { startMs: START_MS, value: 120 },
      { startMs: START_MS + 300_000, value: 124 },
    ]);
  });

  it('carries the route accuracies, millisecond times, zone, data origin and device', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [
      sessionRecord({
        endZoneOffset: { totalSeconds: 7200 },
        metadata: {
          id: 'hc-1',
          dataOrigin: 'com.example.recorder',
          device: { manufacturer: 'Acme', model: 'Rider 9', type: 2 },
        },
        exerciseRoute: {
          type: 'DATA',
          route: [
            {
              time: new Date(Date.parse(START) + 500).toISOString(), // true-instant: a fixture timestamp
              latitude: 46.5,
              longitude: 7.25,
              horizontalAccuracy: { inMeters: 3.5 },
              verticalAccuracy: { inMeters: Number.NaN },
            },
          ],
        },
      }),
    ];
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s).toMatchObject({
      endUtcOffsetSecs: 7200,
      writingApp: 'com.example.recorder',
      device: { manufacturer: 'Acme', model: 'Rider 9', kind: 'TYPE_PHONE' },
    });
    expect(s?.route).toEqual([
      { timeMs: START_MS + 500, lat: 46.5, lon: 7.25, horizontalAccuracy: 3.5 },
    ]);
  });

  it('leaves the route out when it was not asked for or not consented to', async () => {
    const { api, series } = fakeApi();
    const platform = createHealthConnectPlatform(api);
    expect((await platform.readSessions({ includeRoute: false })).sessions[0]?.route).toEqual([]);
    series.ExerciseSession = [
      sessionRecord({ exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] } }),
    ];
    expect((await platform.readSessions({ includeRoute: true })).sessions[0]?.route).toEqual([]);
  });

  it('names an exercise type the library does not list as OTHER_WORKOUT', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [sessionRecord({ exerciseType: 9999 })];
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s?.kind).toBe('OTHER_WORKOUT');
  });

  it('pages sessions by the library page token and starts after the given second', async () => {
    const { api } = fakeApi();
    (api.readRecords as jest.Mock).mockImplementationOnce(async () => ({
      records: [sessionRecord()],
      pageToken: 'p2',
    }));
    const platform = createHealthConnectPlatform(api);
    const page = await platform.readSessions({
      fromUnix: START_UNIX,
      includeRoute: true,
      pageToken: 'p1',
    });
    expect(page.nextPageToken).toBe('p2');
    const [type, options] = (api.readRecords as jest.Mock).mock.calls[0];
    expect(type).toBe('ExerciseSession');
    expect(options).toMatchObject({
      pageToken: 'p1',
      timeRangeFilter: { operator: 'after', startTime: START },
    });
  });

  it('keeps a session whose series the athlete has not granted, and reads no such series', async () => {
    const { api } = fakeApi({
      getGrantedPermissions: jest.fn(async () => [
        { accessType: 'read', recordType: 'ExerciseSession' },
        { accessType: 'read', recordType: 'HeartRate' },
      ]),
    });
    const [s] = (await createHealthConnectPlatform(api).readSessions({ includeRoute: true }))
      .sessions;
    expect(s?.power).toEqual([]);
    expect(s?.heartRate).toHaveLength(1);
    expect(api.readRecords).not.toHaveBeenCalledWith('Power', expect.anything());
  });

  it.each(['service connection dropped', 'rate limit exceeded'])(
    'rejects the read when a granted series fails with "%s", so no session is stored short of it',
    async (message) => {
      const { api } = fakeApi();
      const read = api.readRecords as jest.Mock;
      const base = read.getMockImplementation() as (type: string) => Promise<unknown>;
      read.mockImplementation(async (type: string) => {
        if (type === 'Power') throw new Error(message);
        return base(type);
      });
      await expect(
        createHealthConnectPlatform(api).readSessions({ includeRoute: true })
      ).rejects.toThrow(message);
    }
  );

  it('reads the granted record types once for a platform, not once per session', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [sessionRecord(), sessionRecord({ metadata: { id: 'hc-2' } })];
    const page = await createHealthConnectPlatform(api).readSessions({ includeRoute: true });
    expect(page.sessions).toHaveLength(2);
    expect(api.getGrantedPermissions).toHaveBeenCalledTimes(1);
  });
});

describe('a route the athlete has not shared', () => {
  const unshared = () => sessionRecord({ exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] } });

  it('is marked withheld, only when routes are read', async () => {
    const { api, series } = fakeApi();
    series.ExerciseSession = [unshared()];
    const platform = createHealthConnectPlatform(api);
    const [s] = (await platform.readSessions({ includeRoute: true })).sessions;
    expect(s?.routeWithheld).toBe(true);
    const [bare] = (await platform.readSessions({ includeRoute: false })).sessions;
    expect(bare?.routeWithheld).toBeUndefined();
  });

  it('is asked for by session id and mapped like a route that came with the record', async () => {
    const { api } = fakeApi();
    const route = await createHealthConnectPlatform(api).requestRoute('hc-1');
    expect(api.requestExerciseRoute).toHaveBeenCalledWith('hc-1');
    expect(route).toEqual([
      { timeMs: START_MS, lat: 46.5, lon: 7.25, altitude: 500 },
      { timeMs: START_MS + 5_000, lat: 46.6, lon: 7.26 },
    ]);
  });

  it('answers null when the athlete declines', async () => {
    const { api } = fakeApi({
      requestExerciseRoute: jest.fn(async () => {
        throw new Error('Exercise route access denied');
      }),
    });
    expect(await createHealthConnectPlatform(api).requestRoute('hc-1')).toBeNull();
  });

  it('reads one session again by id', async () => {
    const { api } = fakeApi();
    const s = await createHealthConnectPlatform(api).readSession('hc-1');
    expect(api.readRecord).toHaveBeenCalledWith('ExerciseSession', 'hc-1');
    expect(s?.route).toHaveLength(2);
    expect(s?.heartRate).toHaveLength(1);
  });
});

describe('readChanges', () => {
  it('hands upserted sessions and deleted ids on with the next token', async () => {
    const { api } = fakeApi({
      getChanges: jest.fn(async () => ({
        upsertionChanges: [{ record: sessionRecord() }, { record: { recordType: 'Steps' } }],
        deletionChanges: [{ recordId: 'gone' }],
        nextChangesToken: 'tok2',
        changesTokenExpired: false,
        hasMore: true,
      })) as unknown as HealthConnectApi['getChanges'],
    });
    const changes = await createHealthConnectPlatform(api).readChanges('tok1', true);
    expect(changes.upserted.map((s) => s.id)).toEqual(['hc-1']);
    expect(changes.deletedIds).toEqual(['gone']);
    expect(changes).toMatchObject({ nextToken: 'tok2', expired: false, hasMore: true });
    expect(api.getChanges).toHaveBeenCalledWith({ changesToken: 'tok1' });
  });

  it('reads an expired token as expired', async () => {
    const { api } = fakeApi({
      getChanges: jest.fn(async () => ({
        upsertionChanges: [],
        deletionChanges: [],
        nextChangesToken: '',
        changesTokenExpired: true,
        hasMore: false,
      })) as unknown as HealthConnectApi['getChanges'],
    });
    const changes = await createHealthConnectPlatform(api).readChanges('old', true);
    expect(changes.expired).toBe(true);
    expect(changes.upserted).toEqual([]);
  });

  it('reads a rejected call about an expired token as expired, and rethrows any other', async () => {
    const expired = fakeApi({
      getChanges: jest.fn(async () => {
        throw new Error('Changes token has expired');
      }) as unknown as HealthConnectApi['getChanges'],
    });
    expect((await createHealthConnectPlatform(expired.api).readChanges('old', true)).expired).toBe(
      true
    );
    const failing = fakeApi({
      getChanges: jest.fn(async () => {
        throw new Error('service unavailable');
      }) as unknown as HealthConnectApi['getChanges'],
    });
    await expect(createHealthConnectPlatform(failing.api).readChanges('t', true)).rejects.toThrow(
      'service unavailable'
    );
  });
});

describe('changesToken and permissions', () => {
  it('takes a token scoped to exercise sessions', async () => {
    const { api } = fakeApi();
    expect(await createHealthConnectPlatform(api).changesToken()).toBe('next');
    expect(api.getChanges).toHaveBeenCalledWith({ recordTypes: ['ExerciseSession'] });
  });

  it('reads the route as granted only with the session read permission', async () => {
    const { api } = fakeApi();
    expect(await createHealthConnectPlatform(api).routeGranted()).toBe(true);
    (api.getGrantedPermissions as jest.Mock).mockResolvedValueOnce([
      { accessType: 'read', recordType: 'HeartRate' },
    ]);
    expect(await createHealthConnectPlatform(api).routeGranted()).toBe(false);
  });

  it('reads the history grant from Android when the library never lists it', async () => {
    const { api } = fakeApi();
    (api.getGrantedPermissions as jest.Mock).mockResolvedValue([
      { accessType: 'read', recordType: 'ExerciseSession' },
    ]);
    api.historyAllowed = jest.fn(async () => true);
    expect(await createHealthConnectPlatform(api).historyGranted()).toBe(true);
    api.historyAllowed = jest.fn(async () => false);
    expect(await createHealthConnectPlatform(api).historyGranted()).toBe(false);
    api.historyAllowed = jest.fn(async () => {
      throw new Error('no answer');
    });
    expect(await createHealthConnectPlatform(api).historyGranted()).toBe(false);
  });

  it('reads the history grant as held only when the athlete granted it', async () => {
    const { api } = fakeApi();
    (api.getGrantedPermissions as jest.Mock).mockResolvedValueOnce([
      { accessType: 'read', recordType: 'ExerciseSession' },
    ]);
    expect(await createHealthConnectPlatform(api).historyGranted()).toBe(false);
    (api.getGrantedPermissions as jest.Mock).mockResolvedValueOnce([
      { accessType: 'read', recordType: 'ExerciseSession' },
      { accessType: 'read', recordType: 'ReadHealthDataHistory' },
    ]);
    expect(await createHealthConnectPlatform(api).historyGranted()).toBe(true);
  });

  it('names the granted series a session read takes, and no other record type', async () => {
    const { api } = fakeApi();
    (api.getGrantedPermissions as jest.Mock).mockResolvedValueOnce([
      { accessType: 'read', recordType: 'ExerciseSession' },
      { accessType: 'read', recordType: 'Power' },
      { accessType: 'read', recordType: 'Weight' },
      { accessType: 'write', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'HeartRate' },
    ]);
    expect(await createHealthConnectPlatform(api).seriesGranted()).toEqual(['HeartRate', 'Power']);
  });

  it('requests the first-slice list and reports whether sessions may be read', async () => {
    const { api } = fakeApi();
    expect(await requestHealthConnectPermissions(api)).toBe(true);
    expect(api.requestPermission).toHaveBeenCalledWith(HEALTH_CONNECT_PERMISSIONS);
    const types = HEALTH_CONNECT_PERMISSIONS.map((p) => p.recordType);
    expect(types).toEqual(
      expect.arrayContaining(['ExerciseSession', 'HeartRate', 'Power', 'Speed', 'Distance'])
    );
    (api.requestPermission as jest.Mock).mockResolvedValueOnce([]);
    expect(await requestHealthConnectPermissions(api)).toBe(false);
  });

  it('asks for the history read, without which only the last 30 days are read', async () => {
    const { api } = fakeApi();
    await requestHealthConnectPermissions(api);
    expect(api.requestPermission).toHaveBeenCalledWith(
      expect.arrayContaining([{ accessType: 'read', recordType: 'ReadHealthDataHistory' }])
    );
  });
});
