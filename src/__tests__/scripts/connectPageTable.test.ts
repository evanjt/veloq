/**
 * Scenario: the feed is a sortable table whose filters, sort and selection
 * live in the hash query and whose rows are stepped with the keyboard.
 *
 * Expected behaviour: a sort keeps rows with no value last in either
 * direction; the hash query round-trips range, sport, sort, filter text and selection;
 * a range preset names the same days the phone's does; the arrow keys move the
 * selection within the loaded rows and stop at the ends.
 */

import { boundsOf, preset } from '../../../web/connect/period';
import {
  COLUMNS,
  columnsForWidth,
  feedQuery,
  readFeedQuery,
  selectionAfter,
  nextFeedSort,
  FEED_SORTABLE,
} from '../../../web/connect/table';
import { parse, write } from '../../../web/connect/router';
import { atUtcOffset } from '../__shared__/fixedOffsetDate';

describe('nextFeedSort', () => {
  it('opens a measure largest first, then reverses it', () => {
    const first = nextFeedSort(null, 'distance');
    expect(first).toEqual({ column: 'distance', dir: 'desc' });
    expect(nextFeedSort(first, 'distance')).toEqual({ column: 'distance', dir: 'asc' });
  });

  it('opens a name first A to Z', () => {
    expect(nextFeedSort(null, 'name')).toEqual({ column: 'name', dir: 'asc' });
  });

  it('treats no sort as newest first, so the first click on date goes oldest first', () => {
    expect(nextFeedSort(null, 'date')).toEqual({ column: 'date', dir: 'asc' });
    expect(nextFeedSort({ column: 'date', dir: 'asc' }, 'date')).toBeNull();
  });

  it('leaves out the columns the engine cannot order by', () => {
    expect(FEED_SORTABLE).not.toContain('sport');
    expect(FEED_SORTABLE).not.toContain('hr');
    expect(FEED_SORTABLE).not.toContain('power');
  });
});

describe('the feed columns', () => {
  vaultIt('has every column the table shows', () => {
    expect(COLUMNS.map((c) => c.key)).toEqual([
      'date',
      'name',
      'sport',
      'distance',
      'time',
      'climb',
      'load',
      'hr',
      'power',
    ]);
  });
});

const empty = {
  range: null,
  families: [],
  sort: null,
  id: null,
  ids: [],
  search: '',
  minDistance: null,
  maxDistance: null,
  minMovingTime: null,
  maxMovingTime: null,
};

describe('the hash query', () => {
  vaultIt('round-trips range, sport, sort and selection', () => {
    const state = {
      range: { kind: 'preset', id: 'thisYear' } as const,
      families: ['ride' as const, 'run' as const],
      sort: { column: 'load' as const, dir: 'desc' as const },
      id: 'i 42',
      ids: [] as string[],
      search: 'hill & climb',
      minDistance: 5000,
      maxDistance: 42195.5,
      minMovingTime: 1800,
      maxMovingTime: 7200,
    };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(state) });
    expect(readFeedQuery(parse(hash))).toEqual(state);
  });

  vaultIt('reads an empty query as no range, no sport, no sort and nothing selected', () => {
    expect(readFeedQuery(parse('#/activities'))).toEqual({
      range: null,
      families: [],
      sort: null,
      id: null,
      ids: [],
      search: '',
      minDistance: null,
      maxDistance: null,
      minMovingTime: null,
      maxMovingTime: null,
    });
  });

  vaultIt('ignores a range, a sport or a sort it does not know', () => {
    const got = readFeedQuery(parse('#/activities?range=never&sport=ride,quad&sort=nope:asc'));
    expect(got).toEqual({
      range: null,
      families: ['ride'],
      sort: null,
      id: null,
      ids: [],
      search: '',
      minDistance: null,
      maxDistance: null,
      minMovingTime: null,
      maxMovingTime: null,
    });
    expect(readFeedQuery(parse('#/activities?sort=name:sideways')).sort).toBeNull();
  });

  vaultIt('ignores a bound that is not a positive number', () => {
    const got = readFeedQuery(
      parse('#/activities?minDistance=abc&maxDistance=-5&minMovingTime=0&maxMovingTime=')
    );
    expect(got.minDistance).toBeNull();
    expect(got.maxDistance).toBeNull();
    expect(got.minMovingTime).toBeNull();
    expect(got.maxMovingTime).toBeNull();
  });

  vaultIt('writes only the bounds that are set', () => {
    expect(feedQuery({ ...empty, minDistance: 1000, maxMovingTime: 60 })).toEqual([
      ['minDistance', '1000'],
      ['maxMovingTime', '60'],
    ]);
  });

  vaultIt('writes nothing for the defaults', () => {
    expect(feedQuery({ ...empty, search: '' })).toEqual([]);
    expect(feedQuery({ ...empty, search: '  ' })).toEqual([]);
  });
});

