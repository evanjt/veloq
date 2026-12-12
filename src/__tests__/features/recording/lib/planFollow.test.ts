import {
  type PlanLine,
  advance,
  followablePlan,
  formatTarget,
  readWorkoutFollow,
  remainingMetres,
  remainingSeconds,
  startFollow,
  syncFollow,
  type PlanLine as PlanLinePlanFollowRideRun,
  formatLineDuration,
  type PlanLine as PlanLineStrengthFollow,
} from '@/features/recording/lib/planFollow';
import { restoreRecordingBackup } from '@/features/recording/lib/restoreRecordingBackup';
import {
  buildRecordingBackup,
  loadRecordingBackup,
  saveRecordingBackup,
} from '@/features/recording/lib/storage/recordingBackup';
import { useRecordingStore, workoutAt } from '@/features/recording/stores/RecordingStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import type { RecordingBackup } from '@/types';
import {
  FfiAbsoluteUnits,
  FfiPlanLineKind,
  FfiPlannedCategory,
  FfiTargetMetric,
  type FfiPlanLine,
  type FfiPlannedEvent,
} from 'veloqrs';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: '/mock/docs/',
      getInfoAsync: jest.fn(async (path: string) => ({ exists: mockFiles.has(path) })),
      moveAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
        const content = mockFiles.get(from);
        if (content === undefined) throw new Error('ENOENT');
        mockFiles.set(to, content);
        mockFiles.delete(from);
      }),
      writeAsStringAsync: jest.fn(async (path: string, data: string) => {
        mockFiles.set(path, data);
      }),
      readAsStringAsync: jest.fn(async (path: string) => mockFiles.get(path)),
      deleteAsync: jest.fn(async (path: string) => {
        mockFiles.delete(path);
      }),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
  ])
);

const mockFiles = new Map<string, string>();

const T0 = 1_800_000_000_000;

const SEC = 1000;

const store = () => useRecordingStore.getState();

function fixAt(seconds: number, metresNorth: number) {
  // One degree of latitude is about 111.2 km.
  return {
    latitude: 46 + metresNorth / 111_195,
    longitude: 7,
    altitude: 500,
    accuracy: 5,
    speed: 3,
    heading: 0,
    timestamp: T0 + seconds * SEC,
  };
}

const plan = {
  name: 'Kilometre repeats',
  lines: [
    { kind: 'work', text: 'Warm up', durationSeconds: 120 },
    { kind: 'work', text: 'Kilometre', durationSeconds: 300, distanceMetres: 1000 },
    { kind: 'work', text: 'Jog', durationSeconds: 60 },
  ] satisfies PlanLine[],
};

function start(type: 'Run' | 'VirtualRun', mode: 'gps' | 'indoor', withPlan: typeof plan | null) {
  store().startRecording(type, mode, 7);
  store().followWorkout(withPlan);
}

const timed = (text: string, durationSeconds: number | null): PlanLinePlanFollowRideRun => ({
  kind: 'work',
  text,
  durationSeconds,
});

const distance = (text: string, distanceMetres: number, durationSeconds: number | null = null) => ({
  ...timed(text, durationSeconds),
  distanceMetres,
});

const work = (text: string, durationSeconds: number | null = null): PlanLineStrengthFollow => ({
  kind: 'work',
  text,
  durationSeconds,
});

const rest = (text: string, durationSeconds: number): PlanLineStrengthFollow => ({
  kind: 'rest',
  text,
  durationSeconds,
});

afterAll(settleVariants);

