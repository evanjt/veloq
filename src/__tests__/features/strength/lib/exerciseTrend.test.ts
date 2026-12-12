/**
 * Scenario: the estimated one-rep max trend on an exercise's history placed
 * each session by its index, so two sessions a day apart and two six weeks
 * apart drew the same step.
 *
 * Expected behaviour: each session is placed on its date, so the gap between
 * two sessions takes the width it lasted.
 */

import { seriesChartModel } from '@/shared/charts/seriesChart';
import {
  exerciseTrendSamples,
  oneRepMaxChangeNote,
  recordCells,
  sessionRowTitle,
} from '@/features/strength/lib/exerciseTrend';
import { formatEpochDayUtc } from '@/shared/format/format';
import type { FfiExerciseDetailData, FfiExerciseRecords } from 'veloqrs';

type Session = FfiExerciseDetailData['sessions'][number];

const DAY = 86_400;
const START = Date.UTC(2026, 2, 2) / 1000;

function session(id: string, day: number, estimate: number | undefined): Session {
  return {
    activityId: id,
    activityName: `Workout ${id}`,
    date: START + day * DAY,
    bestSet: { reps: 5, weightKg: 80 },
    estimatedOneRepMaxKg: estimate,
  } as unknown as Session;
}

const positions = (sessions: Session[]) => {
  const model = seriesChartModel(exerciseTrendSamples(sessions), { formatDate: String });
  if (!model) throw new Error('no trend');
  const [left, right] = model.xDomain;
  return model.data.map((d) => (d.x - left) / (right - left));
};

describe('exerciseTrendSamples', () => {
  it('places sessions on days 0, 1 and 30 in proportion to the days between them', () => {
    const [first, second, third] = positions([
      session('a', 0, 90),
      session('b', 1, 92),
      session('c', 30, 95),
    ]);

    expect((second - first) / (third - first)).toBeCloseTo(1 / 30, 5);
  });

  it('carries each estimate and its date', () => {
    const samples = exerciseTrendSamples([session('a', 0, 90), session('b', 7, 92.5)]);

    expect(samples).toEqual([
      { value: 90, date: START },
      { value: 92.5, date: START + 7 * DAY },
    ]);
  });

  it('leaves out a session with no estimate rather than drawing it at zero', () => {
    const samples = exerciseTrendSamples([
      session('a', 0, 90),
      session('b', 3, undefined),
      session('c', 9, 94),
    ]);

    expect(samples.map((s) => s.value)).toEqual([90, 94]);
  });

  it('gives no trend for fewer than two estimates', () => {
    const samples = exerciseTrendSamples([session('a', 0, 90), session('b', 3, undefined)]);

    expect(seriesChartModel(samples, { formatDate: String })).toBeNull();
    expect(exerciseTrendSamples([])).toEqual([]);
  });
});

vaultDescribe('oneRepMaxChangeNote', () => {
  it("signs a gain in the athlete's weight unit and names the day it is measured from", () => {
    expect(oneRepMaxChangeNote({ sinceDate: START, changeKg: 3.6 }, true)).toEqual({
      change: '+3.6 kg',
      since: formatEpochDayUtc(START),
    });
  });

  it('leaves the minus sign on a loss', () => {
    expect(oneRepMaxChangeNote({ sinceDate: START, changeKg: -2.5 }, true).change).toBe('-2.5 kg');
  });

  it('converts the change to pounds for an imperial athlete', () => {
    expect(oneRepMaxChangeNote({ sinceDate: START, changeKg: 3.6 }, false).change).toBe('+7.9 lbs');
  });
});

const SET_DAY = {
  activityId: 'a',
  activityName: 'Push session',
  date: START,
  bestSet: { reps: 5, weightKg: 80 },
  estimatedOneRepMaxKg: 90,
};

function records(oneRepMaxKg: number): FfiExerciseRecords {
  return {
    bestSet: SET_DAY as unknown as FfiExerciseRecords['bestSet'],
    oneRepMax: { activityId: 'a', date: START + 2 * DAY, value: oneRepMaxKg },
    bestVolume: { activityId: 'b', date: START + DAY, value: 1200 },
  } as FfiExerciseRecords;
}

vaultDescribe('recordCells', () => {
  it('leaves the one-rep max cell out when the record is the newest estimate', () => {
    const keys = recordCells(records(78.8), 78.8).map((cell) => cell.key);

    expect(keys).toEqual(['best-set', 'best-volume']);
  });

  it('keeps the one-rep max cell when the record is above the newest estimate', () => {
    const cell = recordCells(records(81.0), 78.8).find((c) => c.key === 'one-rep-max');

    expect(cell).toEqual({ key: 'one-rep-max', date: START + 2 * DAY });
  });

  it('keeps the one-rep max cell when there is no estimate to compare with', () => {
    const keys = recordCells(records(78.8), undefined).map((cell) => cell.key);

    expect(keys).toEqual(['best-set', 'one-rep-max', 'best-volume']);
  });

  it('gives the best set and best volume cells whatever the one-rep max holds', () => {
    const cells = recordCells(records(78.8), 78.8);

    expect(cells).toEqual([
      { key: 'best-set', date: START },
      { key: 'best-volume', date: START + DAY },
    ]);
  });

  it('gives no cells when the engine found no records', () => {
    expect(recordCells({}, 78.8)).toEqual([]);
    expect(recordCells(undefined, 78.8)).toEqual([]);
  });
});

vaultDescribe('sessionRowTitle', () => {
  function rows(names: string[]) {
    return names.map((name, i) => ({ ...session(`s${i}`, i, 90), activityName: name }) as Session);
  }

  it('names the session on the first row and on each change of name, and only the date otherwise', () => {
    const sessions = rows(['Push', 'Push', 'Pull', 'Pull', 'Push']);
    const titles = sessions.map((row, i) =>
      sessionRowTitle(row, i > 0 ? sessions[i - 1] : undefined)
    );

    expect(titles).toEqual([
      `${formatEpochDayUtc(START)} · Push`,
      formatEpochDayUtc(START + DAY),
      `${formatEpochDayUtc(START + 2 * DAY)} · Pull`,
      formatEpochDayUtc(START + 3 * DAY),
      `${formatEpochDayUtc(START + 4 * DAY)} · Push`,
    ]);
  });

  it('names the session when it has no row above it', () => {
    const [only] = rows(['Legs']);

    expect(sessionRowTitle(only!, undefined)).toBe(`${formatEpochDayUtc(START)} · Legs`);
  });
});