describe('boundsOf', () => {
  const today = new Date(2026, 10, 12, 15, 30);
  const secs = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
    Date.UTC(y, m, d, h, min, s) / 1000;

  it('reaches back 90 days including today, to the end of today', () => {
    expect(boundsOf(preset('last90Days'), today)).toEqual({
      oldestTs: secs(2026, 10, 12 - 89),
      newestTs: secs(2026, 10, 12, 23, 59, 59),
    });
  });

  it('names this year from 1 January and last year as the whole of it', () => {
    expect(boundsOf(preset('thisYear'), today)).toEqual({
      oldestTs: secs(2026, 0, 1),
      newestTs: secs(2026, 10, 12, 23, 59, 59),
    });
    expect(boundsOf(preset('lastYear'), today)).toEqual({
      oldestTs: secs(2025, 0, 1),
      newestTs: secs(2025, 11, 31, 23, 59, 59),
    });
  });

  vaultIt('is unbounded with no preset', () => {
    expect(boundsOf(null, today)).toEqual({ oldestTs: null, newestTs: null });
  });
});

describe('selectionAfter', () => {
  const ids = ['a', 'b', 'c'];

  vaultIt('steps down and up within the rows', () => {
    expect(selectionAfter(ids, 'a', 'next')).toBe('b');
    expect(selectionAfter(ids, 'c', 'previous')).toBe('b');
  });

  vaultIt('stops at the ends', () => {
    expect(selectionAfter(ids, 'c', 'next')).toBe('c');
    expect(selectionAfter(ids, 'a', 'previous')).toBe('a');
  });

  vaultIt('starts at the first row when nothing, or a row no longer loaded, is selected', () => {
    expect(selectionAfter(ids, null, 'next')).toBe('a');
    expect(selectionAfter(ids, 'gone', 'previous')).toBe('a');
  });

  vaultIt('selects nothing in an empty list', () => {
    expect(selectionAfter([], null, 'next')).toBeNull();
  });
});

describe('columnsForWidth', () => {
  it('shows six columns on a narrow window, adds climb from 1280 and every column from 1600', () => {
    expect(columnsForWidth(1024)).toEqual(['date', 'name', 'sport', 'distance', 'time', 'load']);
    expect(columnsForWidth(1280)).toEqual([
      'date',
      'name',
      'sport',
      'distance',
      'time',
      'climb',
      'load',
    ]);
    expect(columnsForWidth(1599)).toHaveLength(7);
    expect(columnsForWidth(1600)).toEqual(COLUMNS.map((c) => c.key));
    expect(columnsForWidth(2560)).toEqual(COLUMNS.map((c) => c.key));
  });
});

describe('columnsForWidth at another root size', () => {
  it('measures the window in rem, so a larger text size shows fewer columns', () => {
    expect(columnsForWidth(1600, 20)).toHaveLength(7);
    expect(columnsForWidth(1600, 20)).toEqual(columnsForWidth(1280, 16));
    expect(columnsForWidth(1599, 20)).toEqual([
      'date',
      'name',
      'sport',
      'distance',
      'time',
      'load',
    ]);
    expect(columnsForWidth(1999, 20)).toHaveLength(7);
    expect(columnsForWidth(2000, 20)).toEqual(COLUMNS.map((c) => c.key));
    expect(columnsForWidth(1600, 12)).toEqual(COLUMNS.map((c) => c.key));
  });
});

describe('boundsOf off the UTC clock', () => {
  const utc = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
    Date.UTC(y, m, d, h, min, s) / 1000;

  it.each([10, -5])(
    'names whole calendar days in the engine date space at UTC%+d',
    (offsetHours) => {
      const bounds = atUtcOffset(offsetHours, () => {
        const today = new Date(2026, 10, 12, 21, 30);
        return {
          last90Days: boundsOf(preset('last90Days'), today),
          thisYear: boundsOf(preset('thisYear'), today),
          lastYear: boundsOf(preset('lastYear'), today),
        };
      });
      expect(bounds.last90Days).toEqual({
        oldestTs: utc(2026, 10, 12 - 89),
        newestTs: utc(2026, 10, 12, 23, 59, 59),
      });
      expect(bounds.thisYear).toEqual({
        oldestTs: utc(2026, 0, 1),
        newestTs: utc(2026, 10, 12, 23, 59, 59),
      });
      expect(bounds.lastYear).toEqual({
        oldestTs: utc(2025, 0, 1),
        newestTs: utc(2025, 11, 31, 23, 59, 59),
      });
    }
  );
});
