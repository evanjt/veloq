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
  defaultHiddenColumns,
  feedQuery,
  feedSortChoice,
  readFeedQuery,
  nextFeedSort,
  FEED_SORTABLE,
} from '../../../web/connect/table';
import { feedPageAsk } from '../../../web/connect/feedReads';
import { parse, write } from '../../../web/connect/router';
import { atUtcOffset } from '../__shared__/fixedOffsetDate';

describe('nextFeedSort', () => {
  it('opens a measure largest first, then reverses it', () => {
    const first = nextFeedSort(null, 'distance');
    expect(first).toEqual({ column: 'distance', dir: 'desc' });
    expect(nextFeedSort(first, 'distance')).toEqual({ column: 'distance', dir: 'asc' });
  });

  vaultIt('opens a name first A to Z', () => {
    expect(nextFeedSort(null, 'name')).toEqual({ column: 'name', dir: 'asc' });
  });

  vaultIt('treats no sort as newest first, so the first click on date goes oldest first', () => {
    expect(nextFeedSort(null, 'date')).toEqual({ column: 'date', dir: 'asc' });
    expect(nextFeedSort({ column: 'date', dir: 'asc' }, 'date')).toBeNull();
  });

  vaultIt('leaves out the columns the engine cannot order by', () => {
    expect(FEED_SORTABLE).not.toContain('sport');
    expect(FEED_SORTABLE).toContain('hr');
    expect(FEED_SORTABLE).toContain('power');
  });
});

describe('the feed columns offered at 1440 pixels', () => {
  it('lists heart rate and power in the chooser, hidden by default', () => {
    const offered = COLUMNS.map((c) => c.key);
    expect(offered).toEqual(expect.arrayContaining(['hr', 'power', 'climb', 'speed', 'feel']));
    const hidden = defaultHiddenColumns(1440);
    expect(hidden).toEqual(expect.arrayContaining(['hr', 'power']));
    expect(hidden).not.toContain('climb');
    expect(columnsForWidth(1440)).toEqual([
      'name',
      'date',
      'sport',
      'distance',
      'time',
      'climb',
      'load',
    ]);
  });

  it('asks the engine to order by every numeric column and by no other the page orders', () => {
    for (const column of COLUMNS.filter((c) => c.numeric)) {
      const choice = feedSortChoice({ column: column.key, dir: 'desc' });
      expect(choice).not.toBeNull();
      const ask = feedPageAsk({ families: [], needle: '' }, 0, choice);
      expect(ask.sort?.key).toEqual(expect.any(String));
    }
    expect(feedSortChoice({ column: 'sport', dir: 'asc' })).toBeNull();
  });
});

