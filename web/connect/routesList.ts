// The routes and sections pages without a screen: the list's sort, search and
// chips as the engine's query and as the address, and the pass table's order.
// Pure, so a test drives it without a browser. The engine orders and filters
// the list; this only says which question to ask it.

import { readIds, writeIds } from './compare';
import { formatOrder, parseOrder, queryValue, type Ordering, type Route } from './router';
import type { Methods } from './schema';
import { nextOrder } from './tableOrder';
import { FILTER_KEY } from './ui/filterText';

/** The ask: every field the engine's query has, bar the place `nearby` needs, which the page has none of. */
export type Query = Omit<Methods['routes.screen']['params'], 'userLat' | 'userLng'>;
export type SectionRow = Methods['section.detail']['result']['activityRows'][number];

export type Kind = 'routes' | 'sections';

/** The orders each list offers, the phone's, first being the one it opens in. */
export const ROUTE_SORTS = ['activities', 'distance', 'name', 'nearby'] as const;
export const SECTION_SORTS = [
  'visits',
  'signature',
  'distance',
  'name',
  'nearby',
  'best',
  'last',
] as const;

export type RouteSort = (typeof ROUTE_SORTS)[number];
export type SectionSort = (typeof SECTION_SORTS)[number];

/**
 * The sections chips, each of which only narrows the list. `custom` keeps only the athlete's own
 * sections, `accepted` keeps only the auto sections the athlete has accepted and `review` keeps
 * only the auto sections still waiting for that. The last two exclude each other.
 */
export const CHIPS = ['custom', 'accepted', 'review'] as const;
export type Chip = (typeof CHIPS)[number];

/**
 * The sections status, one choice. `active` is the list as the phone draws it and `removed` shows
 * the sections taken out of the list, which the phone hides.
 */
export const STATUSES = ['active', 'removed'] as const;
export type Status = (typeof STATUSES)[number];

/**
 * Whether an order runs high to low the first time its header is pressed, which is the engine's
 * own direction for it: the biggest, longest and best ranked first, the first name first.
 */
export const firstDescending = (sort: string) =>
  sort !== 'name' && sort !== 'nearby' && sort !== 'best';

/** The orders with no column to press: the list offers them in a menu in its toolbar. */
export const COLUMNLESS_SORTS: Record<Kind, readonly string[]> = {
  routes: [],
  sections: ['signature'],
};

/**
 * The sport families the routes list offers a chip for, the ones the engine's list filter
 * resolves to a whole family: it matches any sport of the family of the one it is asked for.
 */
export const ROUTE_FAMILIES = ['ride', 'run', 'swim', 'foot'] as const;
export type RouteFamily = (typeof ROUTE_FAMILIES)[number];

/** The sport the engine is asked for to match a family: its first member. */
const FAMILY_ASKED: Record<RouteFamily, string> = {
  ride: 'Ride',
  run: 'Run',
  swim: 'Swim',
  foot: 'Walk',
};

const isFamily = (text: string | null): text is RouteFamily =>
  (ROUTE_FAMILIES as readonly (string | null)[]).includes(text);

export type ListState = {
  kind: Kind;
  sort: string;
  /** Whether `sort` runs high to low; the address and the engine's query both carry it. */
  descending: boolean;
  search: string;
  chips: Chip[];
  /** The one sport family the list is narrowed to, or null for every sport. */
  family: RouteFamily | null;
  status: Status;
  selected: string | null;
  /** The passes the athlete selected to compare, in selection order; fewer than two is none. */
  ids: string[];
};

/** Rows asked of each list in one read: the engine's cap, which it clamps any larger ask to. */
export const MAX_PAGE = 100;

export type Screen = Methods['routes.screen']['result'];

const defaultSort = (kind: Kind) => (kind === 'routes' ? ROUTE_SORTS[0] : SECTION_SORTS[0]);

/** The list as it opens: the phone's first order, nothing searched, no chip on. */
export function opening(kind: Kind, selected: string | null = null): ListState {
  const sort = defaultSort(kind);
  return {
    kind,
    sort,
    descending: firstDescending(sort),
    search: '',
    chips: [],
    family: null,
    status: 'active',
    selected,
    ids: [],
  };
}

/** The order a list is in, as the address writes it. */
const orderOf = (state: ListState): Ordering<string> => ({
  column: state.sort,
  descending: state.descending,
});

const openingOrder = (kind: Kind): Ordering<string> => orderOf(opening(kind));

/** The list ordered by `sort` as pressing its header asks: the other way when it is already in it. */
export function sortedBy<S extends { sort: string; descending: boolean }>(
  state: S,
  sort: string
): S {
  const next = nextOrder(
    { column: state.sort, descending: state.descending },
    sort,
    firstDescending(sort)
  );
  return { ...state, sort: next.column, descending: next.descending };
}

