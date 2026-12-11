import { intervalLine, selectionPoints } from '@/features/activity/lib/selectionPoints';

const track = Array.from({ length: 10 }, (_, i) => ({ latitude: -33 - i / 100, longitude: 151 }));
const portions = [
  { id: 'harbour', activityPortion: track.slice(2, 5) },
  { id: 'harbour', activityPortion: track.slice(7, 9) },
  { id: 'ridge', activityPortion: track.slice(0, 2) },
];

describe('selectionPoints', () => {
  it('takes every crossing of the selected section', () => {
    const points = selectionPoints({ kind: 'section', id: 'harbour' }, track, portions);
    expect(points).toEqual([...track.slice(2, 5), ...track.slice(7, 9)]);
  });

  it('takes an interval range, ends included, clamped to the track', () => {
    const range = { start: 3, end: 5 };
    expect(selectionPoints({ kind: 'interval', id: '1', range }, track, [])).toEqual(
      track.slice(3, 6)
    );
    const past = { start: 8, end: 99 };
    expect(selectionPoints({ kind: 'interval', id: '2', range: past }, track, [])).toEqual(
      track.slice(8)
    );
  });

  vaultIt('is empty for no selection, an unknown section or a range off the track', () => {
    expect(selectionPoints(null, track, portions)).toEqual([]);
    expect(selectionPoints({ kind: 'section', id: 'gone' }, track, portions)).toEqual([]);
    const off = { start: 20, end: 30 };
    expect(selectionPoints({ kind: 'interval', id: '3', range: off }, track, [])).toEqual([]);
  });

  it('takes the whole track for a route', () => {
    expect(selectionPoints({ kind: 'route', id: 'g_a' }, track, [])).toEqual(track);
  });
});

describe('intervalLine', () => {
  it('draws only intervals with at least two points', () => {
    const one = { kind: 'interval', id: '1', range: { start: 4, end: 4 } } as const;
    expect(intervalLine(one, track)).toBeNull();
    const two = { kind: 'interval', id: '2', range: { start: 4, end: 6 } } as const;
    expect(intervalLine(two, track)).toEqual(track.slice(4, 7));
    expect(intervalLine({ kind: 'section', id: 'x' }, track)).toBeNull();
  });
});
