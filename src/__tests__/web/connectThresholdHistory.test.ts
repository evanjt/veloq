/**
 * Scenario: the thresholds timeline draws one sport's eFTP line from the phone's
 * threshold history, and the phone's eFTP is a cycling figure only.
 *
 * Expected behaviour: the eFTP points and the eFTP change marks are the cycling
 * figure for Ride and nothing for any other sport, so a running or swimming chip
 * never draws watts; a history with no eFTP gives no points for Ride either.
 */

import {
  eftpMarks,
  eftpPoints,
  type ThresholdHistory,
} from '../../../web/connect/thresholdHistory';

const HISTORY = {
  sports: [
    { sport: 'Ride', lanes: [] },
    { sport: 'Run', lanes: [] },
    { sport: 'Swim', lanes: [] },
  ],
  eftp: {
    history: [
      { value: 250, date: 1_767_225_600, activityId: null },
      { value: 252, date: 1_767_312_000, activityId: null },
    ],
    historyDays: ['2026-01-01', '2026-01-02'],
    changes: [
      {
        activityId: 'e-1',
        date: 1_767_312_000,
        eftp: 252,
        delta: 2,
        activityName: 'e-1',
      },
    ],
    coverage: 'loaded',
  },
  thresholdPaces: [],
  activityCoverage: 'loaded',
  completeFrom: undefined,
} as unknown as ThresholdHistory;

const EMPTY_EFTP = {
  sports: [],
  eftp: { history: [], historyDays: [], changes: [], coverage: 'empty' },
  thresholdPaces: [],
  activityCoverage: 'empty',
  completeFrom: undefined,
} as unknown as ThresholdHistory;

describe('eftpPoints', () => {
  it('draws the cycling eFTP points as milliseconds and watts for Ride', () => {
    expect(eftpPoints(HISTORY, 'Ride')).toEqual([
      [1_767_225_600_000, 250],
      [1_767_312_000_000, 252],
    ]);
  });

  it('draws no eFTP points for Run, which has no eFTP', () => {
    expect(eftpPoints(HISTORY, 'Run')).toEqual([]);
  });

  it('draws no eFTP points for Swim, which has no eFTP', () => {
    expect(eftpPoints(HISTORY, 'Swim')).toEqual([]);
  });

  it('draws nothing for Ride when the phone holds no eFTP history', () => {
    expect(eftpPoints(EMPTY_EFTP, 'Ride')).toEqual([]);
  });

  it('draws nothing when there is no history yet', () => {
    expect(eftpPoints(undefined, 'Ride')).toEqual([]);
  });
});

describe('eftpMarks', () => {
  it('marks the cycling eFTP changes for Ride', () => {
    expect(eftpMarks(HISTORY, 'Ride')).toEqual([[1_767_312_000_000, 252]]);
  });

  it('marks nothing for Run or Swim', () => {
    expect(eftpMarks(HISTORY, 'Run')).toEqual([]);
    expect(eftpMarks(HISTORY, 'Swim')).toEqual([]);
  });
});