const isSort = (kind: Kind, sort: string) =>
  (kind === 'routes' ? (ROUTE_SORTS as readonly string[]) : SECTION_SORTS).includes(sort);

/**
 * The order an address names for a list: `column:asc` or `column:desc`, or a bare column, which
 * is that column's own first direction. An order the list does not have is its opening order.
 */
export function readSort(kind: Kind, text: string | null): Ordering<string> {
  const columns = kind === 'routes' ? ROUTE_SORTS : SECTION_SORTS;
  const opened = openingOrder(kind);
  if (text !== null && !text.includes(':')) {
    return isSort(kind, text) ? { column: text, descending: firstDescending(text) } : opened;
  }
  return parseOrder(text, columns, opened);
}

/** Both lists as the page draws them, and the one the detail pane follows. */
export type PageState = {
  routes: ListState;
  sections: ListState;
  focus: Kind;
  /** The detail pane's pass table order as its query value, or null for the default. */
  order: string | null;
};

/** The page as it opens: both lists at their opening state, the routes list in focus. */
export function pageOpening(): PageState {
  return { routes: opening('routes'), sections: opening('sections'), focus: 'routes', order: null };
}

/**
 * The ask for the lists screen read. Both lists come in one read, so each
 * list's own sort, search and chips go in it. `nearby` needs a place, which
 * the page does not have, so it is asked of the engine without one. `at` is the
 * page of the collection, each `MAX_PAGE` rows after the last.
 */
export function queryFor(page: PageState, at = 0): Query {
  const { routes, sections } = page;
  return {
    groupLimit: MAX_PAGE,
    groupOffset: at * MAX_PAGE,
    sectionLimit: MAX_PAGE,
    sectionOffset: at * MAX_PAGE,
    minGroupActivityCount: 0,
    groupSort: routes.sort as RouteSort,
    groupDescending: routes.descending,
    groupSearch: routes.search,
    sectionSort: sections.sort as SectionSort,
    sectionDescending: sections.descending,
    sectionSearch: sections.search,
    sectionFilters: {
      hideCustom: false,
      hideAuto: sections.chips.includes('custom'),
      hideDisabled: sections.status !== 'removed',
      hideUnaccepted: sections.chips.includes('accepted'),
      onlyUnaccepted: sections.chips.includes('review'),
      recentRecordDays: 0,
      recentRecordMinOutings: 0,
      onlyWellnessLinks: false,
      markWellnessLinks: false,
      trendFilter: 0,
      minAwayM: null,
      maxAwayM: null,
      minLengthM: null,
      maxLengthM: null,
      maxDaysSinceLast: null,
      minClimbM: null,
      maxClimbM: null,
      minGradePercent: null,
      maxGradePercent: null,
      kind: null,
    },
    routeFilters: {
      minAwayM: null,
      maxAwayM: null,
      minLengthM: null,
      maxLengthM: null,
      minUsualTimeS: null,
      maxUsualTimeS: null,
      months: [],
      sportFamilies: [],
      minClimbM: null,
      maxClimbM: null,
      minClimbPerKm: null,
      maxClimbPerKm: null,
    },
    groupSportType: routes.family ? FAMILY_ASKED[routes.family] : null,
    sectionSportType: null,
  };
}

/** Whether the list in view has rows past this page: the engine says so and this page held some. */
export function moreAfter(page: Screen, kind: Kind): boolean {
  return kind === 'sections'
    ? page.hasMoreSections && page.sections.length > 0
    : page.hasMoreGroups && page.groups.length > 0;
}

/** The pages read so far as one answer: the first page's counts, every page's rows in order, the last page's `hasMore`. */
export function joined(pages: readonly Screen[]): Screen {
  const [first] = pages;
  const last = pages[pages.length - 1];
  if (!first || !last) throw new Error('joined needs at least one page');
  return {
    ...first,
    groups: pages.flatMap((page) => page.groups),
    sections: pages.flatMap((page) => page.sections),
    hasMoreGroups: last.hasMoreGroups,
    hasMoreSections: last.hasMoreSections,
  };
}

/** Turn a chip on or off. */
export function toggled(state: ListState, chip: Chip): ListState {
  const rival = chip === 'review' ? 'accepted' : chip === 'accepted' ? 'review' : null;
  const chips = state.chips.includes(chip)
    ? state.chips.filter((held) => held !== chip)
    : CHIPS.filter((known) => known === chip || (known !== rival && state.chips.includes(known)));
  return { ...state, chips };
}

/** The family chip turned on, or off when it is the one already on: one family at a time. */
export function withFamily(state: ListState, family: RouteFamily): ListState {
  return { ...state, family: state.family === family ? null : family };
}

