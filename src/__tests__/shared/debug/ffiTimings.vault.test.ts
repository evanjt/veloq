/**
 * Scenario: a debug panel summarises the FFI calls one screen made, by call name, and flags any
 * name whose slowest call passed 200 ms.
 * Expected behaviour: calls, total and max are kept per name in first-seen order; a page that
 * made no calls gives an empty summary; a name is flagged once, by its slowest call, and only
 * above 200 ms.
 */

import { ffiTimingWarnings, summariseFfiTimings } from '@/shared/debug/ffiTimings';

describe('summariseFfiTimings', () => {
  it('keeps calls, total and max per name in first-seen order', () => {
    const summary = summariseFfiTimings([
      { name: 'getSections', durationMs: 10 },
      { name: 'getActivity', durationMs: 4 },
      { name: 'getSections', durationMs: 30 },
    ]);

    expect([...summary.keys()]).toEqual(['getSections', 'getActivity']);
    expect(summary.get('getSections')).toEqual({ calls: 2, totalMs: 40, maxMs: 30 });
    expect(summary.get('getActivity')).toEqual({ calls: 1, totalMs: 4, maxMs: 4 });
  });

  it('is empty for a page that made no calls', () => {
    expect(summariseFfiTimings([]).size).toBe(0);
  });
});

describe('ffiTimingWarnings', () => {
  it('flags a name only when its slowest call is above 200 ms', () => {
    const summary = summariseFfiTimings([
      { name: 'getSections', durationMs: 200 },
      { name: 'getActivity', durationMs: 201 },
    ]);

    expect(ffiTimingWarnings(summary)).toEqual([
      { level: 'error', message: 'getActivity: 201ms (max)' },
    ]);
  });

  it('reports a name once, by its slowest call', () => {
    const summary = summariseFfiTimings([
      { name: 'getActivity', durationMs: 250 },
      { name: 'getActivity', durationMs: 240 },
    ]);

    expect(ffiTimingWarnings(summary)).toEqual([
      { level: 'error', message: 'getActivity: 250ms (max)' },
    ]);
  });

  it('is empty when no call was slow, or none was made', () => {
    expect(ffiTimingWarnings(summariseFfiTimings([]))).toEqual([]);
    expect(
      ffiTimingWarnings(summariseFfiTimings([{ name: 'getSections', durationMs: 12 }]))
    ).toEqual([]);
  });
});