describe('liveWorkoutGuidance', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 0);
  });

  /**
   * The planned ride or run a recording follows lives in the recording store, on
   * the moving clock and the recorded distance, and travels through the crash
   * backup with the ride.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(T0);
    mockFiles.clear();
    useAuthStore.setState({ athleteId: 'athlete-a', isAuthenticated: true });
    store().reset();
  });

  afterEach(() => {
    store().reset();
    jest.useRealTimers();
  });

  it('counts a timed step down on active time, with a pause left out', () => {
    start('Run', 'gps', plan);
    jest.setSystemTime(T0 + 30 * SEC);
    store().pauseRecording();
    jest.setSystemTime(T0 + 90 * SEC);
    expect(workoutAt(store(), Date.now())?.remainingSeconds).toBe(90);
    store().resumeRecording();
    expect(workoutAt(store(), Date.now())?.remainingSeconds).toBe(90);
    jest.setSystemTime(T0 + 100 * SEC);
    expect(workoutAt(store(), Date.now())?.remainingSeconds).toBe(80);
  });

  it('advances a distance step on the distance recorded since it began', () => {
    start('Run', 'gps', plan);
    store().addGpsPoint(fixAt(0, 0));
    // The warm-up runs out at 120 s and the kilometre starts from 300 m.
    store().addGpsPoint(fixAt(121, 300));
    expect(store().workout?.follow.index).toBe(1);
    expect(store().workout?.follow.lineStartDistance).toBeCloseTo(300, 0);
    // 300 s into the kilometre is its estimate, and 800 m is not a kilometre.
    store().addGpsPoint(fixAt(420, 1100));
    expect(store().workout?.follow.index).toBe(1);
    jest.setSystemTime(T0 + 420 * SEC);
    expect(workoutAt(store(), Date.now())?.remainingMetres).toBeCloseTo(200, 0);
    store().addGpsPoint(fixAt(470, 1305));
    expect(store().workout?.follow.index).toBe(2);
  });

  it('lets the athlete advance an indoor distance step that has no distance to finish it', () => {
    start('VirtualRun', 'indoor', plan);
    jest.setSystemTime(T0 + 3600 * SEC);
    store().addIndoorSample();
    expect(store().workout?.follow.index).toBe(1);
    expect(workoutAt(store(), Date.now())?.remainingMetres).toBeNull();
    store().advanceWorkout();
    expect(store().workout?.follow.index).toBe(2);
  });

  it('keeps recording once the last step is done', () => {
    start('Run', 'gps', plan);
    store().advanceWorkout();
    store().advanceWorkout();
    store().advanceWorkout();
    expect(store().workout?.follow.finishedAt).not.toBeNull();
    expect(store().status).toBe('recording');
    expect(store().pairedEventId).toBe(7);
  });

  it('records with no guidance when there is no plan, and keeps the pairing', () => {
    start('Run', 'gps', null);
    expect(store().workout).toBeNull();
    expect(store().pairedEventId).toBe(7);
    store().advanceWorkout();
    expect(store().status).toBe('recording');
  });

  it('restores the same plan, step and progress from the backup', async () => {
    start('Run', 'gps', plan);
    store().addGpsPoint(fixAt(0, 0));
    store().addGpsPoint(fixAt(121, 300));
    jest.setSystemTime(T0 + 150 * SEC);
    const backup = buildRecordingBackup(store());
    expect(backup).not.toBeNull();
    await saveRecordingBackup(backup!);
    const saved = store().workout;
    store().reset();

    const loaded = await loadRecordingBackup();
    jest.setSystemTime(T0 + 400 * SEC);
    restoreRecordingBackup(loaded!);

    expect(store().workout).toEqual(saved);
    // The time the app was away is credited as a pause, so the moving clock and
    // the step's progress resume where the backup left them.
    const view = workoutAt(store(), Date.now());
    expect(view?.follow.index).toBe(1);
    expect(view?.remainingMetres).toBeCloseTo(1000, 0);
  });

  it('restores an old backup with no guidance, and drops a malformed plan rather than the ride', async () => {
    start('Run', 'gps', plan);
    store().addGpsPoint(fixAt(0, 0));
    const backup = buildRecordingBackup(store()) as RecordingBackup & { workout?: unknown };
    store().reset();

    const { workout: _, ...old } = backup;
    restoreRecordingBackup(old as RecordingBackup);
    expect(store().status).toBe('paused');
    expect(store().workout).toBeNull();
    expect(store().pairedEventId).toBe(7);
    store().reset();

    for (const broken of [
      { name: 'x', follow: { lines: 'no', index: 0 } },
      { name: 'x', follow: { ...backup.workout!.follow, index: 99 } },
      { name: 'x', follow: { ...backup.workout!.follow, lines: [{ kind: 'work', text: 1 }] } },
      'nonsense',
    ]) {
      restoreRecordingBackup({ ...old, workout: broken } as unknown as RecordingBackup);
      expect(store().status).toBe('paused');
      expect(store().workout).toBeNull();
      expect(store().streams.time).toHaveLength(1);
      store().reset();
    }
  });
});

describe('planFollowRideRun', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 1);
  });

  describe('timed steps on the active clock', () => {
    const lines = [timed('A', 120), timed('B', 60), timed('C', 60), timed('D', 60)];

    it('counts the active clock it is given, so paused time never shows up', () => {
      // The caller's clock is the recording's moving time: 30 active seconds,
      // then a 60-second pause the moving clock does not advance through.
      const s = syncFollow(startFollow(lines, 0, null), 30 * SEC, null);
      expect(s.index).toBe(0);
      expect(remainingSeconds(s, 30 * SEC)).toBe(90);
    });

    it('crosses several timed steps once each when the screen catches up after a long gap', () => {
      const s = syncFollow(startFollow(lines, 0, null), 250 * SEC, null);
      expect(s.index).toBe(3);
      expect(s.lineStartedAt).toBe(240 * SEC);
      expect(remainingSeconds(s, 250 * SEC)).toBe(50);
      // A second sync at the same moment is a no-op, not another crossing.
      expect(syncFollow(s, 250 * SEC, null)).toBe(s);
    });

    it('never shows more than the step itself when read a moment before it began', () => {
      const s = advance(startFollow(lines, 0, null), 100 * SEC, null);
      expect(remainingSeconds(s, 99.4 * SEC)).toBe(60);
    });
  });

  describe('distance steps', () => {
    const lines = [distance('Kilometre', 1000, 300), timed('Jog', 60)];

    it('holds a distance step past its estimated duration until the distance is covered', () => {
      const s = syncFollow(startFollow(lines, 0, 0), 300 * SEC, 800);
      expect(s.index).toBe(0);
      expect(remainingMetres(s, 800)).toBe(200);
      // The supplied duration on a distance step is an estimate, not a countdown.
      expect(remainingSeconds(s, 300 * SEC)).toBeNull();
    });

    it('completes the distance step at its distance, measured from where it started', () => {
      const atStart = syncFollow(startFollow(lines, 0, 0), 10 * SEC, 250);
      const s = syncFollow(atStart, 330 * SEC, 1000);
      expect(s.index).toBe(1);
      expect(s.lineStartedAt).toBe(330 * SEC);
      expect(s.lineStartDistance).toBe(1000);
      expect(remainingSeconds(s, 330 * SEC)).toBe(60);
    });

    it('measures a later distance step from the distance it started at', () => {
      const two = [distance('', 500), distance('', 500), timed('Done', null)];
      let s = startFollow(two, 0, 2000);
      s = syncFollow(s, 100 * SEC, 2499);
      expect(s.index).toBe(0);
      s = syncFollow(s, 110 * SEC, 2510);
      expect(s.index).toBe(1);
      expect(s.lineStartDistance).toBe(2500);
      s = syncFollow(s, 200 * SEC, 3000);
      expect(s.index).toBe(2);
    });

    it('never completes a distance step without distance data, and lets the athlete advance it', () => {
      let s = syncFollow(startFollow(lines, 0, null), 3600 * SEC, null);
      expect(s.index).toBe(0);
      expect(remainingMetres(s, null)).toBeNull();
      s = advance(s, 3600 * SEC, null);
      expect(s.index).toBe(1);
    });

    it('starts measuring a distance step once distance becomes available', () => {
      let s = syncFollow(startFollow(lines, 0, null), 10 * SEC, 400);
      expect(s.index).toBe(0);
      expect(remainingMetres(s, 400)).toBe(1000);
      s = syncFollow(s, 200 * SEC, 1400);
      expect(s.index).toBe(1);
    });
  });

  describe('untimed steps and the end of the plan', () => {
    it('never completes an untimed step on its own', () => {
      const lines = [timed('Easy until the bridge', null), timed('Home', 60)];
      const s = syncFollow(startFollow(lines, 0, 0), 7200 * SEC, 30000);
      expect(s.index).toBe(0);
      expect(s.finishedAt).toBeNull();
      expect(advance(s, 7200 * SEC, 30000).index).toBe(1);
    });

    it('marks the plan finished at the last step boundary', () => {
      const lines = [timed('Only', 60)];
      const s = syncFollow(startFollow(lines, 0, null), 90 * SEC, null);
      expect(s.finishedAt).toBe(60 * SEC);
      expect(advance(s, 95 * SEC, null)).toBe(s);
    });
  });

  describe('targets', () => {
    vaultIt('shows a pace range in its supplied units without an absolute pace', () => {
      expect(formatTarget({ metric: 'pace', low: 90, high: 95, units: '%pace' })).toBe(
        '90–95% pace'
      );
    });

    vaultIt('shows a relative heart-rate target with its conversion where it has one', () => {
      const relative = { metric: 'hr', low: 75, high: 85, units: '%lthr' } as const;
      expect(formatTarget(relative)).toBe('75–85% LTHR');
      expect(formatTarget({ ...relative, absolute: { low: 128, high: 145, units: 'bpm' } })).toBe(
        '75–85% LTHR (128–145 bpm)'
      );
    });

    vaultIt('shows power relative to FTP, absolute watts and a zone in their own terms', () => {
      expect(
        formatTarget({
          metric: 'power',
          low: 105,
          high: 105,
          units: '%ftp',
          absolute: { low: 263, high: 263, units: 'W' },
        })
      ).toBe('105% FTP (263 W)');
      expect(formatTarget({ metric: 'power', low: 200, high: 220, units: 'w' })).toBe('200–220 W');
      expect(formatTarget({ metric: 'power', low: 2, high: 2, units: 'power_zone' })).toBe(
        'Z2 power'
      );
    });
  });

  describe('followablePlan', () => {
    const event = (lines: FfiPlanLine[]): FfiPlannedEvent => ({
      id: 7,
      name: 'Track session',
      day: '2026-01-02',
      sport: 'Run',
      category: FfiPlannedCategory.Workout,
      lines,
      bar: [],
    });

    it('takes the engine lines in the shape a recording freezes', () => {
      const plan = followablePlan(
        [
          event([
            {
              kind: FfiPlanLineKind.Work,
              text: 'Hard',
              durationSeconds: 240,
              distanceMetres: 1200,
              targets: [
                {
                  metric: FfiTargetMetric.HeartRate,
                  low: 80,
                  high: 80,
                  units: '%lthr',
                  absolute: { low: 120, high: 120, units: FfiAbsoluteUnits.Bpm },
                },
                {
                  metric: FfiTargetMetric.Power,
                  low: 90,
                  high: 95,
                  units: '%ftp',
                  absolute: { low: 225, high: 238, units: FfiAbsoluteUnits.Watts },
                },
                { metric: FfiTargetMetric.Pace, low: 90, high: 95, units: '%pace' },
              ],
            },
            { kind: FfiPlanLineKind.Rest, text: 'Float', targets: [] },
          ]),
        ],
        7
      );
      expect(plan?.lines).toEqual([
        {
          kind: 'work',
          text: 'Hard',
          durationSeconds: 240,
          distanceMetres: 1200,
          targets: [
            {
              metric: 'hr',
              low: 80,
              high: 80,
              units: '%lthr',
              absolute: { low: 120, high: 120, units: 'bpm' },
            },
            {
              metric: 'power',
              low: 90,
              high: 95,
              units: '%ftp',
              absolute: { low: 225, high: 238, units: 'W' },
            },
            { metric: 'pace', low: 90, high: 95, units: '%pace' },
          ],
        },
        { kind: 'rest', text: 'Float', durationSeconds: null },
      ]);
      expect(plan?.lines[0].targets?.map(formatTarget)[0]).toBe('80% LTHR (120 bpm)');
      // A recording freezes these lines into its crash backup, which reads them back.
      const follow = startFollow(plan?.lines ?? [], 0, 0);
      expect(readWorkoutFollow({ name: 'Track session', follow })?.follow.lines).toEqual(
        plan?.lines
      );
    });

    it('reads a stored follow without a bar, as a 0.4.x crash backup holds it, as an empty bar', () => {
      const follow = startFollow([work('Squats', 60)], 0, 0);
      const restored = readWorkoutFollow({ name: 'Legs', follow });
      expect(restored).toEqual({ name: 'Legs', bar: [], follow });
    });

    it('keeps a stored bar through a backup round trip', () => {
      const bar = [{ seconds: 60, zone: 3, rest: false }];
      const follow = startFollow([work('Squats', 60)], 0, 0);
      expect(
        readWorkoutFollow(JSON.parse(JSON.stringify({ name: 'Legs', bar, follow })))?.bar
      ).toEqual(bar);
    });

    vaultIt('gives nothing to follow for an empty plan or another event', () => {
      expect(followablePlan([event([])], 7)).toBeNull();
      expect(
        followablePlan([event([{ kind: FfiPlanLineKind.Work, text: 'A', targets: [] }])], 8)
      ).toBeNull();
    });
  });
});

describe('strengthFollow', () => {
  beforeAll(() => {
    useVariant('expo-file-system/legacy', 1);
  });

  describe('formatLineDuration', () => {
    vaultIt('writes the on-screen duration in the locale units, minutes as min', () => {
      expect(formatLineDuration(90)).toBe('1 min 30 s');
      expect(formatLineDuration(45)).toBe('45 s');
      expect(formatLineDuration(300)).toBe('5 min');
    });
  });

  describe('follow state', () => {
    const lines = [work('A', 10), work('B'), rest('Rest', 5)];

    it('starts on the first line with its countdown', () => {
      const s = startFollow(lines, 0);
      expect(s.index).toBe(0);
      expect(remainingSeconds(s, 3 * SEC)).toBe(7);
    });

    it('a timed line advances itself when its time is up', () => {
      const s = syncFollow(startFollow(lines, 0), 10 * SEC);
      expect(s.index).toBe(1);
      expect(remainingSeconds(s, 12 * SEC)).toBeNull();
    });

    it('does not advance early, and an untimed line never advances itself', () => {
      expect(syncFollow(startFollow(lines, 0), 9_999).index).toBe(0);
      const onB = syncFollow(startFollow(lines, 0), 10 * SEC);
      expect(syncFollow(onB, 10 * SEC + 3600 * SEC).index).toBe(1);
    });

    it('a tick advances to the next line and restarts its clock', () => {
      const onB = advance(startFollow(lines, 0), 4 * SEC);
      expect(onB.index).toBe(1);
      const onRest = advance(onB, 20 * SEC);
      expect(onRest.index).toBe(2);
      expect(remainingSeconds(onRest, 22 * SEC)).toBe(3);
    });

    it('catches up through several expired lines after the app was backgrounded', () => {
      const timed = [work('A', 10), work('B', 10), work('C', 10)];
      const s = syncFollow(startFollow(timed, 0), 25 * SEC);
      expect(s.index).toBe(2);
      expect(remainingSeconds(s, 25 * SEC)).toBe(5);
    });

    it('the last line ending finishes the session at its own boundary', () => {
      const timed = [work('A', 10), work('B', 10)];
      const s = syncFollow(startFollow(timed, 1000), 500 * SEC);
      expect(s.finishedAt).toBe(1000 + 20 * SEC);
    });

    it('a tick on the last line finishes at the tick time, and later ticks change nothing', () => {
      const one = [work('A')];
      const done = advance(startFollow(one, 0), 42 * SEC);
      expect(done.finishedAt).toBe(42 * SEC);
      expect(advance(done, 99 * SEC)).toBe(done);
      expect(syncFollow(done, 99 * SEC)).toBe(done);
    });

    vaultIt('an empty plan is finished at once', () => {
      expect(startFollow([], 5).finishedAt).toBe(5);
    });
  });

  describe('followablePlan', () => {
    const line = (text: string): FfiPlanLine => ({ kind: FfiPlanLineKind.Work, text, targets: [] });
    const event = (id: number, lines: FfiPlanLine[]): FfiPlannedEvent => ({
      id,
      name: 'Legs',
      day: '2026-01-02',
      sport: 'WeightTraining',
      category: FfiPlannedCategory.Workout,
      lines,
      bar: [],
    });

    it('finds the paired event and names it', () => {
      const plan = followablePlan([event(1, []), event(2, [line('Squats')])], 2);
      expect(plan).toEqual({ name: 'Legs', lines: [work('Squats')], bar: [] });
    });

    it('carries the engine step bar with the lines', () => {
      const bar = [
        { seconds: 300, zone: 2, rest: false },
        { seconds: 60, rest: true },
      ];
      const plan = followablePlan([{ ...event(2, [line('Squats')]), bar }], 2);
      expect(plan?.bar).toEqual(bar);
    });

    vaultIt('is null with no event or nothing to follow', () => {
      expect(followablePlan([], 2)).toBeNull();
      expect(followablePlan([event(2, [])], 2)).toBeNull();
      expect(followablePlan([event(1, [line('Squats')])], 2)).toBeNull();
    });
  });
});