/**
 * The address for the page: `#/routes` or `#/sections` with each list's sort,
 * search and chips in the query. The text of the list in focus is the page's filter, `q`; the
 * other list keeps its text under `rq` or `sq` while it is out of focus. The list in focus names its selected row in
 * the path (`#/route/<id>`, `#/section/<id>`); the other list's selection is
 * the `route` or `section` query value. A value at its default is left out.
 */
export function toRoute(page: PageState): Route {
  const { routes, sections, focus } = page;
  const query: [string, string][] = [];
  const rsort = formatOrder(orderOf(routes), openingOrder('routes'));
  if (rsort !== null) query.push(['rsort', rsort]);
  if (routes.search !== '') query.push([focus === 'routes' ? FILTER_KEY : 'rq', routes.search]);
  if (routes.family) query.push(['sport', routes.family]);
  const ssort = formatOrder(orderOf(sections), openingOrder('sections'));
  if (ssort !== null) query.push(['ssort', ssort]);
  if (sections.search !== '') {
    query.push([focus === 'sections' ? FILTER_KEY : 'sq', sections.search]);
  }
  if (sections.chips.length > 0) {
    query.push(['chips', CHIPS.filter((chip) => sections.chips.includes(chip)).join(',')]);
  }
  if (sections.status === 'removed') query.push(['status', 'removed']);
  if (page.order) query.push(['psort', page.order]);
  const focused = page[focus];
  const ids = writeIds(focused.ids);
  if (ids) query.push(['ids', ids]);
  const other = focus === 'routes' ? sections : routes;
  if (other.selected) query.push([other.kind === 'routes' ? 'route' : 'section', other.selected]);
  if (focused.selected) {
    return { screen: focus === 'routes' ? 'route' : 'section', id: focused.selected, query };
  }
  return { screen: focus, id: null, query };
}

/** The page an address names, or null when it names neither list. */
export function fromRoute(route: Route): PageState | null {
  const focus: Kind | null =
    route.screen === 'routes' || route.screen === 'route'
      ? 'routes'
      : route.screen === 'sections' || route.screen === 'section'
        ? 'sections'
        : null;
  if (!focus) return null;
  const value = (key: string) => queryValue(route, key);
  const sortState = (kind: Kind, key: string) => {
    const order = readSort(kind, value(key));
    return { sort: order.column, descending: order.descending };
  };
  const named = (value('chips') ?? '').split(',');
  // An address written when `removed` was a chip still opens the removed sections.
  const status: Status =
    value('status') === 'removed' || named.includes('removed') ? 'removed' : 'active';
  const ids = readIds(value('ids'));
  const selected = (kind: Kind) =>
    kind === focus ? route.id : value(kind === 'routes' ? 'route' : 'section');
  return {
    focus,
    order: value('psort'),
    routes: {
      kind: 'routes',
      ...sortState('routes', 'rsort'),
      search: value(focus === 'routes' ? FILTER_KEY : 'rq') ?? '',
      chips: [],
      family: isFamily(value('sport')) ? (value('sport') as RouteFamily) : null,
      status: 'active',
      selected: selected('routes'),
      ids: focus === 'routes' && ids.length >= 2 ? ids : [],
    },
    sections: {
      kind: 'sections',
      ...sortState('sections', 'ssort'),
      search: value(focus === 'sections' ? FILTER_KEY : 'sq') ?? '',
      chips: CHIPS.filter((chip) => named.includes(chip)),
      family: null,
      status,
      selected: selected('sections'),
      ids: focus === 'sections' && ids.length >= 2 ? ids : [],
    },
  };
}

export type PassColumn = 'date' | 'time' | 'delta';
export type PassOrder = { column: PassColumn; descending: boolean };

export type Pass = SectionRow & {
  /** Seconds slower than the fastest pass; 0 for it. */
  delta: number;
  /** The fastest pass. */
  pr: boolean;
};

/** The pass table's rows: each with its gap to the fastest pass, ordered as asked. */
export function passes(rows: readonly SectionRow[], order: PassOrder): Pass[] {
  const fastest = rows.reduce((best, row) => Math.min(best, row.movingTime), Infinity);
  const marked = rows.map((row) => ({
    ...row,
    delta: row.movingTime - fastest,
    pr: row.movingTime === fastest,
  }));
  const key = (row: Pass) => (order.column === 'date' ? row.startTime : row.movingTime);
  const sign = order.descending ? -1 : 1;
  return marked.sort((a, b) => sign * (key(a) - key(b)) || a.startTime - b.startTime);
}

/** Press a column head: a new column orders by it, the same one reverses. */
export function pressed(order: PassOrder, column: PassColumn): PassOrder {
  return order.column === column
    ? { column, descending: !order.descending }
    : { column, descending: column === 'date' };
}
