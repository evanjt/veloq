import type { GroupWithPolyline, RoutesScreenData, SectionWithPolyline } from 'veloqrs';

/**
 * Which list a routes screen read pages. The first page, and a load-more of
 * each list before either lands, read both; a single load-more reads the next
 * page of one list and none of the other, which the screen already holds.
 */
export type RoutesPageKind = 'both' | 'groups' | 'sections';

interface RoutesPaging {
  groupOffset: number;
  sectionOffset: number;
  groupLimit: number;
  sectionLimit: number;
}

interface RoutesHasMore {
  hasMoreGroups: boolean;
  hasMoreSections: boolean;
}

/**
 * The paging half of a routes screen read. The list not being paged is asked
 * for no rows, since a page of it would be read with its polylines and thrown
 * away by the accumulator.
 */
export function routesPageQuery(kind: RoutesPageKind, paging: RoutesPaging): RoutesPaging {
  if (kind === 'groups') {
    return {
      groupOffset: paging.groupOffset,
      groupLimit: paging.groupLimit,
      sectionOffset: 0,
      sectionLimit: 0,
    };
  }
  if (kind === 'sections') {
    return {
      groupOffset: 0,
      groupLimit: 0,
      sectionOffset: paging.sectionOffset,
      sectionLimit: paging.sectionLimit,
    };
  }
  return { ...paging };
}

/**
 * Whether each list has another page after a read. A list read with no rows
 * keeps what its own last read said: the engine counts more whenever the
 * filtered total exceeds the offset plus the page, which an empty page at
 * offset zero always does, so taking its answer would page a finished list
 * for ever.
 */
export function mergeHasMore(
  kind: RoutesPageKind,
  read: RoutesHasMore,
  previous: RoutesHasMore
): RoutesHasMore {
  return {
    hasMoreGroups: kind === 'sections' ? previous.hasMoreGroups : read.hasMoreGroups,
    hasMoreSections: kind === 'groups' ? previous.hasMoreSections : read.hasMoreSections,
  };
}

/** The lists a page accumulated to, and whether each has more after it. */
interface RoutesPageLists {
  groups: GroupWithPolyline[];
  sections: SectionWithPolyline[];
  hasMoreGroups: boolean;
  hasMoreSections: boolean;
}

/**
 * The screen's data for one read. Every field of the engine result carries
 * through, so a field added to the result reaches the screen without a second
 * list to keep in step. The accumulated lists and their paging replace the
 * read's own. The engine works out the ranges the route filters are drawn over
 * on the head read only, so a read of a later page takes them from `head`, the
 * data the head read gave.
 */
export function pageData(
  result: RoutesScreenData,
  lists: RoutesPageLists,
  head?: RoutesScreenData
): RoutesScreenData {
  return {
    ...result,
    ...(head && {
      routeLengthMinM: head.routeLengthMinM,
      routeLengthMaxM: head.routeLengthMaxM,
      routeUsualTimeMinS: head.routeUsualTimeMinS,
      routeUsualTimeMaxS: head.routeUsualTimeMaxS,
      routeClimbPerKmMin: head.routeClimbPerKmMin,
      routeClimbPerKmMax: head.routeClimbPerKmMax,
      routeSportFamilies: head.routeSportFamilies,
    }),
    groups: lists.groups,
    sections: lists.sections,
    hasMoreGroups: lists.hasMoreGroups,
    hasMoreSections: lists.hasMoreSections,
    groupsDirty: result.groupsDirty ?? false,
  };
}
