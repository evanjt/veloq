/**
 * The routes screen's own state, as the query the engine answers.
 *
 * The sort, the search term and the four hide flags belong to Rust. Applied
 * after the page they order and count fifty rows and call that the library. A
 * sort replaces the nearest-first order rather than refining it, so `nearby` is
 * itself one of the modes here.
 */
import { formatTimeSince } from '@/shared/format/format';
import { i18n } from '@/i18n';
import {
  FfiGroupSort,
  FfiSectionKind,
  FfiSectionSort,
  type RouteListFilters,
  type SectionHiddenFilters,
} from 'veloqrs';

/** The routes list narrowed by nothing: every range open, every month and sport family. */
export const NO_ROUTE_FILTERS: RouteListFilters = { months: [], sportFamilies: [] };

/** An inclusive range with either end open. */
export interface Range {
  min?: number;
  max?: number;
}

/**
 * The narrowing controls the Sections and Routes panels share. Every field's
 * empty value means the control is off; each one is sent to the engine, which
 * narrows the whole library before a page is cut.
 */
export interface Narrowing {
  /** Kilometres from the athlete's position to where the row starts. */
  withinKm?: number;
  /** Sections only: 1 the ones getting faster, -1 the ones getting slower, 0 either. */
  trend: -1 | 0 | 1;
  /** The row's length, in metres. */
  lengthM: Range;
  /** Routes only: the usual time, in seconds. */
  usualTimeS: Range;
  /** Routes only: months of the year, 1 to 12, in any year. */
  months: number[];
  /** Sections only: most days since the section was last done. */
  lastDoneDays?: number;
  /** Total climb, in metres: the figure a section row prints, a route's representative. */
  climbM: Range;
  /** Sections only: average grade in per cent, signed, below 0 a descent. */
  gradePercent: Range;
  /** Sections only: keep climbs or descents, absent for every section. */
  kind?: 'climb' | 'descent';
  /** Routes only: metres climbed per kilometre. */
  climbPerKm: Range;
}

export const NO_NARROWING: Narrowing = {
  trend: 0,
  lengthM: {},
  usualTimeS: {},
  months: [],
  climbM: {},
  gradePercent: {},
  climbPerKm: {},
};

/** The nearness steps the panel offers, in kilometres. */
export const WITHIN_KM_STEPS = [5, 10, 25, 50] as const;

export type NarrowingKey =
  'within' | 'trend' | 'kind' | 'length' | 'usualTime' | 'months' | 'lastDone' | 'climb';

const OFFERED: Record<'sections' | 'routes', readonly NarrowingKey[]> = {
  sections: ['within', 'trend', 'kind', 'length', 'climb', 'lastDone'],
  routes: ['within', 'length', 'climb', 'usualTime', 'months'],
};

/** The climb measures each list offers: the control is set when any of them is. */
const CLIMB_MEASURES: Record<
  'sections' | 'routes',
  readonly ('climbM' | 'gradePercent' | 'climbPerKm')[]
> = {
  sections: ['climbM', 'gradePercent'],
  routes: ['climbM', 'climbPerKm'],
};

function rangeSet(range: Range): boolean {
  return range.min !== undefined || range.max !== undefined;
}

function isSet(n: Narrowing, key: NarrowingKey, list: 'sections' | 'routes'): boolean {
  switch (key) {
    case 'climb':
      return CLIMB_MEASURES[list].some((measure) => rangeSet(n[measure]));
    case 'within':
      return n.withinKm !== undefined;
    case 'trend':
      return n.trend !== 0;
    case 'kind':
      return n.kind !== undefined;
    case 'length':
      return rangeSet(n.lengthM);
    case 'usualTime':
      return rangeSet(n.usualTimeS);
    case 'months':
      return n.months.length > 0;
    default:
      return n.lastDoneDays !== undefined;
  }
}

/** The controls that are set and that the list offers, in the order the panel lists them. */
export function narrowingChips(n: Narrowing, list: 'sections' | 'routes'): NarrowingKey[] {
  return OFFERED[list].filter((key) => isSet(n, key, list));
}

/** The narrowing with one control turned off and every other left as it was. */
export function removeNarrowing(n: Narrowing, key: NarrowingKey): Narrowing {
  switch (key) {
    case 'within': {
      const { withinKm: _off, ...rest } = n;
      return rest;
    }
    case 'trend':
      return { ...n, trend: 0 };
    case 'kind': {
      const { kind: _off, ...rest } = n;
      return rest;
    }
    case 'length':
      return { ...n, lengthM: {} };
    case 'usualTime':
      return { ...n, usualTimeS: {} };
    case 'climb':
      return { ...n, climbM: {}, gradePercent: {}, climbPerKm: {} };
    case 'months':
      return { ...n, months: [] };
    default: {
      const { lastDoneDays: _off, ...rest } = n;
      return rest;
    }
  }
}

