import {
  defaultEntrySport,
  entrySportChips,
  entryGpsState,
  followableLine,
  lineStrengthStart,
  planStartSport,
  recordingEntryHref,
  startableLines,
  startableWorkouts,
  resolveEntryGps,
} from '@/features/recording/lib/recordEntry';
import { planRecordingStart } from '@/features/recording/lib/armCountdown';
import { locationGrant } from '@/shared/app/permissions/locationGrant';
import type { LocationPermissionResponse } from 'expo-location';
import {
  FfiPlanLineKind,
  FfiWeekPlanKind,
  type FfiPlanLine,
  type FfiPlannedEvent,
  type FfiStepBlock,
  type FfiWeekPlanLine,
} from 'veloqrs';
import { plannedEvent } from '@/__tests__/__shared__/plannedEvent';
import type { ActivityType } from '@/types';

const TODAY = '2026-01-06';

describe('the source workouts the record screen offers', () => {
  it('leaves out a workout an activity has answered and keeps one still open', () => {
    const events: FfiPlannedEvent[] = [
      plannedEvent({ id: 1, name: 'Answered', day: TODAY, pairedActivityId: 'i1' }),
      plannedEvent({ id: 2, name: 'Open', day: TODAY }),
    ];
    expect(startableWorkouts(events).map((e) => e.id)).toEqual([2]);
    expect(startableWorkouts([])).toEqual([]);
  });
});

function line(patch: Partial<FfiWeekPlanLine>): FfiWeekPlanLine {
  return {
    id: 'l1',
    week: '2026-01-05',
    day: null,
    sport: 'Run',
    text: 'Easy run',
    savedWorkoutId: undefined,
    savedWorkoutName: undefined,
    copiedFromActivityId: undefined,
    activityIds: [],
    steps: [],
    follow: false,
    lines: [],
    bar: [],
    kind: FfiWeekPlanKind.Session,
    note: '',
    onlyInVeloq: false,
    position: 0,
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  } as FfiWeekPlanLine;
}

vaultDescribe('the sport Start begins before any is chosen', () => {
  it('answers the last recorded sport first', () => {
    expect(defaultEntrySport(['Swim'], ['Run'])).toBe('Swim');
  });

  it('answers the most common library sport when nothing is recorded yet', () => {
    expect(defaultEntrySport([], ['Run', 'Ride'])).toBe('Run');
  });

  it('skips a library sport the recorder cannot start', () => {
    expect(defaultEntrySport([], ['TrackRide', 'Run'])).toBe('Run');
  });

  it('answers Ride for an empty library', () => {
    expect(defaultEntrySport([], [])).toBe('Ride');
  });
});

vaultDescribe('the sport a plan row starts', () => {
  const cases: [ActivityType | null, ActivityType, ActivityType][] = [
    ['VirtualRide', 'Ride', 'VirtualRide'],
    ['Treadmill', 'Run', 'Treadmill'],
    [null, 'Ride', 'Ride'],
    ['Run', 'Ride', 'Ride'],
    ['WeightTraining', 'Ride', 'Ride'],
    ['Ride', 'WeightTraining', 'WeightTraining'],
  ];

  it.each(cases)('tapped %s over a planned %s starts %s', (tapped, planned, expected) => {
    expect(planStartSport(tapped, planned)).toBe(expected);
  });
});

describe('the lines the record screen offers', () => {
  it('offers today and the undated lines of the week, not another day', () => {
    const lines = [
      line({ id: 'any' }),
      line({ id: 'today', day: TODAY }),
      line({ id: 'monday', day: '2026-01-05' }),
      line({ id: 'friday', day: '2026-01-09' }),
    ];
    expect(startableLines(lines, TODAY).map((l) => l.id)).toEqual(['any', 'today']);
  });

  it('offers a session or a race to start, never a note, time away or a target', () => {
    const lines = [
      line({ id: 'session', day: TODAY }),
      line({ id: 'race', day: TODAY, kind: FfiWeekPlanKind.Race }),
      line({ id: 'note', day: TODAY, kind: FfiWeekPlanKind.Note, sport: '' }),
      line({ id: 'away', day: TODAY, kind: FfiWeekPlanKind.Away, sport: '' }),
      line({ id: 'target', kind: FfiWeekPlanKind.Target, sport: '' }),
    ];
    expect(startableLines(lines, TODAY).map((l) => l.id)).toEqual(['session', 'race']);
  });

  it('leaves out a line already recorded from, and offers nothing for an empty week', () => {
    const lines = [line({ id: 'done', day: TODAY, activityIds: ['i1'] }), line({ id: 'open' })];
    expect(startableLines(lines, TODAY).map((l) => l.id)).toEqual(['open']);
    expect(startableLines([], TODAY)).toEqual([]);
  });
});

describe('how a strength line starts', () => {
  it("starts from the line's own workout and never the saved one, then a copied session", () => {
    const held = line({ savedWorkoutId: 'w1', workoutId: 'own-1', copiedFromActivityId: 'i1' });
    expect(lineStrengthStart(held)).toEqual({ kind: 'Entry', id: held.id });
    expect(lineStrengthStart(line({ savedWorkoutId: 'w1', copiedFromActivityId: 'i1' }))).toEqual({
      kind: 'Activity',
      id: 'i1',
    });
    expect(lineStrengthStart(line({ copiedFromActivityId: 'i1' }))).toEqual({
      kind: 'Activity',
      id: 'i1',
    });
  });

  it('starts a plain recording for a line of text alone', () => {
    expect(lineStrengthStart(line({ text: '3x10 squat' }))).toBeNull();
  });
});

