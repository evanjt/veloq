/**
 * Scenario: the exercises compare page draws one chart whose figure the athlete switches between
 * the one-rep estimate, the best set and the session volume, with the choice in the address.
 *
 * Expected behaviour: the metric round-trips through the address, the default stays out of it and
 * an unknown value falls back to the one-rep estimate; a session with no weight is a gap in the
 * volume line, never a zero.
 */

import {
  compareMetricValue,
  readCompareMetric,
  writeCompareMetric,
  type HistorySession,
} from '../../../web/connect/exerciseCompare';

const session = (over: Partial<HistorySession> = {}): HistorySession => ({
  activityId: 'a1',
  activityName: 'Session',
  date: 100,
  bestSet: { weight: 60, repetitions: 5 },
  estimatedOneRepMax: 70,
  volume: 900,
  ...over,
});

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
    expect(compareMetricValue(session(), 'oneRepMax')).toBe(70);
    expect(compareMetricValue(session(), 'bestSet')).toBe(60);
    expect(compareMetricValue(session(), 'volume')).toBe(900);
  });

  it('leaves a session with no weight out of the volume line rather than drawing it at zero', () => {
    expect(compareMetricValue(session({ volume: 0 }), 'volume')).toBeNull();
  });
});
