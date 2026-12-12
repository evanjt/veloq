import {
  exerciseChartSeries,
  exerciseRecordMarks,
  sessionSets,
  type ExerciseSession,
} from '../../../web/connect/exerciseView';
import { expansionKey } from '../../../web/connect/ui/tableModel';
import {
  readCompareMetric,
  writeCompareMetric,
  COMPARE_METRICS,
  compareMetricValue,
  type HistorySession,
} from '../../../web/connect/exerciseCompare';

const session = (over: Partial<ExerciseSession> = {}): ExerciseSession => ({
  activityId: 'a1',
  activityName: 'Session',
  date: 100,
  bestSet: { weight: 60, repetitions: 5 },
  estimatedOneRepMax: 70,
  volume: 900,
  setCount: 3,
  sets: [],
  setBestSetRecord: false,
  setOneRepRecord: false,
  setVolumeRecord: false,
  ...over,
});

const sessionConnectExerciseCompareMetric = (
  over: Partial<HistorySession> = {}
): HistorySession => ({
  activityId: 'a1',
  activityName: 'Session',
  date: 100,
  bestSet: { weight: 60, repetitions: 5 },
  estimatedOneRepMax: 70,
  volume: 900,
  ...over,
});

describe('connectExercise', () => {
  /**
   * Scenario: the exercise page draws one chart of the sessions with a switch between the one-rep
   * estimate, the best set and the session volume, marks the sessions the engine flags as records,
   * and lets a table row open onto its sets.
   *
   * Expected behaviour: the metric round-trips through the address and an unknown one falls back to
   * the one-rep estimate; a session with no weight is absent from the volume series, not drawn at
   * zero; the marks are the flagged sessions of the chosen metric only; an expanded row lists the
   * read's sets in order; Right opens a row and Left closes it.
   */

  describe('the exercise chart metric', () => {
    it('round-trips each metric through the address and falls back to the one-rep estimate', () => {
      for (const metric of COMPARE_METRICS) {
        expect(readCompareMetric(writeCompareMetric(metric))).toBe(metric);
      }
      expect(readCompareMetric('tonnage')).toBe('oneRepMax');
      expect(readCompareMetric(null)).toBe('oneRepMax');
    });

    it('leaves a session with no weight out of the volume series, oldest first', () => {
      const newest = session({ activityId: 'c', date: 300, volume: 0 });
      const middle = session({ activityId: 'b', date: 200, volume: 500 });
      const oldest = session({ activityId: 'a', date: 100, volume: 400 });
      const series = exerciseChartSeries([newest, middle, oldest], 'volume');
      expect(series.dates).toEqual([100, 200]);
      expect(series.values).toEqual([400, 500]);
    });
  });

  describe('the record marks', () => {
    const sessions = [
      session({ activityId: 'c', date: 300, setOneRepRecord: true, estimatedOneRepMax: 80 }),
      session({ activityId: 'b', date: 200, setVolumeRecord: true, volume: 1200 }),
      session({ activityId: 'a', date: 100, setOneRepRecord: true, estimatedOneRepMax: 70 }),
    ];

    it('marks the sessions flagged for the chosen metric, at that metric value', () => {
      expect(exerciseRecordMarks(sessions, 'oneRepMax')).toEqual([
        [100_000, 70],
        [300_000, 80],
      ]);
      expect(exerciseRecordMarks(sessions, 'volume')).toEqual([[200_000, 1200]]);
      expect(exerciseRecordMarks(sessions, 'bestSet')).toEqual([]);
    });

    it('does not mark a flagged session that has no figure for the metric', () => {
      const flagged = [session({ setOneRepRecord: true, estimatedOneRepMax: null })];
      expect(exerciseRecordMarks(flagged, 'oneRepMax')).toEqual([]);
    });
  });

  describe('an expanded row', () => {
    it('lists the read sets in set order', () => {
      const set = (setOrder: number, weight: number) => ({
        setOrder,
        repetitions: 5,
        weight,
        durationSecs: null,
        estimatedOneRepMax: null,
      });
      const rows = sessionSets(session({ sets: [set(2, 62.5), set(0, 60), set(1, 60)] }));
      expect(rows.map((row) => row.setOrder)).toEqual([0, 1, 2]);
      expect(rows.map((row) => row.weight)).toEqual([60, 60, 62.5]);
    });

    it('is empty for a session with no sets', () => {
      expect(sessionSets(session())).toEqual([]);
    });

    it('opens on Right and closes on Left, and ignores a key that is already satisfied', () => {
      expect(expansionKey('ArrowRight', false)).toBe(true);
      expect(expansionKey('ArrowLeft', true)).toBe(false);
      expect(expansionKey('ArrowRight', true)).toBeNull();
      expect(expansionKey('ArrowLeft', false)).toBeNull();
      expect(expansionKey('Enter', false)).toBeNull();
    });
  });
});

/**
 * Scenario: the exercises compare page draws one chart whose figure the athlete switches between
 * the one-rep estimate, the best set and the session volume, with the choice in the address.
 *
 * Expected behaviour: the metric round-trips through the address, the default stays out of it and
 * an unknown value falls back to the one-rep estimate; a session with no weight is a gap in the
 * volume line, never a zero.
 */

describe('the compare chart metric', () => {
  it('round-trips each metric through the address, the default as no value', () => {
    for (const metric of ['oneRepMax', 'bestSet', 'volume'] as const) {
      expect(readCompareMetric(writeCompareMetric(metric))).toBe(metric);
    }
    expect(writeCompareMetric('oneRepMax')).toBeNull();
  });

  it('falls back to the one-rep estimate for no value or an unknown one', () => {
    expect(readCompareMetric(null)).toBe('oneRepMax');
    expect(readCompareMetric('tonnage')).toBe('oneRepMax');
  });

  it('reads each metric off a session', () => {
    expect(compareMetricValue(sessionConnectExerciseCompareMetric(), 'oneRepMax')).toBe(70);
    expect(compareMetricValue(sessionConnectExerciseCompareMetric(), 'bestSet')).toBe(60);
    expect(compareMetricValue(sessionConnectExerciseCompareMetric(), 'volume')).toBe(900);
  });

  it('leaves a session with no weight out of the volume line rather than drawing it at zero', () => {
    expect(
      compareMetricValue(sessionConnectExerciseCompareMetric({ volume: 0 }), 'volume')
    ).toBeNull();
  });
});