/**
 * The order after Within is set: Nearby, unless the athlete has picked an order
 * since. Setting any other filter leaves the order alone.
 */
export function narrowingSortAfterWithin<S extends string>(
  sort: S,
  pickedSince: boolean
): S | 'nearby' {
  return pickedSince ? sort : 'nearby';
}

const METRES_PER_KM = 1000;

/** The climb bands offered, in metres: fixed, since the engine reports no bounds for them. */
export const CLIMB_BANDS: readonly Range[] = [
  { max: 50 },
  { min: 50, max: 200 },
  { min: 200, max: 500 },
  { min: 500 },
];

/** The average grade bands offered, in per cent, signed: the left ones are descents. */
export const GRADE_BANDS: readonly Range[] = [
  { max: -3 },
  { min: -3, max: 3 },
  { min: 3, max: 6 },
  { min: 6 },
];

export type ClimbMeasure = 'climbM' | 'gradePercent' | 'climbPerKm';

/** The bounds the engine reports for climb per kilometre over the routes. */
export interface ClimbPerKmBounds {
  climbPerKmMin?: number | undefined;
  climbPerKmMax?: number | undefined;
}

/** The most bands a range control offers. */
const MAX_BANDS = 5;

/**
 * Contiguous ranges that cover the library's own bounds, with round edges, for a
 * range control with no free entry. The first has no least and the last no
 * most, so a value past the bounds read earlier still falls in one. Empty when
 * the bounds are missing or equal, since no choice narrows anything.
 */
export function narrowingBands(min: number | undefined, max: number | undefined): Range[] {
  if (min === undefined || max === undefined || !(max > min)) return [];
  const raw = (max - min) / MAX_BANDS;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((candidate) => candidate >= raw) ?? raw;
  const first = Math.floor(min / step) * step;
  const edges: number[] = [];
  for (let edge = first + step; edge < max; edge += step) edges.push(edge);
  if (edges.length === 0) return [];
  return [
    { max: edges[0] },
    ...edges.slice(1).map((edge, i) => ({ min: edges[i], max: edge })),
    { min: edges[edges.length - 1] },
  ];
}

/**
 * The bands the Climb chip offers for a measure. Climb per kilometre is drawn
 * over the engine's bounds, so a change to how the engine reads it reaches the
 * list. The other two stay fixed, since the engine reports no bounds for them.
 */
export function climbBandsFor(measure: ClimbMeasure, bounds: ClimbPerKmBounds): readonly Range[] {
  if (measure === 'climbM') return CLIMB_BANDS;
  if (measure === 'gradePercent') return GRADE_BANDS;
  return narrowingBands(bounds.climbPerKmMin, bounds.climbPerKmMax);
}

function rangeFields(range: Range, min: string, max: string): Record<string, number> {
  return {
    ...(range.min !== undefined && { [min]: range.min }),
    ...(range.max !== undefined && { [max]: range.max }),
  };
}

/** The routes query's filters for the controls. Absent fields leave a control off. */
export function routeFiltersFor(n: Narrowing): RouteListFilters {
  return {
    ...(n.withinKm !== undefined && { maxAwayM: n.withinKm * METRES_PER_KM }),
    ...rangeFields(n.lengthM, 'minLengthM', 'maxLengthM'),
    ...rangeFields(n.usualTimeS, 'minUsualTimeS', 'maxUsualTimeS'),
    ...rangeFields(n.climbM, 'minClimbM', 'maxClimbM'),
    ...rangeFields(n.climbPerKm, 'minClimbPerKm', 'maxClimbPerKm'),
    months: [...n.months],
    sportFamilies: [],
  };
}

/** The orders the sections list offers. `nearby` is ranked in Rust. */
export type SectionsSortOption =
  'signature' | 'visits' | 'recent' | 'distance' | 'name' | 'nearby' | 'gain' | 'grade';

/** The orders the routes list offers. `nearby` needs a user location. */
export type RoutesSortOption = 'activities' | 'distance' | 'name' | 'nearby';

/** Which kinds of section the list is hiding, as the filter bar holds them. */
export interface SectionHideFlags {
  custom: boolean;
  auto: boolean;
  disabled: boolean;
  unaccepted: boolean;
  /** Narrows the list to the sections whose wellness card can say something. */
  wellnessLinks: boolean;
  /** Narrows the list to the sections holding a record set inside the insights window. */
  recentRecords: boolean;
}

export const DEFAULT_SECTION_HIDE_FLAGS: SectionHideFlags = {
  custom: false,
  auto: false,
  disabled: true,
  unaccepted: false,
  wellnessLinks: false,
  recentRecords: false,
};

/** Whether the flags hide a kind of section the default shows, which narrows the list. */
export function hidesBeyondDefault(hidden: SectionHideFlags): boolean {
  return (Object.keys(DEFAULT_SECTION_HIDE_FLAGS) as (keyof SectionHideFlags)[]).some(
    (kind) => hidden[kind] && !DEFAULT_SECTION_HIDE_FLAGS[kind]
  );
}

