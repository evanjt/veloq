/**
 * Scenario: the sections page keeps its sort, search, filters, selection and
 * retired view in the address, and draws the engine's list and retired reads
 * as rows.
 *
 * Expected behaviour: an address read and written again is the same view, a
 * value at its default is left out, a sort the page does not offer falls back
 * to the opening one, and a retired section lists what took its ground.
 */

import {
  OPENING,
  listRows,
  newSectionRoute,
  queryOf,
  recentRecordsRoute,
  retiredRows,
  routeOf,
  statusOf,
  viewOf,
} from '../../../web/connect/sectionsList';
import type { Route } from '../../../web/connect/router';

const at = (query: [string, string][]): Route => ({ screen: 'sections', id: null, query });

describe('the sections view in the address', () => {
  it('opens on the visits order with nothing searched, filtered or selected', () => {
    expect(viewOf(at([]))).toEqual(OPENING);
    expect(routeOf(OPENING)).toEqual(at([]));
  });

  it('reads back what it wrote', () => {
    const view = {
      sort: 'distance',
      descending: true,
      search: 'col du',
      chips: ['custom', 'accepted'] as const,
      status: 'removed' as const,
      selected: 's2',
      retired: false,
      recent: 0,
    };
    const written = routeOf({ ...view, chips: [...view.chips] });
    expect(written.query).toEqual([
      ['ssort', 'distance:desc'],
      ['q', 'col du'],
      ['chips', 'custom,accepted'],
      ['status', 'removed'],
      ['selected', 's2'],
    ]);
    expect(viewOf(written)).toEqual({ ...view, chips: [...view.chips] });
  });

  it('opens an address written when removed was a chip as the removed status', () => {
    expect(
      viewOf({ screen: 'sections', id: null, query: [['chips', 'custom,removed']] })
    ).toMatchObject({
      chips: ['custom'],
      status: 'removed',
    });
  });

  it('keeps the direction of the order in the address and the engine query', () => {
    const view = { ...OPENING, sort: 'name', descending: false };
    expect(routeOf(view).query).toEqual([['ssort', 'name:asc']]);
    expect(viewOf(routeOf(view))).toMatchObject({ sort: 'name', descending: false });
    expect(queryOf(view)).toMatchObject({ sectionSort: 'name', sectionDescending: false });
    const reversed = { ...OPENING, descending: false };
    expect(routeOf(reversed).query).toEqual([['ssort', 'visits:asc']]);
    expect(queryOf(reversed)).toMatchObject({ sectionSort: 'visits', sectionDescending: false });
  });

  it('writes the retired view and reads it back', () => {
    const written = routeOf({ ...OPENING, retired: true });
    expect(written.query).toEqual([['view', 'retired']]);
    expect(viewOf(written).retired).toBe(true);
  });

  it('asks the engine for the recent records the insights page reads, from the address', () => {
    const route = recentRecordsRoute();
    const view = viewOf(route);
    expect(view.recent).toBeGreaterThan(0);
    expect(route.screen).toBe('sections');
    expect(routeOf(view)).toEqual(route);
    const filters = queryOf(view).sectionFilters;
    expect(filters.recentRecordDays).toBe(view.recent);
    expect(filters.recentRecordMinOutings).toBeGreaterThan(0);
    expect(queryOf(OPENING).sectionFilters.recentRecordDays).toBe(0);
  });

  it('ignores a recent window that is not a whole number of days', () => {
    expect(viewOf(at([['recent', 'week']])).recent).toBe(0);
    expect(viewOf(at([['recent', '-3']])).recent).toBe(0);
  });

  it('falls back to the opening order for a sort no list offers and ignores an unknown chip', () => {
    const view = viewOf(
      at([
        ['ssort', 'nearby-ish'],
        ['chips', 'custom,bogus'],
      ])
    );
    expect(view.sort).toBe(OPENING.sort);
    expect(view.chips).toEqual(['custom']);
  });
});

const ROW = (over: object) => ({
  id: 's1',
  name: 'Col',
  visitCount: 4,
  distanceMeters: 1200,
  avgGradePercent: 5.4,
  trend: 0.3,
  latestIsRecord: false,
  sectionType: 'auto',
  isUserDefined: false,
  disabled: false,
  isLift: false,
  ...over,
});

