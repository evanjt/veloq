/**
 * Scenario: the compare view is read from the address and written back.
 *
 * Expected behaviour: a named axis, tab, curve and set of streams read back as that view; a
 * missing or unknown value falls back to distance, the series tab, power and every stream; the
 * defaults are left out of the address and what is written reads back as the same view.
 */

import { compareViewQuery, readCompareView, type CompareView } from '../../../web/connect/compare';

describe('the compare view in the address', () => {
  it('reads a named axis, tab, curve and streams', () => {
    expect(readCompareView('time', 'heartrate,altitude', 'curves', 'hr')).toEqual({
      axis: 'time',
      series: ['heartrate', 'altitude'],
      tab: 'curves',
      curve: 'hr',
    });
  });

  vaultIt('falls back when a value is missing or unknown', () => {
    expect(readCompareView('hours', 'bogus', 'maps', 'speed')).toEqual({
      axis: 'distance',
      series: ['velocity', 'heartrate', 'watts', 'cadence', 'altitude'],
      tab: 'series',
      curve: 'power',
    });
  });

  vaultIt('reads back what was written, and writes the defaults as nothing', () => {
    const views: CompareView[] = [
      { axis: 'time', series: ['altitude'], tab: 'series', curve: 'power' },
      { axis: 'distance', series: ['heartrate', 'watts'], tab: 'curves', curve: 'pace' },
    ];
    for (const view of views) {
      const query = compareViewQuery(view);
      expect(readCompareView(query.axis, query.series, query.tab, query.curve)).toEqual(view);
    }
    expect(compareViewQuery(readCompareView(null, null))).toEqual({
      axis: null,
      series: null,
      tab: null,
      curve: null,
    });
  });
});