/** How many kinds the flags show or hide differently from the default, the filters the athlete set. */
export function changedFromDefault(hidden: SectionHideFlags): number {
  return (Object.keys(DEFAULT_SECTION_HIDE_FLAGS) as (keyof SectionHideFlags)[]).filter(
    (kind) => hidden[kind] !== DEFAULT_SECTION_HIDE_FLAGS[kind]
  ).length;
}

export function groupSortFor(option: RoutesSortOption): FfiGroupSort {
  switch (option) {
    case 'nearby':
      return FfiGroupSort.Nearby;
    case 'distance':
      return FfiGroupSort.Distance;
    case 'name':
      return FfiGroupSort.Name;
    default:
      return FfiGroupSort.Activities;
  }
}

export function sectionSortFor(option: SectionsSortOption): FfiSectionSort {
  switch (option) {
    case 'nearby':
      return FfiSectionSort.Nearby;
    case 'signature':
      return FfiSectionSort.Signature;
    case 'distance':
      return FfiSectionSort.Distance;
    case 'name':
      return FfiSectionSort.Name;
    case 'recent':
      return FfiSectionSort.Last;
    case 'gain':
      return FfiSectionSort.Gain;
    case 'grade':
      return FfiSectionSort.Grade;
    default:
      return FfiSectionSort.Visits;
  }
}

/** The window the Insights count of recent records is taken over, which the list must share. */
export interface RecentRecordWindow {
  days: number;
  minOutings: number;
}

/**
 * The engine's filters for the flags. The wellness narrowing and the row marks
 * are asked for only while the correlation card shows, so a library without it
 * keeps the list read as it was. The recent record filter carries the window
 * Insights counts over, so the count and the list judge a record alike.
 */
export function sectionFiltersFor(
  hidden: SectionHideFlags,
  wellnessShown = false,
  recentWindow?: RecentRecordWindow,
  narrowing: Narrowing = NO_NARROWING
): SectionHiddenFilters {
  const recent = hidden.recentRecords && recentWindow !== undefined;
  return {
    hideCustom: hidden.custom,
    hideAuto: hidden.auto,
    hideDisabled: hidden.disabled,
    hideUnaccepted: hidden.unaccepted,
    onlyUnaccepted: false,
    recentRecordDays: recent ? recentWindow.days : 0,
    recentRecordMinOutings: recent ? recentWindow.minOutings : 0,
    onlyWellnessLinks: wellnessShown && hidden.wellnessLinks,
    markWellnessLinks: wellnessShown,
    trendFilter: narrowing.trend,
    ...(narrowing.withinKm !== undefined && { maxAwayM: narrowing.withinKm * METRES_PER_KM }),
    ...rangeFields(narrowing.lengthM, 'minLengthM', 'maxLengthM'),
    ...rangeFields(narrowing.climbM, 'minClimbM', 'maxClimbM'),
    ...rangeFields(narrowing.gradePercent, 'minGradePercent', 'maxGradePercent'),
    ...(narrowing.kind !== undefined && {
      kind: narrowing.kind === 'climb' ? FfiSectionKind.Climb : FfiSectionKind.Descent,
    }),
    ...(narrowing.lastDoneDays !== undefined && { maxDaysSinceLast: narrowing.lastDoneDays }),
  };
}

interface SectionCounts {
  total: number;
  shown: number;
  custom: number;
}

/**
 * The engine counts the catalogue, narrows it to the chosen sport and counts
 * the custom sections of what is left, so the header and the Custom chip read
 * those counts as they are.
 */
export function sectionCountsOf(
  page:
    { sectionCount: number; filteredSectionCount?: number; customCount: number } | null | undefined
): SectionCounts {
  const total = page?.sectionCount ?? 0;
  return { total, shown: page?.filteredSectionCount ?? total, custom: page?.customCount ?? 0 };
}

/**
 * The distance a row draws from the athlete, in metres. Only the Nearby order
 * ranks by it, so under any other order the figure beside the length would be
 * unexplained. Null when there is none to draw.
 */
export function rowProximity(
  sort: SectionsSortOption | RoutesSortOption,
  distanceM: number | null | undefined
): number | null {
  if (sort !== 'nearby') return null;
  return distanceM != null && Number.isFinite(distanceM) ? distanceM : null;
}

/**
 * The Nearby option's label. With a position held it carries how long ago the
 * fix was taken, so an order made from a fix in another city does not read as
 * nearby. Without one it is the plain label.
 */
export function nearbyOptionLabel(positionAt: number | null | undefined): string {
  const label = i18n.t('routes.sortNearby');
  if (positionAt == null) return label;
  return i18n.t('routes.sortNearbyAged', {
    label,
    age: formatTimeSince(positionAt / 1000, Date.now()),
  });
}