describe('the sections list rows', () => {
  it('carries each status the engine reports, and none it does not', () => {
    const rows = listRows({
      sections: [
        ROW({}),
        ROW({
          id: 's2',
          sectionType: 'custom',
          isUserDefined: true,
          latestIsRecord: true,
          isLift: true,
        }),
        ROW({ id: 's3', disabled: true, name: null, avgGradePercent: null, trend: null }),
      ],
    } as never);
    expect(rows.map((row) => row.status)).toEqual([[], ['custom', 'lift', 'record'], ['removed']]);
    expect(rows[2]).toMatchObject({ name: null, grade: null, trend: null });
    expect(rows[0]).toMatchObject({ id: 's1', passes: 4, distance: 1200, grade: 5.4, trend: 0.3 });
  });

  it('gives the custom status to a custom section only, not to an accepted auto one', () => {
    const base = { disabled: false, isLift: false };
    expect(statusOf({ ...base, isUserDefined: true, sectionType: 'auto' })).toEqual([]);
    expect(statusOf({ ...base, isUserDefined: true, sectionType: 'custom' })).toEqual(['custom']);
    expect(statusOf({ ...base, isUserDefined: false, sectionType: 'auto' })).toEqual([]);
    const rows = listRows({
      sections: [ROW({ id: 'a', isUserDefined: true, sectionType: 'auto' })],
    } as never);
    expect(rows[0].status).toEqual([]);
  });

  it('is empty for no screen', () => {
    expect(listRows(null)).toEqual([]);
  });
});

describe('the best and last columns', () => {
  it('maps the engine best time and last attempt onto the row, null when it has none', () => {
    const rows = listRows({
      sections: [
        ROW({ bestTimeSecs: 324, lastAttempt: 1_750_000_000 }),
        ROW({ id: 's2', bestTimeSecs: null, lastAttempt: null }),
      ],
    } as never);
    expect(rows[0]).toMatchObject({ best: 324, last: 1_750_000_000 });
    expect(rows[1]).toMatchObject({ best: null, last: null });
  });

  it('writes the two orders in the address and asks the engine for them', () => {
    for (const [sort, descending] of [
      ['best', false],
      ['last', true],
    ] as const) {
      const view = { ...OPENING, sort, descending };
      expect(viewOf(routeOf(view))).toMatchObject({ sort, descending });
      expect(queryOf(view)).toMatchObject({ sectionSort: sort, sectionDescending: descending });
    }
    expect(routeOf({ ...OPENING, sort: 'best', descending: false }).query).toEqual([
      ['ssort', 'best:asc'],
    ]);
  });
});

describe('the To review chip', () => {
  it('asks the engine for only the unaccepted sections, and reads back from the address', () => {
    const view = { ...OPENING, chips: ['review' as const] };
    expect(queryOf(view).sectionFilters).toMatchObject({
      onlyUnaccepted: true,
      hideUnaccepted: false,
    });
    expect(queryOf(OPENING).sectionFilters.onlyUnaccepted).toBe(false);
    expect(routeOf(view).query).toEqual([['chips', 'review']]);
    expect(viewOf(routeOf(view)).chips).toEqual(['review']);
  });
});

describe('the New section entry', () => {
  it('opens the activity with its create panel asked for', () => {
    expect(newSectionRoute('a1')).toEqual({
      screen: 'activity',
      id: 'a1',
      query: [['create', '1']],
    });
  });
});

describe('the retired rows', () => {
  const data = {
    retired: [
      {
        section: {
          sectionId: 'old',
          kind: 'merged',
          at: '2026-01-02T03:04:05',
          into: 'new',
          versions: [1],
          name: 'Short climb',
          distanceMeters: 400,
          visitCount: 6,
          restorableVersion: 1,
        },
        encodedPolyline: null,
      },
    ],
    current: [
      { id: 'new', name: 'Long climb' },
      { id: 'other', name: null },
    ],
    pairs: [
      { retiredId: 'old', currentId: 'new', link: 'supersedes', overlap: 0.74 },
      { retiredId: 'old', currentId: 'other', link: 'shares', overlap: 0.2 },
    ],
    pairsPending: false,
  };

  it('names what took the ground, by the current section it went to and its overlap', () => {
    const [row] = retiredRows(data as never);
    expect(row).toMatchObject({
      id: 'old',
      name: 'Short climb',
      kind: 'merged',
      date: '2026-01-02',
    });
    expect(row.tookGround).toEqual([
      { id: 'new', name: 'Long climb', overlap: 0.74 },
      { id: 'other', name: null, overlap: 0.2 },
    ]);
    expect(row.restorable).toBe(true);
  });

  it('is empty for no read', () => {
    expect(retiredRows(null)).toEqual([]);
  });
});
