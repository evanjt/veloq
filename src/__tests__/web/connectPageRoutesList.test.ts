/**
 * Scenario: the routes and sections pages keep their sort, search, chips and
 * selected row in the address, and ask the engine for the list they name.
 *
 * Expected behaviour: each sort and chip becomes the engine query the phone's
 * own list sends; the address round-trips every state and drops what is at its
 * default; the pass table orders by date, time and gap to the fastest pass and
 * marks that pass.
 */

import {
  CHIPS,
  ROUTE_SORTS,
  SECTION_SORTS,
  MAX_PAGE,
  fromRoute,
  joined,
  moreAfter,
  opening,
  pageOpening,
  passes,
  pressed,
  queryFor,
  readSort,
  sortedBy,
  toRoute,
  toggled,
  withFamily,
  ROUTE_FAMILIES,
  type ListState,
  type PageState,
  type SectionRow,
} from '../../../web/connect/routesList';
import { parse, write } from '../../../web/connect/router';

const withList = (kind: 'routes' | 'sections', over: Partial<ListState>): PageState => {
  const page = pageOpening();
  return { ...page, [kind]: { ...page[kind], ...over } };
};

describe('the routes sport chips', () => {
  it('asks the engine for a member of the family the chip names, and for none with no chip', () => {
    expect(queryFor(pageOpening()).groupSportType).toBeNull();
    const asked = ROUTE_FAMILIES.map(
      (family) => queryFor(withList('routes', { family })).groupSportType
    );
    expect(asked).toEqual(['Ride', 'Run', 'Walk']);
    expect(queryFor(withList('routes', { family: 'ride' })).sectionSportType).toBeNull();
  });

  it('keeps the chip in the address and reads it back', () => {
    const page = withList('routes', { family: 'run' });
    const route = toRoute(page);
    expect(route.query).toContainEqual(['sport', 'run']);
    expect(fromRoute(route)?.routes.family).toBe('run');
    expect(toRoute(pageOpening()).query.some(([key]) => key === 'sport')).toBe(false);
  });

  vaultIt('ignores a family the page does not offer', () => {
    const route = toRoute(pageOpening());
    expect(fromRoute({ ...route, query: [['sport', 'curling']] })?.routes.family).toBeNull();
  });

  it('turns the chip off when pressed again and swaps it when another is pressed', () => {
    const on = withFamily(opening('routes'), 'ride');
    expect(on.family).toBe('ride');
    expect(withFamily(on, 'run').family).toBe('run');
    expect(withFamily(on, 'ride').family).toBeNull();
  });
});

describe('the engine query', () => {
  vaultIt('asks each sections order by its name and leaves routes at the default', () => {
    const asked = SECTION_SORTS.map((sort) => queryFor(withList('sections', { sort })));
    expect(asked.map((query) => query.sectionSort)).toEqual([
      'visits',
      'signature',
      'distance',
      'name',
      'nearby',
      'best',
      'last',
    ]);
    expect(new Set(asked.map((query) => query.groupSort))).toEqual(new Set(['activities']));
  });

  vaultIt('asks each routes order by its name and leaves sections at the default', () => {
    const asked = ROUTE_SORTS.map((sort) => queryFor(withList('routes', { sort })));
    expect(asked.map((query) => query.groupSort)).toEqual([
      'activities',
      'distance',
      'name',
      'nearby',
    ]);
    expect(new Set(asked.map((query) => query.sectionSort))).toEqual(new Set(['visits']));
  });

  vaultIt('puts the search on the list it is typed in', () => {
    expect(queryFor(withList('routes', { search: 'loop' }))).toMatchObject({
      groupSearch: 'loop',
      sectionSearch: '',
    });
    expect(queryFor(withList('sections', { search: 'col' }))).toMatchObject({
      groupSearch: '',
      sectionSearch: 'col',
    });
  });

  vaultIt('asks both lists at once with each its own state', () => {
    const page: PageState = {
      ...pageOpening(),
      routes: { ...opening('routes'), sort: 'name', search: 'loop' },
      sections: { ...opening('sections'), sort: 'distance', search: 'col' },
    };
    expect(queryFor(page)).toMatchObject({
      groupSort: 'name',
      groupSearch: 'loop',
      sectionSort: 'distance',
      sectionSearch: 'col',
    });
  });

  vaultIt(
    'hides the removed sections until the status choice shows them, as the phone does',
    () => {
      expect(queryFor(pageOpening()).sectionFilters).toEqual({
        hideCustom: false,
        hideAuto: false,
        hideDisabled: true,
        hideUnaccepted: false,
        onlyUnaccepted: false,
        recentRecordDays: 0,
        recentRecordMinOutings: 0,
      });
      const all = CHIPS.reduce(toggled, opening('sections'));
      expect(
        queryFor(withList('sections', { chips: all.chips, status: 'removed' })).sectionFilters
      ).toEqual({
        hideCustom: false,
        hideAuto: true,
        hideDisabled: false,
        hideUnaccepted: false,
        onlyUnaccepted: true,
        recentRecordDays: 0,
        recentRecordMinOutings: 0,
      });
    }
  );

  vaultIt('never widens the list when a chip is added', () => {
    for (const status of ['active', 'removed'] as const) {
      const before = queryFor(withList('sections', { status })).sectionFilters;
      for (const chip of CHIPS) {
        const after = queryFor(
          withList('sections', { status, chips: toggled(opening('sections'), chip).chips })
        ).sectionFilters;
        for (const flag of ['hideCustom', 'hideAuto', 'hideDisabled', 'hideUnaccepted'] as const) {
          if (before[flag]) expect(after[flag]).toBe(true);
        }
      }
    }
  });

  vaultIt('offers no chip that shows removed sections', () => {
    expect(CHIPS as readonly string[]).not.toContain('removed');
  });

  vaultIt('sends no place, so the engine reads its default', () => {
    expect(queryFor(pageOpening())).not.toHaveProperty('userLat');
  });
});

