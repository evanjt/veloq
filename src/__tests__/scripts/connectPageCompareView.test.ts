/**
 * Scenario: the compare view's axis and series are read from the address.
 *
 * Expected behaviour: a named axis and series read back as that view; a missing or unknown value
 * falls back to distance and the first series the compared activities hold; writing a view and
 * reading it again gives the same view.
 */

import { compareViewQuery, readCompareView } from '../../../web/connect/compare';

const HELD = ['velocity', 'heartrate', 'altitude'];

describe('the compare view in the address', () => {
  it('reads a named axis and series', () => {
    expect(readCompareView('time', 'heartrate', HELD)).toEqual({
      axis: 'time',
      series: 'heartrate',
    });
  });

  it('falls back to distance and the first held series when a value is missing', () => {
    expect(readCompareView(null, null, HELD)).toEqual({ axis: 'distance', series: 'velocity' });
  });

  it('falls back when a value is unknown or the series is not held', () => {
    expect(readCompareView('hours', 'watts', HELD)).toEqual({
      axis: 'distance',
      series: 'velocity',
    });
  });

  it('has no series when none is held', () => {
    expect(readCompareView('time', 'heartrate', [])).toEqual({ axis: 'time', series: null });
  });

  it('reads back what was written', () => {
    for (const view of [
      { axis: 'time', series: 'altitude' },
      { axis: 'distance', series: 'heartrate' },
    ] as const) {
      const query = compareViewQuery(view);
      expect(readCompareView(query.axis ?? null, query.series ?? null, HELD)).toEqual(view);
    }
  });

  it('leaves the default axis out of the address', () => {
    expect(compareViewQuery({ axis: 'distance', series: null })).toEqual({
      axis: null,
      series: null,
    });
  });
});
