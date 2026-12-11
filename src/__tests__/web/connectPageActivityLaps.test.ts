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
  readLapOrder,
  readLaps,
  readRange,
  writeLapOrder,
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

  vaultIt('is none for laps one and three, which leave lap two out', () => {
    expect(lapsRange(PORTIONS, ['0', '2'])).toBeNull();
  });

  vaultIt('is none for no laps, a lap with no samples and a lap that is not there', () => {
    expect(lapsRange(PORTIONS, [])).toBeNull();
    expect(lapsRange(PORTIONS, ['4'])).toBeNull();
    expect(lapsRange(PORTIONS, ['3', '4'])).toBeNull();
    expect(lapsRange(PORTIONS, ['9'])).toBeNull();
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

  vaultIt(
    'leaves out a lap with no samples and a lap that is not there, and is empty for none',
    () => {
      expect(lapSpans(PORTIONS, ['0', '4', '9'])).toEqual([{ from: 0, to: 49 }]);
      expect(lapSpans(PORTIONS, [])).toEqual([]);
    }
  );
});

describe('the selection in the address', () => {
  it('is read back as it was written', () => {
    const written = writeSelection(route, { laps: ['1', '2', '3'], range: { from: 50, to: 300 } });
    expect(readLaps(written)).toEqual(['1', '2', '3']);
    expect(readRange(written)).toEqual({ from: 50, to: 300 });
  });

  vaultIt('leaves the keys out when nothing is chosen and keeps the rest of the address', () => {
    const held: Route = { ...route, query: [['compare', 'a.b']] };
    const written = writeSelection(held, { laps: [], range: null });
    expect(written.query).toEqual([['compare', 'a.b']]);
    expect(readLaps(written)).toEqual([]);
    expect(readRange(written)).toBeNull();
  });

  vaultIt('ignores a range or laps that are not well formed', () => {
    const odd: Route = {
      ...route,
      query: [
        ['range', '9-2'],
        ['laps', 'x.1..1.-2'],
      ],
    };
    expect(readRange(odd)).toBeNull();
    expect(readLaps(odd)).toEqual(['1']);
  });

  vaultIt('holds the laps order, and none for the order they were ridden', () => {
    expect(readLapOrder(route)).toBeNull();
    const sorted = writeLapOrder(route, { column: 'power', descending: true });
    expect(readLapOrder(sorted)).toEqual({ column: 'power', descending: true });
    expect(readLapOrder(writeLapOrder(sorted, null))).toBeNull();
    expect(readLapOrder({ ...route, query: [['sort-laps', 'nonsense:asc']] })).toBeNull();
  });
});