describe('the address', () => {
  const states: PageState[] = [
    pageOpening(),
    { ...pageOpening(), focus: 'sections' },
    withList('routes', { sort: 'name', search: 'loop & climb' }),
    withList('sections', {
      sort: 'signature',
      search: 'col',
      chips: ['custom', 'accepted'],
    }),
    {
      ...pageOpening(),
      focus: 'sections',
      sections: { ...opening('sections', 's/1'), status: 'removed' },
    },
    {
      ...pageOpening(),
      focus: 'sections',
      sections: { ...opening('sections', 's1'), ids: ['p1', 'x,y'] },
    },
    { ...pageOpening(), routes: opening('routes', 'g 7') },
    {
      routes: { ...opening('routes', 'g1'), sort: 'distance' },
      sections: { ...opening('sections', 's2'), search: 'col' },
      focus: 'sections',
      order: null,
    },
    { ...pageOpening(), order: 'time:asc' },
  ];

  vaultIt.each(states.map((state) => [JSON.stringify(state), state] as const))(
    'round-trips %s through the hash',
    (_name, state) => {
      expect(fromRoute(parse(write(toRoute(state))))).toEqual(state);
    }
  );

  vaultIt('leaves a value at its default out of the address', () => {
    expect(write(toRoute({ ...pageOpening(), focus: 'sections' }))).toBe('#/sections');
    expect(write(toRoute({ ...pageOpening(), routes: opening('routes', 'g1') }))).toBe(
      '#/route/g1'
    );
  });

  vaultIt('falls back on an order the list does not have', () => {
    expect(fromRoute(parse('#/routes?rsort=signature&chips=custom'))?.routes).toEqual(
      opening('routes')
    );
    expect(fromRoute(parse('#/sections?ssort=activities'))?.sections.sort).toBe('visits');
  });

  vaultIt('names no page for another screen', () => {
    expect(fromRoute(parse('#/feed'))).toBeNull();
  });

  vaultIt('turns a chip off by pressing it again', () => {
    const on = toggled(opening('sections'), 'custom');
    expect(on.chips).toEqual(['custom']);
    expect(toggled(on, 'custom').chips).toEqual([]);
  });
});

describe('the direction of a list', () => {
  it('opens each list in its own first direction', () => {
    expect(opening('routes')).toMatchObject({ sort: 'activities', descending: true });
    expect(opening('sections')).toMatchObject({ sort: 'visits', descending: true });
    expect(queryFor(pageOpening())).toMatchObject({
      groupDescending: true,
      sectionDescending: true,
    });
  });

  it('sorts a measure high to low first and a name low to high first', () => {
    const distance = sortedBy(opening('routes'), 'distance');
    expect(distance).toMatchObject({ sort: 'distance', descending: true });
    expect(sortedBy(opening('routes'), 'name')).toMatchObject({ sort: 'name', descending: false });
  });

  it('reverses on a second press of the same column and asks the engine for it', () => {
    const first = withList('routes', sortedBy(opening('routes'), 'distance'));
    expect(write(toRoute(first))).toBe('#/routes?rsort=distance%3Adesc');
    const second = withList('routes', sortedBy(first.routes, 'distance'));
    expect(write(toRoute(second))).toBe('#/routes?rsort=distance%3Aasc');
    expect(queryFor(second)).toMatchObject({ groupSort: 'distance', groupDescending: false });
    expect(fromRoute(parse(write(toRoute(second))))?.routes).toMatchObject({
      sort: 'distance',
      descending: false,
    });
  });

  vaultIt('writes the opening order in neither direction', () => {
    const reversed = withList('routes', sortedBy(opening('routes'), 'activities'));
    expect(reversed.routes.descending).toBe(false);
    expect(write(toRoute(reversed))).toBe('#/routes?rsort=activities%3Aasc');
    expect(write(toRoute(pageOpening()))).toBe('#/routes');
  });

  vaultIt(
    'reads a bare column as its first direction and refuses a direction it does not know',
    () => {
      expect(readSort('routes', 'name')).toEqual({ column: 'name', descending: false });
      expect(readSort('sections', 'signature')).toEqual({ column: 'signature', descending: true });
      expect(readSort('routes', 'name:sideways')).toEqual({
        column: 'activities',
        descending: true,
      });
      expect(readSort('routes', 'visits:asc')).toEqual({ column: 'activities', descending: true });
      expect(readSort('routes', null)).toEqual({ column: 'activities', descending: true });
    }
  );
});

