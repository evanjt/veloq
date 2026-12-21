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
} from '../../../web/connect/table';
import { feedPageAsk } from '../../../web/connect/feedReads';
import { parse, write } from '../../../web/connect/router';

describe('nextFeedSort', () => {
  it('opens a measure largest first, then reverses it', () => {
    const first = nextFeedSort(null, 'distance');
    expect(first).toEqual({ column: 'distance', dir: 'desc' });
    expect(nextFeedSort(first, 'distance')).toEqual({ column: 'distance', dir: 'asc' });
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

  it('round-trips a flag asked to be absent', () => {
    const absent = {
      ...empty,
      filters: { ...empty.filters, flags: [{ flag: 'hasPower' as const, wanted: false }] },
    };
    const hash = write({ screen: 'activities', id: null, query: feedQuery(absent) });
    expect(readFeedQuery(parse(hash)).filters.flags).toEqual(absent.filters.flags);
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
});
