// The sections page without a screen: its sort, search, filters, selection and
// view as the address, the engine's list read as rows, the retired read as rows
// with what took each one's ground, and the names read as rows with the section
// now showing each one. The engine orders, filters and counts; this only says
// which question to ask and how to read the answer. Pure, so a test drives it
// without a browser.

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
import { recentRecordWindow as recentRecordWindowOf } from '@/features/insights/lib/insightsParamsFor';

import { formatOrder, queryValue, type Route } from './router';
import { FILTER_KEY, readFilterText } from './ui/filterText';
import type { Methods } from './schema';

export type Screen = Methods['routes.screen']['result'];
export type Retired = Methods['sections.retired']['result'];
export type Names = Methods['sections.names']['result'];

/** What the page lists: the sections, the sections that left the list, or the names given to ground. */
export type SectionsViewKind = 'sections' | 'retired' | 'names';

export type SectionsView = {
  sort: string;
  /** Whether `sort` runs high to low. */
  descending: boolean;
  search: string;
  chips: Chip[];
  status: ListStatus;
  selected: string | null;
  /** The list in place of the sections. */
  view: SectionsViewKind;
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
  view: 'sections',
  recent: 0,
};

const wholeDays = (text: string | null) =>
  text !== null && /^[1-9][0-9]*$/.test(text) ? Number(text) : 0;

const VIEWS: readonly SectionsViewKind[] = ['retired', 'names'];

/** The view an address names; an unknown view is the sections list. */
const viewKindOf = (named: string | null): SectionsViewKind =>
  VIEWS.find((kind) => kind === named) ?? 'sections';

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
    view: viewKindOf(queryValue(route, 'view')),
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
  if (view.view !== 'sections') query.push(['view', view.view]);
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
      recentRecordMinOutings: view.recent > 0 ? recentRecordWindowOf().minOutings : 0,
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
  };
}

/** The days the insights page reads its recent records over. */
export const recentRecordWindow = () => recentRecordWindowOf().days;

/** The sections list narrowed to the window the insights page reads its recent records over. */
export function recentRecordsRoute(): Route {
  return routeOf({ ...OPENING, recent: recentRecordWindow() });
}

/** The sections list with the most lately ridden first, where a section's recent trend shows. */
export function recentlyRiddenRoute(): Route {
  return routeOf({ ...OPENING, sort: 'last', descending: true });
}

/** The activity page with its create panel open, the entry from the sections list. */
export const newSectionRoute = (activityId: string): Route => ({
  screen: 'activity',
  id: activityId,
  query: [['create', '1']],
});

/** A point on the map and the zoom it was asked at, as the activity page reads them from its address. */
export type NewSectionPoint = { at: [number, number]; zoom: number | null };

const COORDINATE_PLACES = 5;
const place = (value: number) => String(Number(value.toFixed(COORDINATE_PLACES)));

/**
 * The activity page with its create panel open and its map framed on a point, the entry from a
 * ride listed under a clicked point on the map. `at` is longitude then latitude.
 */
export const newSectionAtRoute = (
  activityId: string,
  at: readonly [number, number],
  zoom?: number
): Route => ({
  screen: 'activity',
  id: activityId,
  query: [
    ['create', '1'],
    ['at', `${place(at[0])},${place(at[1])}`],
    ...(zoom !== undefined && Number.isFinite(zoom)
      ? [['zoom', place(zoom)] as [string, string]]
      : []),
  ],
});

const finite = (text: string | undefined) =>
  text !== undefined && text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : null;

/** The point an address asks the map to frame, or null when `at` is not two coordinates on the globe. */
export function newSectionPoint(route: Route): NewSectionPoint | null {
  const parts = (queryValue(route, 'at') ?? '').split(',');
  if (parts.length !== 2) return null;
  const lng = finite(parts[0]);
  const lat = finite(parts[1]);
  if (lng === null || lat === null || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
  return { at: [lng, lat], zoom: finite(queryValue(route, 'zoom') ?? undefined) };
}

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

export type NameRow = {
  id: string;
  name: string;
  sport: string | null;
  /** The day it was given, `YYYY-MM-DD`. */
  date: string;
  /** The footprint the engine's encoded line holds, as the base64 text it sends. */
  footprint: string;
  /** The section showing the name now, with its name, or null while no section covers its ground. */
  section: { id: string; name: string | null } | null;
};

/** The names given to ground, each with the section now showing it, in the engine's order. */
export function namesRows(data: Names | null, screen: Pick<Screen, 'sections'> | null): NameRow[] {
  if (!data) return [];
  const names = new Map((screen?.sections ?? []).map((row) => [row.id, row.name]));
  return data.names.map((corridor) => ({
    id: corridor.intentId,
    name: corridor.name,
    sport: corridor.sportType,
    date: corridor.createdAt.slice(0, 10),
    footprint: corridor.encodedFootprint,
    section:
      corridor.sectionId === null
        ? null
        : { id: corridor.sectionId, name: names.get(corridor.sectionId) ?? null },
  }));
}
