/**
 * Tests for useRecordingMetrics hook
 *
 * Covers: speed, avgSpeed, distance, heartrate, power, cadence, elevation,
 * elevationGain, calories, lapDistance, lapTime computation.
 */

import { renderHook } from '@testing-library/react-native';
import { useRecordingStore, streamTotals } from '@/features/recording/stores/RecordingStore';
import { useRecordingMetrics } from '@/features/recording/hooks/useRecordingMetrics';
import { heartRateKcalPerMinute } from '@/features/recording/lib/heartRateCalories';
import type { Athlete, RecordingStreams, RecordingLap } from '@/types';

let mockProfile: Athlete | null = null;
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: mockProfile }) }));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EMPTY_STREAMS: RecordingStreams = {
  time: [],
  latlng: [],
  altitude: [],
  heartrate: [],
  power: [],
  cadence: [],
  speed: [],
  distance: [],
};

function resetStore() {
  useRecordingStore.getState().reset();
}

function setStoreState(partial: Record<string, unknown>) {
  // Injecting streams wholesale is what the crash restore does, so the totals
  // are scanned back the same way it scans them.
  const streams = partial.streams as RecordingStreams | undefined;
  useRecordingStore.setState(
    streams && !('totals' in partial) ? { ...partial, totals: streamTotals(streams) } : partial
  );
}

/** Build streams with reasonable defaults for a simple recording */
function makeStreams(overrides: Partial<RecordingStreams> = {}): RecordingStreams {
  return { ...EMPTY_STREAMS, ...overrides };
}

function liveSensors(
  values: Partial<Record<'heartrate' | 'power' | 'cadence', number>>,
  at = Date.now()
) {
  return {
    heartrate: values.heartrate === undefined ? null : { value: values.heartrate, at },
    power: values.power === undefined ? null : { value: values.power, at },
    cadence: values.cadence === undefined ? null : { value: values.cadence, at },
  };
}

