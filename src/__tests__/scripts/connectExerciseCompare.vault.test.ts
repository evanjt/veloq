/**
 * Scenario: two to four strength exercises are chosen in the exercises table to compare side by side.
 *
 * Expected behaviour: the address names the kind and the category ids and caps at four; the sessions
 * of every exercise are listed together newest first with the exercise named on each row; each
 * exercise's series is laid on one shared set of dates, with a gap where it has no session.
 */

import {
  MAX_EXERCISES,
  exerciseCompareHref,
  exerciseSeries,
  interleaveSessions,
  readExerciseIds,
  type ExerciseHistory,
  type HistorySession,
} from '../../../web/connect/exerciseCompare';

const session = (over: Partial<HistorySession> & { date: number }): HistorySession => ({
  activityId: `act-${over.date}`,
  activityName: `Session ${over.date}`,
  bestSet: { weightKg: 100, repetitions: 5 },
  estimatedOneRepMaxKg: 116,
  ...over,
});

const squat: ExerciseHistory = {
  id: '3',
  name: 'Squat',
  sessions: [
    session({ date: 200, activityId: 'a2', estimatedOneRepMaxKg: 120 }),
    session({ date: 100, activityId: 'a1', estimatedOneRepMaxKg: 110 }),
  ],
};

const bench: ExerciseHistory = {
  id: '7',
  name: 'Bench',
  sessions: [session({ date: 150, activityId: 'b1', estimatedOneRepMaxKg: 90 })],
};

describe('address', () => {
  it('names the kind and the ids, and offers nothing below two', () => {
    expect(exerciseCompareHref(['3', '7'])).toBe('#/compare?kind=exercises&ids=3,7');
    expect(exerciseCompareHref(['3'])).toBeNull();
  });
  it('keeps at most four', () => {
    expect(MAX_EXERCISES).toBe(4);
    expect(exerciseCompareHref(['1', '2', '3', '4', '5'])).toBe(
      '#/compare?kind=exercises&ids=1,2,3,4'
    );
  });
  it('reads category ids, dropping anything that is not one and repeats of the same category', () => {
    expect(readExerciseIds('3,7,3,x,65536,9,10,11')).toEqual(['3', '7', '9', '10']);
    expect(readExerciseIds('01,1,2')).toEqual(['1', '2']);
    expect(readExerciseIds(null)).toEqual([]);
  });
});

describe('interleaveSessions', () => {
  it('lists every exercise session newest first, each row naming its exercise', () => {
    const rows = interleaveSessions([squat, bench]);
    expect(rows.map((row) => [row.activityId, row.exerciseId, row.exerciseName])).toEqual([
      ['a2', '3', 'Squat'],
      ['b1', '7', 'Bench'],
      ['a1', '3', 'Squat'],
    ]);
  });
  it('keeps the order the exercises were chosen in when two sessions share a date', () => {
    const tied: ExerciseHistory = {
      id: '9',
      name: 'Row',
      sessions: [session({ date: 150, activityId: 'r1' })],
    };
    const rows = interleaveSessions([bench, tied]);
    expect(rows.map((row) => row.activityId)).toEqual(['b1', 'r1']);
  });
});

describe('exerciseSeries', () => {
  it('lays each exercise on one set of dates, oldest first, with a gap where it has no session', () => {
    const series = exerciseSeries([squat, bench], (s) => s.estimatedOneRepMaxKg);
    expect(series.dates).toEqual([100, 150, 200]);
    expect(series.series.map((line) => [line.id, line.values])).toEqual([
      ['3', [110, null, 120]],
      ['7', [null, 90, null]],
    ]);
  });
  it('leaves a gap for a session with no estimate, not a zero', () => {
    const unknown: ExerciseHistory = {
      id: '3',
      name: 'Squat',
      sessions: [session({ date: 100, estimatedOneRepMaxKg: null })],
    };
    const series = exerciseSeries([unknown], (s) => s.estimatedOneRepMaxKg);
    expect(series.series[0]?.values).toEqual([null]);
  });
  it('has no dates and no values when no exercise has a session', () => {
    const empty: ExerciseHistory = { id: '3', name: 'Squat', sessions: [] };
    const series = exerciseSeries([empty], (s) => s.bestSet.weightKg);
    expect(series.dates).toEqual([]);
    expect(series.series[0]?.values).toEqual([]);
  });
});
