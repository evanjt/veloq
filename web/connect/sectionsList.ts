// The sections page without a screen: its sort, search, filters, selection and
// retired view as the address, the engine's list read as rows, and the retired
// read as rows with what took each one's ground. The engine orders, filters and
// counts; this only says which question to ask and how to read the answer. Pure,
// so a test drives it without a browser.

import {
  CHIPS,
  type Status as ListStatus,
  opening,
  pageOpening,
  queryFor,
  readSort,
  type Chip,
  type Query,
} from './routesList';
import { insightsParamsFor } from '@/features/insights/lib/insightsParamsFor';

import { formatOrder, queryValue, type Route } from './router';
import { FILTER_KEY, readFilterText } from './ui/filterText';
import type { Methods } from './schema';

export type Screen = Methods['routes.screen']['result'];
export type Retired = Methods['sections.retired']['result'];

export type SectionsView = {
  sort: string;
  /** Whether `sort` runs high to low. */
  descending: boolean;
  search: string;
  chips: Chip[];
  status: ListStatus;
  selected: string | null;
  /** The retired list in place of the sections. */
  retired: boolean;
  /** Keep the sections holding a record set in this many days; 0 keeps every section. */
  recent: number;
};

const OPEN = opening('sections');

export const OPENING: SectionsView = {
  sort: OPEN.sort,
  descending: OPEN.descending,
  search: '',
  chips: [],
  status: 'active',
  selected: null,
  retired: false,
  recent: 0,
};

const wholeDays = (text: string | null) =>
  text !== null && /^[1-9][0-9]*$/.test(text) ? Number(text) : 0;

/** The view an address names; an unknown sort or chip is left out. */
export function viewOf(route: Route): SectionsView {
  const order = readSort('sections', queryValue(route, 'ssort'));
  const named = (queryValue(route, 'chips') ?? '').split(',');
  return {
    sort: order.column,
    descending: order.descending,
    search: readFilterText(route),
    chips: CHIPS.filter((chip) => named.includes(chip)),
    status:
      queryValue(route, 'status') === 'removed' || named.includes('removed') ? 'removed' : 'active',
    selected: queryValue(route, 'selected'),
    retired: queryValue(route, 'view') === 'retired',
    recent: wholeDays(queryValue(route, 'recent')),
  };
}

/** The address of a view; a value at its default is not written. */
export function routeOf(view: SectionsView): Route {
  const query: [string, string][] = [];
  const order = formatOrder(
    { column: view.sort, descending: view.descending },
    { column: OPENING.sort, descending: OPENING.descending }
  );
  if (order !== null) query.push(['ssort', order]);
  if (view.search !== '') query.push([FILTER_KEY, view.search]);
  if (view.chips.length > 0) {
    query.push(['chips', CHIPS.filter((chip) => view.chips.includes(chip)).join(',')]);
  }
  if (view.status === 'removed') query.push(['status', 'removed']);
  if (view.selected) query.push(['selected', view.selected]);
  if (view.retired) query.push(['view', 'retired']);
  if (view.recent > 0) query.push(['recent', String(view.recent)]);
  return { screen: 'sections', id: null, query };
}

/** The ask for the engine's lists read, with the sections' own sort, search and chips. */
export function queryOf(view: SectionsView, at = 0): Query {
  const page = pageOpening();
  const query = queryFor(
    {
      ...page,
      sections: {
        ...page.sections,
        sort: view.sort,
        descending: view.descending,
        search: view.search,
        chips: view.chips,
        status: view.status,
      },
    },
    at
  );
  return {
    ...query,
    sectionFilters: {
      ...query.sectionFilters,
      recentRecordDays: view.recent,
      recentRecordMinOutings: view.recent > 0 ? insightsParamsFor(true).recentPrMinOutings : 0,
    },
  };
}

/** The days the insights page reads its recent records over. */
export const recentRecordWindow = () => insightsParamsFor(true).recentPrWindowDays;

/** The sections list narrowed to the window the insights page reads its recent records over. */
export function recentRecordsRoute(): Route {
  return routeOf({ ...OPENING, recent: recentRecordWindow() });
}

/** The activity page with its create panel open, the entry from the sections list. */
export const newSectionRoute = (activityId: string): Route => ({
  screen: 'activity',
  id: activityId,
  query: [['create', '1']],
});

export type Status = 'custom' | 'removed' | 'lift' | 'record';

export type ListRow = {
  id: string;
  name: string | null;
  distance: number;
  grade: number | null;
  passes: number;
  /** Faster (positive) or slower (negative) in the section's main sport, as the engine reports it. */
  trend: number | null;
  /** The fastest timed pass, in seconds. */
  best: number | null;
  /** The start of the newest timed pass, in epoch seconds. */
  last: number | null;
  status: Status[];
};

/**
 * The statuses the engine reports of a section; a record is on the list's rows only. Custom
 * is a section whose type is custom: an accepted auto section is user-defined too, and is
 * still an auto section.
 */
export function statusOf(row: {
  sectionType: string;
  isUserDefined: boolean;
  disabled: boolean;
  isLift: boolean;
  latestIsRecord?: boolean;
}): Status[] {
  return [
    ...(row.sectionType === 'custom' ? (['custom'] as const) : []),
    ...(row.disabled ? (['removed'] as const) : []),
    ...(row.isLift ? (['lift'] as const) : []),
    ...(row.latestIsRecord ? (['record'] as const) : []),
  ];
}

/** The list's rows in the engine's order. */
export function listRows(screen: Pick<Screen, 'sections'> | null): ListRow[] {
  return (screen?.sections ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    distance: row.distanceMeters,
    grade: row.avgGradePercent,
    passes: row.visitCount,
    trend: row.trend,
    best: row.bestTimeSecs,
    last: row.lastAttempt,
    status: statusOf(row),
  }));
}

export type RetiredRow = {
  id: string;
  name: string | null;
  kind: string;
  /** The day it left, `YYYY-MM-DD`. */
  date: string;
  distance: number | null;
  passes: number | null;
  tookGround: { id: string; name: string | null; overlap: number | null }[];
  restorable: boolean;
};

/** The retired sections, each with the current sections that took its ground. */
export function retiredRows(data: Retired | null): RetiredRow[] {
  if (!data) return [];
  const names = new Map(data.current.map((row) => [row.id, row.name]));
  return data.retired.map(({ section }) => ({
    id: section.sectionId,
    name: section.name,
    kind: section.kind,
    date: section.at.slice(0, 10),
    distance: section.distanceMeters,
    passes: section.visitCount,
    tookGround: data.pairs
      .filter((pair) => pair.retiredId === section.sectionId)
      .map((pair) => ({
        id: pair.currentId,
        name: names.get(pair.currentId) ?? null,
        overlap: pair.overlap,
      })),
    restorable: section.restorableVersion !== null,
  }));
}