describe('the feed columns', () => {
  vaultIt('has every column the table shows', () => {
    expect(COLUMNS.map((c) => c.key)).toEqual([
      'name',
      'date',
      'sport',
      'distance',
      'time',
      'climb',
      'load',
      'hr',
      'power',
      'speed',
      'maxHr',
      'np',
      'intensity',
      'cadence',
      'calories',
      'temperature',
      'elapsed',
      'effort',
      'feel',
      'labels',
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
  columns: null,
  groupBy: null,
  filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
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
      columns: null,
      groupBy: null,
      filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
    };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(state) });
    expect(readFeedQuery(parse(hash))).toEqual(state);
  });

  it('keeps a label filter in the address, with a comma, a space and an ampersand in the names', () => {
    const state = {
      ...empty,
      filters: { ...empty.filters, labels: ['gravel, long', 'night ride', 'a&b'] },
    };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(state) });
    expect(readFeedQuery(parse(hash)).filters.labels).toEqual(state.filters.labels);
  });

  it('keeps the grouping by label in the address, and reads no grouping when it is absent', () => {
    const grouped = { ...empty, groupBy: 'label' as const };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(grouped) });
    expect(readFeedQuery(parse(hash)).groupBy).toBe('label');
    expect(feedQuery(empty).some(([key]) => key === 'group')).toBe(false);
    expect(readFeedQuery(parse('#/activities?group=nonsense')).groupBy).toBeNull();
  });

  it('offers a Labels column that no window width shows by default', () => {
    expect(COLUMNS.map((c) => c.key)).toContain('labels');
    expect(columnsForWidth(4000)).not.toContain('labels');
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
      columns: null,
      groupBy: null,
      filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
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
      columns: null,
      groupBy: null,
      filters: { figures: [], sports: [], devices: [], flags: [], labels: [], importRun: null },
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

describe('the shown columns in the hash query', () => {
  const fallback = columnsForWidth(1440);

  it('round-trips a column order that differs from the default', () => {
    const columns = ['name', 'load', 'date', 'climb'] as const;
    const hash = write({
      screen: 'activities',
      id: null,
      query: feedQuery({ ...empty, columns: [...columns] }),
    });
    expect(readFeedQuery(parse(hash)).columns).toEqual(columns);
  });

  it('writes nothing for the default set, and nothing when none is named', () => {
    expect(feedQuery({ ...empty, columns: fallback }, fallback)).toEqual([]);
    expect(feedQuery(empty, fallback)).toEqual([]);
    expect(readFeedQuery(parse('#/activities')).columns).toBeNull();
  });

  it('drops a column this build does not know and keeps the rest in order', () => {
    expect(readFeedQuery(parse('#/activities?columns=load,nope,date,load')).columns).toEqual([
      'load',
      'date',
    ]);
    expect(readFeedQuery(parse('#/activities?columns=nope')).columns).toBeNull();
  });
});

describe('the filter list in the hash query', () => {
  const state = {
    ...empty,
    filters: {
      figures: [
        { figure: 'load' as const, min: 50, max: null },
        { figure: 'averagePower' as const, min: null, max: 250.5 },
      ],
      sports: ['Ride', 'Trail run, steep'],
      devices: ['Edge 840'],
      flags: [{ flag: 'indoor' as const, wanted: true }],
      labels: [],
      importRun: null,
    },
  };

  it('round-trips a load bound, two exact sports, a device and a flag unchanged', () => {
    const hash = write({ screen: 'activities', id: null, query: feedQuery(state) });
    expect(readFeedQuery(parse(hash))).toEqual(state);
  });

  it('round-trips the import run the list is narrowed to', () => {
    const narrowed = { ...empty, filters: { ...empty.filters, importRun: 7 } };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(narrowed) });
    expect(hash).toBe('#/activities?importRun=7');
    expect(readFeedQuery(parse(hash)).filters.importRun).toBe(7);
    expect(readFeedQuery(parse('#/activities?importRun=nope')).filters.importRun).toBeNull();
  });

  vaultIt('writes no key for the default filter list', () => {
    expect(feedQuery(empty)).toEqual([]);
  });

  it('round-trips a flag asked to be absent', () => {
    const absent = {
      ...empty,
      filters: { ...empty.filters, flags: [{ flag: 'hasPower' as const, wanted: false }] },
    };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(absent) });
    expect(readFeedQuery(parse(hash)).filters.flags).toEqual(absent.filters.flags);
  });

  vaultIt('reads a field the page does not know as no filter', () => {
    const got = readFeedQuery(
      parse('#/activities?figures=bogus:1:2,load:5:&flags=nonsense:1,indoor:2,hasTrack:0')
    );
    expect(got.filters.figures).toEqual([{ figure: 'load', min: 5, max: null }]);
    expect(got.filters.flags).toEqual([{ flag: 'hasTrack', wanted: false }]);
  });

  vaultIt('reads a figure with neither bound as no filter', () => {
    expect(readFeedQuery(parse('#/activities?figures=load::')).filters.figures).toEqual([]);
    expect(readFeedQuery(parse('#/activities?figures=load:abc:')).filters.figures).toEqual([]);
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

const SIX = ['name', 'date', 'sport', 'distance', 'time', 'load'];
const SEVEN = ['name', 'date', 'sport', 'distance', 'time', 'climb', 'load'];
const NINE = [...SEVEN, 'hr', 'power'];

describe('columnsForWidth', () => {
  vaultIt(
    'shows six columns on a narrow window, adds climb from 1280 and heart rate and power from 1600',
    () => {
      expect(columnsForWidth(1024)).toEqual(SIX);
      expect(columnsForWidth(1280)).toEqual(SEVEN);
      expect(columnsForWidth(1599)).toEqual(SEVEN);
      expect(columnsForWidth(1600)).toEqual(NINE);
      expect(columnsForWidth(2560)).toEqual(NINE);
    }
  );

  vaultIt('never shows a further figure by default, whatever the width', () => {
    expect(columnsForWidth(4000)).toEqual(NINE);
    expect(defaultHiddenColumns(4000)).toHaveLength(COLUMNS.length - NINE.length);
  });
});

describe('columnsForWidth at another root size', () => {
  vaultIt('measures the window in rem, so a larger text size shows fewer columns', () => {
    expect(columnsForWidth(1600, 20)).toEqual(SEVEN);
    expect(columnsForWidth(1599, 20)).toEqual(SIX);
    expect(columnsForWidth(1999, 20)).toEqual(SEVEN);
    expect(columnsForWidth(2000, 20)).toEqual(NINE);
    expect(columnsForWidth(1600, 12)).toEqual(NINE);
  });
});

describe('boundsOf off the UTC clock', () => {
  const utc = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
    Date.UTC(y, m, d, h, min, s) / 1000;

  vaultIt.each([10, -5])(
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