function makeLap(overrides: Partial<RecordingLap> = {}): RecordingLap {
  return {
    index: 0,
    startTime: 0,
    endTime: 60,
    startIndex: 0,
    endIndex: 0,
    movingEndTime: 60,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('useRecordingMetrics', () => {
  beforeEach(() => {
    resetStore();
  });

  afterEach(() => {
    resetStore();
    mockProfile = null;
  });

  // -------------------------------------------------------------------------
  // Empty / no data
  // -------------------------------------------------------------------------

  vaultIt('returns all zeros when streams are empty', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      streams: EMPTY_STREAMS,
      laps: [],
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.speed).toBe(0);
    expect(result.current.avgSpeed).toBe(0);
    expect(result.current.distance).toBe(0);
    expect(result.current.heartrate).toBe(0);
    expect(result.current.power).toBe(0);
    expect(result.current.cadence).toBe(0);
    expect(result.current.elevation).toBeNull();
    expect(result.current.elevationGain).toBe(0);
    expect(result.current.calories).toBe(0);
    expect(result.current.lapDistance).toBe(0);
    expect(result.current.lapTime).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Current values (last element in streams)
  // -------------------------------------------------------------------------

  it('returns the last element of each stream as current value', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now() - 60000,
      pausedDuration: 0,
      laps: [],
      latestSensor: liveSensors({ heartrate: 155, power: 250, cadence: 90 }),
      streams: makeStreams({
        time: [0, 10, 20, 30],
        speed: [0, 5.0, 7.5, 8.0],
        distance: [0, 50, 125, 205],
        heartrate: [60, 120, 140, 155],
        power: [0, 100, 200, 250],
        cadence: [0, 70, 80, 90],
        altitude: [100, 102, 105, 110],
        latlng: [
          [0, 0],
          [0.001, 0.001],
          [0.002, 0.002],
          [0.003, 0.003],
        ],
      }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.speed).toBe(8.0);
    expect(result.current.distance).toBe(205);
    expect(result.current.heartrate).toBe(155);
    expect(result.current.power).toBe(250);
    expect(result.current.cadence).toBe(90);
    expect(result.current.elevation).toBe(110);
  });

  // -------------------------------------------------------------------------
  // Single data point
  // -------------------------------------------------------------------------

  it('handles a single data point', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      laps: [],
      latestSensor: liveSensors({ heartrate: 120, power: 150, cadence: 80 }),
      streams: makeStreams({
        time: [0],
        speed: [5.0],
        distance: [0],
        heartrate: [120],
        power: [150],
        cadence: [80],
        altitude: [200],
        latlng: [[48.0, 11.0]],
      }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.speed).toBe(5.0);
    expect(result.current.distance).toBe(0);
    expect(result.current.heartrate).toBe(120);
    expect(result.current.power).toBe(150);
    expect(result.current.cadence).toBe(80);
    expect(result.current.elevation).toBe(200);
    expect(result.current.elevationGain).toBe(0); // Single point -> no gain
    // time[0] = 0, avgSpeed = 0/0 -> 0
    expect(result.current.avgSpeed).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Average speed
  // -------------------------------------------------------------------------

  it('calculates average speed as distance / elapsed seconds, 0 when elapsed is 0 or distance is not finite', async () => {
    // avgSpeed = last distance / last time; guarded to 0 when elapsed is 0 or
    // the result is not finite.
    const cases: { time: number[]; distance: number[]; expected: number }[] = [
      { time: [0, 50, 100], distance: [0, 400, 1000], expected: 10 }, // 1000m / 100s
      { time: [0], distance: [0], expected: 0 },
      { time: [0, 100], distance: [0, NaN], expected: 0 },
      { time: [0, 100], distance: [0, Infinity], expected: 0 },
    ];

    for (const { time, distance, expected } of cases) {
      setStoreState({
        status: 'recording',
        activityType: 'Ride',
        startTime: Date.now() - 100000,
        pausedDuration: 0,
        laps: [],
        streams: makeStreams({
          time,
          speed: time.map(() => 5),
          distance,
          altitude: time.map(() => 0),
          latlng: time.map((_, i) => [i * 0.001, i * 0.001]),
        }),
      });

      const { result } = await renderHook(() => useRecordingMetrics());
      expect(result.current.avgSpeed).toBe(expected);
    }
  });

  vaultIt('exposes speeds only, with no pace in seconds per km', async () => {
    const { result } = await renderHook(() => useRecordingMetrics());
    expect(result.current).not.toHaveProperty('pace');
    expect(result.current).not.toHaveProperty('avgPace');
  });

  // -------------------------------------------------------------------------
  // Elevation gain
  // -------------------------------------------------------------------------

  it('counts a rise in elevation gain only once its mean clears the margin', async () => {
    // Each reading is the mean of it and its neighbours, and a rise counts once
    // it is 3 m above the last level counted.
    const cases: { altitude: number[]; expected: number }[] = [
      { altitude: [100, 120, 110, 130, 125], expected: 17.5 }, // means 110, 110, 120, 121.7, 127.5
      { altitude: [100, 102, 100, 102, 100, 102], expected: 0 }, // jitter under the margin
      { altitude: [100, 100, 100], expected: 0 }, // flat
      { altitude: [300, 200, 100], expected: 0 }, // pure descent
    ];

    for (const { altitude, expected } of cases) {
      setStoreState({
        status: 'recording',
        activityType: 'Ride',
        startTime: Date.now(),
        pausedDuration: 0,
        laps: [],
        streams: makeStreams({
          time: altitude.map((_, i) => i * 10),
          speed: altitude.map(() => 5),
          distance: altitude.map((_, i) => i * 50),
          altitude,
          latlng: altitude.map((_, i) => [i * 0.001, 0]),
        }),
      });

      const { result } = await renderHook(() => useRecordingMetrics());
      expect(result.current.elevationGain).toBe(expected);
    }
  });

  // -------------------------------------------------------------------------
  // Calories
  // -------------------------------------------------------------------------

  it('estimates calories per activity-type MET over elapsed hours', async () => {
    // calories = elapsed_hours * 70 kg * MET. MET resolves by the engine's sport family:
    // cycling 8, running 10, walking 4, swimming 7, any other sport 6.
    const cases: { type: string; seconds: number; expected: number }[] = [
      { type: 'Ride', seconds: 3600, expected: 560 },
      { type: 'VirtualRide', seconds: 3600, expected: 560 },
      { type: 'MountainBikeRide', seconds: 3600, expected: 560 },
      { type: 'Cyclocross', seconds: 3600, expected: 560 },
      { type: 'Handcycle', seconds: 3600, expected: 560 },
      { type: 'Velomobile', seconds: 3600, expected: 560 },
      { type: 'Run', seconds: 3600, expected: 700 },
      { type: 'Treadmill', seconds: 3600, expected: 700 },
      { type: 'Run', seconds: 1800, expected: 350 },
      { type: 'Hike', seconds: 7200, expected: 560 },
      { type: 'Swim', seconds: 3600, expected: 490 },
      { type: 'OpenWaterSwim', seconds: 3600, expected: 490 },
      { type: 'Other', seconds: 3600, expected: 420 },
    ];

    for (const { type, seconds, expected } of cases) {
      setStoreState({
        status: 'recording',
        activityType: type,
        startTime: Date.now() - seconds * 1000,
        pausedDuration: 0,
        laps: [],
        streams: makeStreams({
          time: [0, seconds],
          speed: [5, 5],
          distance: [0, 18000],
          altitude: [0, 0],
          latlng: [
            [0, 0],
            [0.1, 0],
          ],
        }),
      });

      const { result } = await renderHook(() => useRecordingMetrics());
      expect(result.current.calories).toBe(expected);
    }
  });

  it("weighs the athlete by the profile's weight", async () => {
    // One moving hour of a ride without heart rate is 8 MET times the weight;
    // with no weight on the profile the estimate keeps 70 kg.
    const cases: { profile: Partial<Athlete>; expected: number }[] = [
      { profile: { weightKg: 90 }, expected: 720 },
      { profile: { weightKg: 75 }, expected: 600 },
      { profile: {}, expected: 560 },
    ];

    for (const { profile, expected } of cases) {
      mockProfile = { id: 'a1', name: 'Test Rider', ...profile };
      setStoreState({
        status: 'recording',
        activityType: 'Ride',
        startTime: Date.now() - 3_600_000,
        pausedDuration: 0,
        laps: [],
        streams: makeStreams({
          time: [0, 3600],
          speed: [5, 5],
          distance: [0, 18000],
          altitude: [0, 0],
          latlng: [
            [0, 0],
            [0.1, 0],
          ],
        }),
      });

      const { result } = await renderHook(() => useRecordingMetrics());
      expect({ profile, calories: result.current.calories }).toEqual({
        profile,
        calories: expected,
      });
    }
  });

  it('returns 0 calories when elapsed time is 0', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      laps: [],
      latestSensor: liveSensors({ heartrate: 120, power: 150, cadence: 80 }),
      streams: makeStreams({
        time: [0],
        speed: [5],
        distance: [0],
        altitude: [0],
        latlng: [[0, 0]],
      }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.calories).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Lap metrics
  // -------------------------------------------------------------------------

  it('calculates lap distance from last lap end position', async () => {
    // The hook uses lastLap.endTime as an index into streams.distance:
    // lapStartDistance = streams.distance[Math.min(Math.round(endTime), lastIdx)]
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      streams: makeStreams({
        time: [0, 30, 60, 90, 120],
        speed: [5, 5, 5, 5, 5],
        distance: [0, 250, 500, 750, 1000],
        altitude: [0, 0, 0, 0, 0],
        latlng: [
          [0, 0],
          [0.001, 0],
          [0.002, 0],
          [0.003, 0],
          [0.004, 0],
        ],
      }),
      laps: [
        makeLap({
          index: 0,
          startTime: 0,
          endTime: 60,
          endIndex: 2, // the lap ended on sample index 2, cumulative distance 500
          movingEndTime: 60,
        }),
      ],
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    // The last lap ended on the sample whose cumulative distance is 500, and the
    // current total is 1000, so the in-progress lap covers 1000 - 500 = 500.
    expect(result.current.lapDistance).toBe(500);
  });

  it('returns full distance as lap distance when no laps exist', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      streams: makeStreams({
        time: [0, 30, 60],
        speed: [5, 5, 5],
        distance: [0, 250, 500],
        altitude: [0, 0, 0],
        latlng: [
          [0, 0],
          [0.001, 0],
          [0.002, 0],
        ],
      }),
      laps: [],
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.lapDistance).toBe(500);
  });

  it('computes lap time as moving time minus last lap endTime, clamped to 0', async () => {
    // lapTime = max(0, (elapsed - paused) - lastLap.endTime), paused counted from
    // the pauses closed before the last sample. A pause longer than the lap clamps
    // it to 0 rather than going negative.
    const fivePointStream = makeStreams({
      time: [0, 30, 60, 90, 120],
      speed: [5, 5, 5, 5, 5],
      distance: [0, 250, 500, 750, 1000],
      altitude: [0, 0, 0, 0, 0],
      latlng: [
        [0, 0],
        [0.001, 0],
        [0.002, 0],
        [0.003, 0],
        [0.004, 0],
      ],
    });
    const cases: {
      pauseIntervals: { start: number; end: number }[];
      endTime: number;
      expected: number;
    }[] = [
      { pauseIntervals: [], endTime: 60, expected: 60 }, // 120 - 60
      { pauseIntervals: [{ start: 40, end: 60 }], endTime: 60, expected: 40 }, // (120 - 20) - 60
      { pauseIntervals: [{ start: 10, end: 110 }], endTime: 60, expected: 0 }, // clamped
    ];

    for (const { pauseIntervals, endTime, expected } of cases) {
      const pausedDuration = pauseIntervals.reduce((ms, p) => ms + (p.end - p.start) * 1000, 0);
      setStoreState({
        status: 'recording',
        activityType: 'Ride',
        startTime: Date.now() - 120_000,
        pausedDuration,
        pauseIntervals,
        streams: fivePointStream,
        laps: [makeLap({ index: 0, startTime: 0, endTime })],
      });

      const { result } = await renderHook(() => useRecordingMetrics());
      expect(result.current.lapTime).toBe(expected);
    }
  });

  it('keeps moving time and average speed running through a stretch with no fix', async () => {
    // Scenario: 3000 m recorded by 540 s, the next fix has not arrived at 600 s.
    // Expected behaviour: the average is over the 600 s the timer shows.
    const now = Date.now();
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: now - 600_000,
      pausedDuration: 0,
      laps: [],
      streams: makeStreams({
        time: [0, 540],
        speed: [5, 5],
        distance: [0, 3000],
        altitude: [0, 0],
        latlng: [
          [0, 0],
          [0.03, 0],
        ],
      }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());
    expect(result.current.avgSpeed).toBeCloseTo(5, 1);
    expect(result.current.lapTime).toBeCloseTo(600, 0);
  });

  it('leaves an open pause out of the moving time its averages and lap time use', async () => {
    // Scenario: stationary from 10 s, the pause opens at 10 s, the last sample is at 20 s.
    // Expected behaviour: moving time is 10 s, the same window the timer shows.
    const now = Date.now();
    setStoreState({
      status: 'paused',
      activityType: 'Ride',
      startTime: now - 25_000,
      _pauseStart: now - 15_000,
      pausedDuration: 0,
      pauseIntervals: [],
      streams: makeStreams({
        time: [0, 10, 20],
        speed: [5, 0, 0],
        distance: [0, 50, 50],
        altitude: [0, 0, 0],
        latlng: [
          [0, 0],
          [0.001, 0],
          [0.001, 0],
        ],
      }),
      laps: [],
    });

    const { result } = await renderHook(() => useRecordingMetrics());
    expect(result.current.lapTime).toBe(10);
    expect(result.current.avgSpeed).toBe(5);
  });

  // -------------------------------------------------------------------------
  // Null/undefined handling in streams
  // -------------------------------------------------------------------------

  vaultIt('treats missing stream values as 0 via nullish coalescing', async () => {
    // Simulate sparse streams where some arrays are shorter
    const streams: RecordingStreams = {
      time: [0, 30],
      latlng: [[0, 0]],
      altitude: [],
      heartrate: [],
      power: [],
      cadence: [],
      speed: [5],
      distance: [0],
    };

    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      laps: [],
      streams,
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    // Should not throw; values default to 0 for missing indices
    expect(result.current.heartrate).toBe(0);
    expect(result.current.power).toBe(0);
    expect(result.current.cadence).toBe(0);
  });

  // -------------------------------------------------------------------------
  // Recomputation on stream changes
  // -------------------------------------------------------------------------

  it('recomputes when streams change', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      laps: [],
      streams: makeStreams({
        time: [0, 10],
        speed: [0, 5],
        distance: [0, 50],
        altitude: [100, 100],
        latlng: [
          [0, 0],
          [0.001, 0],
        ],
      }),
    });

    const { result, rerender } = await renderHook(() => useRecordingMetrics());

    expect(result.current.distance).toBe(50);

    // Add more data points
    setStoreState({
      streams: makeStreams({
        time: [0, 10, 20],
        speed: [0, 5, 8],
        distance: [0, 50, 130],
        altitude: [100, 100, 112],
        latlng: [
          [0, 0],
          [0.001, 0],
          [0.002, 0],
        ],
      }),
    });

    await rerender({});

    expect(result.current.distance).toBe(130);
    expect(result.current.speed).toBe(8);
    // Means 100, 104 and 106: the rise to 104 clears the margin.
    expect(result.current.elevationGain).toBe(4);
  });

  // -------------------------------------------------------------------------
  // Integration: realistic cycling recording
  // -------------------------------------------------------------------------

  it('produces coherent metrics for a realistic 10-minute ride', async () => {
    // 10 minutes, covering 3km, climbing 50m
    const numPoints = 11; // one every 60 seconds
    const time: number[] = [];
    const speed: number[] = [];
    const distance: number[] = [];
    const altitude: number[] = [];
    const heartrate: number[] = [];
    const latlng: [number, number][] = [];

    for (let i = 0; i < numPoints; i++) {
      time.push(i * 60); // every 60s
      speed.push(5.0); // constant 5 m/s (18 km/h)
      distance.push(i * 300); // 300m per interval
      altitude.push(100 + i * 5); // steady 5m climb per interval
      heartrate.push(120 + i * 2);
      latlng.push([48.0 + i * 0.001, 11.0]);
    }

    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now() - 600000,
      pausedDuration: 0,
      laps: [],
      latestSensor: liveSensors({ heartrate: 140 }),
      streams: makeStreams({
        time,
        speed,
        distance,
        altitude,
        heartrate,
        power: [],
        cadence: [],
        latlng,
      }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    // Distance: 10 * 300 = 3000m
    expect(result.current.distance).toBe(3000);

    // Avg speed: 3000m / 600s = 5 m/s
    expect(result.current.avgSpeed).toBe(5);

    // Speed: last = 5
    expect(result.current.speed).toBe(5);

    // Elevation: last = 100 + 10*5 = 150
    expect(result.current.elevation).toBe(150);

    // Elevation gain: the means run 102.5 to 147.5, and the last 2.5 m is
    // under the margin, so 145 - 102.5
    expect(result.current.elevationGain).toBe(42.5);

    // Heartrate: last = 120 + 10*2 = 140
    expect(result.current.heartrate).toBe(140);

    // Calories: (600/3600) * 70 * 8 = 93.33 -> rounded to 93
    expect(result.current.calories).toBeCloseTo(93, 0);
  });
});