describe('the route a Start takes', () => {
  it('starts the recording on arrival', () => {
    const href = recordingEntryHref('Ride');
    expect(href).toBe('/recording/Ride?from=entry');
    const from = new URLSearchParams(href.split('?')[1]).get('from') ?? undefined;
    expect(planRecordingStart({ canRecord: true, status: 'idle', from })).toBe('start');
  });

  it('carries a followed workout', () => {
    expect(recordingEntryHref('Run', 77)).toBe('/recording/Run?from=entry&pairedEventId=77');
  });

  it('carries a week plan line apart from a paired event', () => {
    expect(recordingEntryHref('Run', undefined, 'line-1')).toBe(
      '/recording/Run?from=entry&lineId=line-1'
    );
    expect(recordingEntryHref('Run', 77, 'line-1')).toBe(
      '/recording/Run?from=entry&pairedEventId=77&lineId=line-1'
    );
  });
});

describe('GPS state before a ride', () => {
  const granted = {
    servicesEnabled: true,
    permission: 'granted',
    fix: null,
    timedOut: false,
    precision: 'precise',
    rejectThreshold: 30,
  } as const;

  it('names the device switch at once when location is off', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: false })).toBe('servicesOff');
  });

  it('is checking while the switch has not been read yet', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: null })).toBe('checking');
  });

  it('is denied when the switch is on and the permission is refused', () => {
    expect(resolveEntryGps({ ...granted, permission: 'denied' })).toBe('none');
  });

  it('names an approximate grant before the first fix rather than waiting it out', () => {
    expect(resolveEntryGps({ ...granted, precision: 'approximate' })).toBe('approximate');
  });

  it('names an approximate grant over a coarse fix', () => {
    expect(resolveEntryGps({ ...granted, precision: 'approximate', fix: { accuracy: 500 } })).toBe(
      'approximate'
    );
  });

  it('names the switch over an approximate grant', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: false, precision: 'approximate' })).toBe(
      'servicesOff'
    );
  });
});

describe('GPS readiness under an approximate location grant', () => {
  const coarse = {
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'coarse' },
  } as LocationPermissionResponse;

  it('reads a granted coarse response with a 500 m fix as approximate, not weak', () => {
    expect(entryGpsState(500, 30, locationGrant(coarse).precision)).toBe('approximate');
  });

  it('is approximate before the first fix, since no fix will be tight enough', () => {
    expect(entryGpsState(null, 30, 'approximate')).toBe('approximate');
  });

  it('keeps a precise grant on the fix alone', () => {
    expect(entryGpsState(500, 30, 'precise')).toBe('weak');
    expect(entryGpsState(8, 30, 'precise')).toBe('ready');
  });
});

describe('the steps a recording follows from a line', () => {
  const engineLines: FfiPlanLine[] = [
    { kind: FfiPlanLineKind.Work, text: '8min hard', durationSeconds: 480, targets: [] },
    { kind: FfiPlanLineKind.Rest, text: '2min easy', durationSeconds: 120, targets: [] },
    {
      kind: FfiPlanLineKind.Work,
      text: '400m',
      durationSeconds: 90,
      distanceMetres: 400,
      targets: [],
    },
  ];
  const bar: FfiStepBlock[] = [
    { seconds: 480, zone: 5, rest: false },
    { seconds: 120, rest: true },
    { seconds: 90, rest: false },
  ];

  it('follows the lines and bar the engine read for an accepted line', () => {
    const plan = followableLine(line({ text: '4x8min hard, 2min easy', lines: engineLines, bar }));
    expect(plan?.name).toBe('4x8min hard, 2min easy');
    expect(plan?.bar).toEqual(bar);
    expect(plan?.lines).toEqual([
      { kind: 'work', text: '8min hard', durationSeconds: 480 },
      { kind: 'rest', text: '2min easy', durationSeconds: 120 },
      { kind: 'work', text: '400m', durationSeconds: 90, distanceMetres: 400 },
    ]);
  });

  it('follows nothing for a line the engine gave no lines, as one not accepted', () => {
    expect(followableLine(line({ lines: [], bar: [] }))).toBeNull();
    expect(followableLine(undefined)).toBeNull();
  });

  it('lists a swim by its lines and never counts it down by distance', () => {
    const plan = followableLine(line({ sport: 'Swim', lines: engineLines, bar }));
    expect(plan?.lines.map((l) => l.distanceMetres)).toEqual([undefined, undefined, undefined]);
    expect(plan?.lines[2].durationSeconds).toBeNull();
  });
});

describe('the sports the record row offers as icons', () => {
  it('gives one of two sports that draw the same icon', () => {
    const chips = entrySportChips(['Kayaking', 'Canoeing'], 'Kayaking');
    expect(chips.filter((c) => c === 'Kayaking' || c === 'Canoeing')).toEqual(['Kayaking']);
  });

  it('puts a chosen look-alike in its twin place', () => {
    const chips = entrySportChips(['Run', 'Kayaking', 'Yoga'], 'Canoeing');
    expect(chips.slice(0, 3)).toEqual(['Run', 'Canoeing', 'Yoga']);
    expect(chips).not.toContain('Kayaking');
  });

  it('keeps a badged sport apart from its plain twin', () => {
    expect(entrySportChips(['Ride', 'GravelRide', 'VirtualRide'], 'Ride').slice(0, 3)).toEqual([
      'Ride',
      'GravelRide',
      'VirtualRide',
    ]);
  });

  it('takes the place of a recent twin and keeps the row full', () => {
    const chips = entrySportChips(['Run', 'Pilates'], 'Yoga');
    expect(chips.slice(0, 2)).toEqual(['Run', 'Yoga']);
    expect(chips).not.toContain('Pilates');
    expect(chips).toHaveLength(4);
  });
});
