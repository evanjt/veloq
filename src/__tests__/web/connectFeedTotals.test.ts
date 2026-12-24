/**
 * Scenario: the activities table totals the rows the filter matches, or the rows selected.
 *
 * Expected behaviour: a figure is the sum of the rows that carry it, and a figure that only some
 * rows carry says how many of the total did. A figure no row carries is no figure at all. The
 * selection's ask names the ids and ignores the filter, so a changed filter does not re-read it.
 */

import { figureTotal, totalsByColumn } from '../../../web/connect/feedTotals';
import { feedTotalsAsk, type FeedFilter } from '../../../web/connect/feedReads';

const filter: FeedFilter = {
  families: ['ride'],
  needle: 'loop',
  oldestTs: 5,
  newestTs: 9,
  minDistance: 1000,
  maxMovingTime: 3600,
};

describe('a figure of a total', () => {
  it('reads the sum with its mark when only some of the rows carry it', () => {
    expect(figureTotal({ sum: 52_000, rows: 180 }, 212)).toEqual({
      sum: 52_000,
      partial: { carried: 180, of: 212 },
    });
  });

  it('is no figure when no row carries it, rather than a zero', () => {
    expect(figureTotal({ sum: 0, rows: 0 }, 5)).toBeNull();
    expect(figureTotal({ sum: 0, rows: 0 }, 0)).toBeNull();
  });

  it('names the four figures of a total row by their columns', () => {
    const totals = totalsByColumn({
      count: 3,
      distance: { sum: 9000, rows: 3 },
      movingTime: { sum: 4000, rows: 2 },
      elapsedTime: { sum: 4100, rows: 3 },
      climb: { sum: 0, rows: 0 },
      load: { sum: 150, rows: 3 },
      calories: { sum: 900, rows: 3 },
    });
    expect(totals).toEqual({
      distance: { sum: 9000, partial: null },
      time: { sum: 4000, partial: { carried: 2, of: 3 } },
      climb: null,
      load: { sum: 150, partial: null },
    });
  });
});

describe('the feed totals ask', () => {
  it('asks the filter in force when no row is selected', () => {
    expect(feedTotalsAsk(filter, null)).toEqual({
      ids: null,
      needle: 'loop',
      sportFamilies: ['ride'],
      oldestTs: 5,
      newestTs: 9,
      minDistance: 1000,
      maxDistance: null,
      minMovingTime: null,
      maxMovingTime: 3600,
      filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
    });
  });

  it('carries every list of the filter in force when no row is selected', () => {
    const narrowed: FeedFilter = {
      ...filter,
      filters: {
        figures: [{ figure: 'climb', min: 10, max: null }],
        sports: ['Run'],
        devices: ['Garmin'],
        flags: [{ flag: 'indoor', wanted: true }],
        labels: ['Race'],
        importRun: null,
      },
    };
    expect(feedTotalsAsk(narrowed, null).filters).toEqual(narrowed.filters);
  });

  it('carries the label the filter names when no row is selected, the case the foot reads', () => {
    const race: FeedFilter = {
      families: [],
      needle: '',
      filters: {
        figures: [],
        sports: [],
        devices: [],
        flags: [],
        labels: ['Race'],
        importRun: null,
      },
    };
    expect(feedTotalsAsk(race, null).filters.labels).toEqual(['Race']);
  });

  it('names the selected ids and carries no filter, so a changed filter asks the same', () => {
    const selected = feedTotalsAsk(filter, ['a1', 'a2']);
    expect(selected.ids).toEqual(['a1', 'a2']);
    expect(selected).toEqual(feedTotalsAsk({ families: ['run'], needle: 'track' }, ['a1', 'a2']));
    expect(selected.needle).toBe('');
    expect(selected.sportFamilies).toEqual([]);
    expect(selected.oldestTs).toBeNull();
  });
});