describe("useRecordingMetrics reads the store's running totals", () => {
  beforeEach(resetStore);

  /// Scenario: the hook rescanned the altitude and heart-rate arrays on every
  /// fix, so a five-hour ride at 1 Hz walked 18,000 entries three times a
  /// second.
  ///
  /// Expected behaviour: it reads the accumulator the store keeps per sample.
  /// A total that disagrees with the stream proves which one is being read.
  vaultIt('reports the accumulated elevation gain rather than rescanning the stream', async () => {
    setStoreState({
      streams: makeStreams({
        time: [0, 1, 2],
        altitude: [100, 110, 105],
        distance: [0, 10, 20],
        speed: [0, 10, 10],
      }),
      totals: { ...streamTotals(EMPTY_STREAMS), elevationGain: 777 },
    });

    const { result } = await renderHook(() => useRecordingMetrics());
    expect(result.current.elevationGain).toBe(777);
  });

  // The recorded stream starts at the first point, which outdoors waits for a
  // GPS fix, so a connected strap has a number well before the stream does.
  vaultIt('reads the live heart rate while the stream is still empty', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      streams: EMPTY_STREAMS,
      laps: [],
      latestSensor: { heartrate: { value: 142, at: Date.now() }, power: null, cadence: null },
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.heartrate).toBe(142);
  });

  vaultIt('reads the live power and cadence while the stream is still empty', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      streams: EMPTY_STREAMS,
      laps: [],
      latestSensor: liveSensors({ power: 210, cadence: 88 }),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.power).toBe(210);
    expect(result.current.cadence).toBe(88);
  });

  it('reads 0 for power and cadence that have gone stale', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      streams: EMPTY_STREAMS,
      laps: [],
      latestSensor: liveSensors({ power: 210, cadence: 88 }, Date.now() - 6000),
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.power).toBe(0);
    expect(result.current.cadence).toBe(0);
  });

  vaultIt('reads 0 for a sensor that has gone stale', async () => {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      streams: EMPTY_STREAMS,
      laps: [],
      latestSensor: {
        heartrate: { value: 142, at: Date.now() - 6000 },
        power: null,
        cadence: null,
      },
    });

    const { result } = await renderHook(() => useRecordingMetrics());

    expect(result.current.heartrate).toBe(0);
  });

  it('takes the calorie average from the accumulated pulse, not a filter over the stream', async () => {
    const heartrate = Array.from({ length: 40 }, () => 100);
    setStoreState({
      status: 'recording',
      startTime: Date.now() - 39_000,
      pausedDuration: 0,
      activityType: 'Ride',
      streams: makeStreams({
        time: heartrate.map((_, i) => i),
        altitude: heartrate.map(() => 0),
        distance: heartrate.map((_, i) => i * 5),
        speed: heartrate.map(() => 5),
        heartrate,
      }),
      totals: { ...streamTotals(EMPTY_STREAMS), heartrateSum: 40 * 160, heartrateCount: 40 },
    });

    const { result } = await renderHook(() => useRecordingMetrics());
    const kcalPerMin = (-55.0969 + 0.6309 * 160 + 0.1988 * 70 + 0.2017 * 35) / 4.184;
    expect(result.current.calories).toBe(Math.round(kcalPerMin * (39 / 60)));
  });

  it("takes the heart-rate equation's age from the profile, and assumes 35 without one", async () => {
    const heartrate = Array.from({ length: 40 }, () => 100);
    const kcalFor = async (profile: Partial<Athlete>) => {
      mockProfile = { id: 'a1', name: 'Test Rider', weightKg: 60, sex: 'M', ...profile };
      setStoreState({
        status: 'recording',
        startTime: Date.now() - 39_000,
        pausedDuration: 0,
        activityType: 'Ride',
        streams: makeStreams({
          time: heartrate.map((_, i) => i),
          altitude: heartrate.map(() => 0),
          distance: heartrate.map((_, i) => i * 5),
          speed: heartrate.map(() => 5),
          heartrate,
        }),
        totals: { ...streamTotals(EMPTY_STREAMS), heartrateSum: 40 * 140, heartrateCount: 40 },
      });
      const { result } = await renderHook(() => useRecordingMetrics());
      return result.current.calories;
    };
    const at52 = heartRateKcalPerMinute({
      avgHeartrate: 140,
      weightKg: 60,
      ageYears: 52,
      sex: 'M',
    });
    expect(await kcalFor({ ageYears: 52 })).toBe(Math.round(at52 * (39 / 60)));
    expect(await kcalFor({})).toBe(
      Math.round(
        heartRateKcalPerMinute({ avgHeartrate: 140, weightKg: 60, ageYears: 35, sex: 'M' }) *
          (39 / 60)
      )
    );
    expect(await kcalFor({ ageYears: 52 })).not.toBe(await kcalFor({}));
  });

  it("takes the heart-rate equation by the profile's sex", async () => {
    const heartrate = Array.from({ length: 40 }, () => 100);
    const kcalFor = async (profile: Partial<Athlete>) => {
      mockProfile = { id: 'a1', name: 'Test Rider', weightKg: 60, ...profile };
      setStoreState({
        status: 'recording',
        startTime: Date.now() - 39_000,
        pausedDuration: 0,
        activityType: 'Ride',
        streams: makeStreams({
          time: heartrate.map((_, i) => i),
          altitude: heartrate.map(() => 0),
          distance: heartrate.map((_, i) => i * 5),
          speed: heartrate.map(() => 5),
          heartrate,
        }),
        totals: { ...streamTotals(EMPTY_STREAMS), heartrateSum: 40 * 140, heartrateCount: 40 },
      });
      const { result } = await renderHook(() => useRecordingMetrics());
      return result.current.calories;
    };
    const female = (-20.4022 + 0.4472 * 140 - 0.1263 * 60 + 0.074 * 35) / 4.184;
    expect(await kcalFor({ sex: 'F' })).toBe(Math.round(female * (39 / 60)));
    expect(await kcalFor({ sex: 'M' })).toBeGreaterThan(await kcalFor({ sex: 'F' }));
  });
});

describe('the current altitude tile', () => {
  beforeEach(resetStore);

  async function withAltitude(altitude: number[]) {
    setStoreState({
      status: 'recording',
      activityType: 'Ride',
      startTime: Date.now(),
      pausedDuration: 0,
      laps: [],
      streams: makeStreams({
        time: altitude.map((_, i) => i * 10),
        speed: altitude.map(() => 5),
        distance: altitude.map((_, i) => i * 50),
        altitude,
        latlng: altitude.map((_, i) => [i * 0.001, 0]),
      }),
    });
    return (await renderHook(() => useRecordingMetrics())).result.current.elevation;
  }

  it('holds the last valid reading when the latest fix has no altitude', async () => {
    expect(await withAltitude([448, 450, NaN])).toBe(450);
  });

  it('reads a real sea level as 0', async () => {
    expect(await withAltitude([2, 0])).toBe(0);
  });

  it('has no reading when no fix has carried an altitude', async () => {
    expect(await withAltitude([NaN, NaN])).toBeNull();
  });
});
