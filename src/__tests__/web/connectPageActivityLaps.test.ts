/**
 * Scenario: laps of an activity are chosen in its table and the page asks for
 * the figures of the part they cover.
 *
 * Expected behaviour: laps that run on from one another are one range from the
 * first sample of the first to the last sample of the last; laps with one left
 * out between them give no combined range; the chosen laps, the range and the
 * order are kept in the address and read back from it.
 */

import {
  lapSpans,
  lapsRange,
  readLaps,
  readRange,
  writeSelection,
} from '../../../web/connect/lapSelection';
import type { Route } from '../../../web/connect/router';

const PORTIONS = [
  { from: 0, to: 49 },
  { from: 50, to: 120 },
  { from: 121, to: 200 },
  { from: 201, to: 300 },
  undefined,
];
const route: Route = { screen: 'activity', id: 'ride-3', query: [] };

describe('the range laps stand for', () => {
  it('is the lap itself for one lap', () => {
    expect(lapsRange(PORTIONS, ['1'])).toEqual({ from: 50, to: 120 });
  });

  it('runs from the first sample of lap two to the last of lap four, whatever order they were chosen in', () => {
    expect(lapsRange(PORTIONS, ['1', '2', '3'])).toEqual({ from: 50, to: 300 });
    expect(lapsRange(PORTIONS, ['3', '1', '2'])).toEqual({ from: 50, to: 300 });
  });
});

describe('the spans laps stand for', () => {
  it('gives laps one and three two spans, with no combined one', () => {
    expect(lapSpans(PORTIONS, ['0', '2'])).toEqual([
      { from: 0, to: 49 },
      { from: 121, to: 200 },
    ]);
  });

  it('joins laps that run on from one another, whatever order they were chosen in', () => {
    expect(lapSpans(PORTIONS, ['3', '1', '2'])).toEqual([{ from: 50, to: 300 }]);
    expect(lapSpans(PORTIONS, ['0', '1', '3'])).toEqual([
      { from: 0, to: 120 },
      { from: 201, to: 300 },
    ]);
  });
});

describe('the selection in the address', () => {
  it('is read back as it was written', () => {
    const written = writeSelection(route, { laps: ['1', '2', '3'], range: { from: 50, to: 300 } });
    expect(readLaps(written)).toEqual(['1', '2', '3']);
    expect(readRange(written)).toEqual({ from: 50, to: 300 });
  });
});