describe('the pass table', () => {
  const row = (activityId: string, startTime: number, movingTime: number): SectionRow => ({
    activityId,
    name: activityId,
    sportType: 'Ride',
    startTime,
    distance: 400,
    movingTime,
    averageSpeed: 400 / movingTime,
  });
  const rows = [row('a', 300, 70), row('b', 100, 60), row('c', 200, 65)];
  const ids = (order: Parameters<typeof passes>[1]) => passes(rows, order).map((p) => p.activityId);

  vaultIt('orders by date, time and gap, either way', () => {
    expect(ids({ column: 'date', descending: true })).toEqual(['a', 'c', 'b']);
    expect(ids({ column: 'date', descending: false })).toEqual(['b', 'c', 'a']);
    expect(ids({ column: 'time', descending: false })).toEqual(['b', 'c', 'a']);
    expect(ids({ column: 'delta', descending: true })).toEqual(['a', 'c', 'b']);
  });

  it('marks the fastest pass and measures the others against it', () => {
    const table = passes(rows, { column: 'time', descending: false });
    expect(table.map((p) => [p.activityId, p.delta, p.pr])).toEqual([
      ['b', 0, true],
      ['c', 5, false],
      ['a', 10, false],
    ]);
  });

  vaultIt('marks every pass tied for fastest and handles no passes', () => {
    const tied = passes([row('x', 1, 50), row('y', 2, 50)], { column: 'date', descending: false });
    expect(tied.every((p) => p.pr && p.delta === 0)).toBe(true);
    expect(passes([], { column: 'time', descending: false })).toEqual([]);
  });

  vaultIt('opens date newest first and time fastest first, then reverses on a second press', () => {
    const date = pressed({ column: 'time', descending: false }, 'date');
    expect(date).toEqual({ column: 'date', descending: true });
    expect(pressed(date, 'date')).toEqual({ column: 'date', descending: false });
    expect(pressed(date, 'time')).toEqual({ column: 'time', descending: false });
  });
});

describe('the whole-collection browse', () => {
  it('asks each page at the engine cap with the offset advancing by it', () => {
    const page = pageOpening();
    expect(queryFor(page)).toMatchObject({
      groupLimit: MAX_PAGE,
      sectionLimit: MAX_PAGE,
      groupOffset: 0,
      sectionOffset: 0,
    });
    expect(queryFor(page, 2)).toMatchObject({
      groupOffset: 2 * MAX_PAGE,
      sectionOffset: 2 * MAX_PAGE,
    });
  });

  it('joins pages into one answer: rows in order, the last page deciding whether more is left', () => {
    const answer = (sections: string[], hasMoreSections: boolean) =>
      ({
        activityCount: 9,
        groups: [],
        sections: sections.map((id) => ({ id })),
        hasMoreGroups: false,
        hasMoreSections,
        filteredSectionCount: 5,
      }) as never;
    const whole = joined([answer(['a', 'b'], true), answer(['c'], false)]);
    expect(whole.sections.map((row: { id: string }) => row.id)).toEqual(['a', 'b', 'c']);
    expect(whole.hasMoreSections).toBe(false);
    expect(whole.filteredSectionCount).toBe(5);
  });

  it('wants another page only while the list in view has more and the last page held rows', () => {
    const page = (rows: number, more: boolean) =>
      ({
        groups: [],
        sections: Array(rows).fill({}),
        hasMoreGroups: false,
        hasMoreSections: more,
      }) as never;
    expect(moreAfter(page(100, true), 'sections')).toBe(true);
    expect(moreAfter(page(100, false), 'sections')).toBe(false);
    expect(moreAfter(page(0, true), 'sections')).toBe(false);
    expect(moreAfter(page(100, true), 'routes')).toBe(false);
  });
});
