/**
 * The routes screen's own state, as the query the engine answers.
 *
 * The sort, the search term and the four hide flags belong to Rust. Applied
 * after the page they order and count fifty rows and call that the library. A
 * sort replaces the nearest-first order rather than refining it, so `nearby` is
 * itself one of the modes here.
 */
import { FfiGroupSort, FfiSectionSort, type SectionHiddenFilters } from 'veloqrs';

/** The orders the sections list offers. `nearby` is ranked in Rust. */
export type SectionsSortOption = 'signature' | 'visits' | 'recent' | 'distance' | 'name' | 'nearby';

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
}

export const DEFAULT_SECTION_HIDE_FLAGS: SectionHideFlags = {
  custom: false,
  auto: false,
  disabled: true,
  unaccepted: false,
  wellnessLinks: false,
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
    default:
      return FfiSectionSort.Visits;
  }
}

/**
 * The engine's filters for the flags. The wellness narrowing and the row marks
 * are asked for only while the correlation card shows, so a library without it
 * keeps the list read as it was.
 */
export function sectionFiltersFor(
  hidden: SectionHideFlags,
  wellnessShown = false
): SectionHiddenFilters {
  return {
    hideCustom: hidden.custom,
    hideAuto: hidden.auto,
    hideDisabled: hidden.disabled,
    hideUnaccepted: hidden.unaccepted,
    onlyUnaccepted: false,
    recentRecordDays: 0,
    recentRecordMinOutings: 0,
    onlyWellnessLinks: wellnessShown && hidden.wellnessLinks,
    markWellnessLinks: wellnessShown,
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
