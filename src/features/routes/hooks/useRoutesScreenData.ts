/**
 * Single-FFI hook for the Routes screen with pagination support.
 * Returns everything the screen needs (groups with polylines, sections with polylines,
 * counts, date range) from one Rust call instead of 50+.
 *
 * Supports infinite scroll: call loadMoreGroups/loadMoreSections to fetch the next page.
 * On engine refresh events, re-reads the rows already loaded in one read from the head, so a
 * list scrolled past its first page keeps its length; only a change of query resets to the first.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { runWhenIdle } from '@/shared/async/runWhenIdle';
import { useFocusEffect } from 'expo-router';
import { getEngine } from '@/shared/native/engine';
import { attemptEngineRead } from '@/shared/native/engineError';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useEngineSubscription } from './useEngine';
import type {
  RoutesScreenData,
  GroupWithPolyline,
  SectionWithPolyline,
  SectionHiddenFilters,
  RouteListFilters,
  FfiRetiredMapData,
} from 'veloqrs';
import { FfiGroupSort, FfiSectionSort, routes, sections } from 'veloqrs';
import type { LatLngShort } from '@/shared/geo/distance';
import {
  mergeHasMore,
  pageData,
  routesPageQuery,
  type RoutesPageKind,
} from '@/features/routes/lib/routesPageQuery';
import { followRoutesStatus } from '@/shared/native/routesStatusPoll';
import { reasonJobsKey, reasonMovesOnItsOwn } from '@/features/routes/lib/emptyReasonFollow';
import { NO_ROUTE_FILTERS } from '@/features/routes/lib/routesScreenQuery';

const DEFAULT_PAGE_SIZE = 50;

interface PaginatedRoutesData extends RoutesScreenData {
  /** Accumulated groups across all loaded pages */
  groups: GroupWithPolyline[];
  /** Accumulated sections across all loaded pages */
  sections: SectionWithPolyline[];
  /** Whether route groups need recomputation */
  groupsDirty: boolean;
}

/** A failed read is its own state, so a screen never takes it for an empty library. */
type RoutesScreenStatus = 'loading' | 'error' | 'loaded';

interface PageRead {
  data: PaginatedRoutesData | null;
  error: Error | null;
}

function asError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e));
}

interface UseRoutesScreenDataResult {
  data: PaginatedRoutesData | null;
  status: RoutesScreenStatus;
  /** The last read's failure, kept beside any earlier page so a screen can tell it apart from empty. */
  error: Error | null;
  /** Reads the first page again. */
  retry: () => void;
  loadMoreGroups: () => void;
  loadMoreSections: () => void;
  hasMoreGroups: boolean;
  hasMoreSections: boolean;
}

const NO_FILTERS: SectionHiddenFilters = {
  hideCustom: false,
  hideAuto: false,
  hideDisabled: false,
  hideUnaccepted: false,
  onlyUnaccepted: false,
  recentRecordDays: 0,
  recentRecordMinOutings: 0,
  onlyWellnessLinks: false,
  markWellnessLinks: false,
  trendFilter: 0,
};

/**
 * The head of the list, read with no accumulator behind it.
 *
 * The paging path in the hook appends each page onto refs, which a render must
 * not touch. At offset zero there is nothing to append to, so the first page can
 * be read while rendering and the refs catch up in an effect.
 *
 * Measured on the test handset with a standalone `aarch64-linux-android` engine binary
 * (no app build) against its own library (1105 activities, 91 groups, 63
 * sections): 0.89 ms warm, 1.44 ms on the first call after load, against a
 * 100 ms mount budget. `benches/routes_screen_read_cost.rs` is the bench.
 */
function readFirstPage(query: {
  groupLimit: number;
  sectionLimit: number;
  groupSort: FfiGroupSort;
  groupSearch: string;
  sectionSort: FfiSectionSort;
  sectionSearch: string;
  sectionFilters: SectionHiddenFilters;
  routeFilters: RouteListFilters;
  groupSportType?: string | undefined;
  sectionSportType?: string | undefined;
  userLat: number;
  userLng: number;
}): PageRead {
  try {
    const engine = getEngine();
    if (!engine) return { data: null, error: null };

    const result = routes.getRoutesScreenData({
      groupLimit: query.groupLimit,
      groupOffset: 0,
      sectionLimit: query.sectionLimit,
      sectionOffset: 0,
      minGroupActivityCount: 2,
      groupSort: query.groupSort,
      groupSearch: query.groupSearch,
      sectionSort: query.sectionSort,
      sectionSearch: query.sectionSearch,
      sectionFilters: query.sectionFilters,
      routeFilters: query.routeFilters,
      ...(query.groupSportType !== undefined && { groupSportType: query.groupSportType }),
      ...(query.sectionSportType !== undefined && { sectionSportType: query.sectionSportType }),
      userLat: query.userLat,
      userLng: query.userLng,
    });
    if (!result) return { data: null, error: null };

    const data: PaginatedRoutesData = pageData(result, {
      groups: result.groups,
      sections: result.sections,
      hasMoreGroups: result.hasMoreGroups,
      hasMoreSections: result.hasMoreSections,
    });
    return { data, error: null };
  } catch (e) {
    return { data: null, error: asError(e) };
  }
}

export function useRoutesScreenData(opts?: {
  groupLimit?: number;
  sectionLimit?: number;
  groupSort?: FfiGroupSort;
  groupSearch?: string;
  sectionSort?: FfiSectionSort;
  sectionSearch?: string;
  sectionFilters?: SectionHiddenFilters;
  routeFilters?: RouteListFilters;
  groupSportType?: string | undefined;
  sectionSportType?: string | undefined;
  userLocation?: LatLngShort | null;
}): UseRoutesScreenDataResult {
  const groupLimit = opts?.groupLimit ?? DEFAULT_PAGE_SIZE;
  const sectionLimit = opts?.sectionLimit ?? DEFAULT_PAGE_SIZE;
  const groupSort = opts?.groupSort ?? FfiGroupSort.Activities;
  const groupSearch = opts?.groupSearch ?? '';
  const sectionSort = opts?.sectionSort ?? FfiSectionSort.Visits;
  const sectionSearch = opts?.sectionSearch ?? '';
  const sectionFilters = opts?.sectionFilters ?? NO_FILTERS;
  const routeFilters = opts?.routeFilters ?? NO_ROUTE_FILTERS;
  const groupSportType = opts?.groupSportType;
  const sectionSportType = opts?.sectionSportType;
  const userLat = opts?.userLocation?.lat ?? Number.NaN;
  const userLng = opts?.userLocation?.lng ?? Number.NaN;

  // Subscribe to engine events - triggers re-render when data changes
  const trigger = useEngineSubscription(['groups', 'sections', 'activities']);

  // Re-query on screen focus - handles missed notifications during enableFreeze.
  // When the Routes tab is frozen, React state updates from engine notifications
  // are dropped. dirtyRef tracks whether the engine trigger advanced while frozen;
  // useFocusEffect only bumps focusTrigger when there is actually new data.
  const [focusTrigger, setFocusTrigger] = useState(0);
  const dirtyRef = useRef(false);
  const lastSeenTriggerRef = useRef(trigger);
  useEffect(() => {
    if (trigger !== lastSeenTriggerRef.current) {
      dirtyRef.current = true;
      lastSeenTriggerRef.current = trigger;
    }
  }, [trigger]);
  useFocusEffect(
    useCallback(() => {
      if (dirtyRef.current) {
        dirtyRef.current = false;
        setFocusTrigger((t) => t + 1);
      }
    }, [])
  );

  const [retryTick, setRetryTick] = useState(0);
  const [jobTick, setJobTick] = useState(0);

  // Track pagination offsets
  const [groupOffset, setGroupOffset] = useState(0);
  const [sectionOffset, setSectionOffset] = useState(0);

  // Accumulated data across pages
  const groupsRef = useRef<GroupWithPolyline[]>([]);
  const sectionsRef = useRef<SectionWithPolyline[]>([]);
  const hasMoreGroupsRef = useRef(false);
  const hasMoreSectionsRef = useRef(false);

  // Loading guards - prevent onEndReached from firing multiple times between renders
  const isLoadingGroupsRef = useRef(false);
  const isLoadingSectionsRef = useRef(false);

  // The trigger value a landed read answered, and the query that last reset the refs.
  const answeredTriggerRef = useRef(trigger);
  const lastQueryConfigRef = useRef('');

  // Track last successful result for error recovery
  const lastResultRef = useRef<PaginatedRoutesData | null>(null);

  // Combined trigger - engine events, tab focus, or a job an empty list names moving
  const combinedTrigger = trigger + focusTrigger + jobTick;

  // Every part of the query that changes what a page holds resets the paging,
  // because an accumulated page taken under a different order or search is
  // not the head of this one. The trigger is not part of it: a move of the
  // trigger alone re-reads the rows already loaded and resets nothing.
  const queryConfig = [
    groupLimit,
    sectionLimit,
    groupSort,
    groupSearch,
    sectionSort,
    sectionSearch,
    JSON.stringify(sectionFilters),
    JSON.stringify(routeFilters),
    groupSportType ?? '',
    sectionSportType ?? '',
    Number.isFinite(userLat) ? userLat.toFixed(6) : 'nan',
    Number.isFinite(userLng) ? userLng.toFixed(6) : 'nan',
  ].join(':');

  // Reset pagination when the query changes
  useEffect(() => {
    if (queryConfig !== lastQueryConfigRef.current) {
      lastQueryConfigRef.current = queryConfig;
      groupsRef.current = [];
      sectionsRef.current = [];
      // Whether a list has more is the head read's answer, so a load-more waits
      // for that read rather than paging an empty list from the last page's answer.
      hasMoreGroupsRef.current = false;
      hasMoreSectionsRef.current = false;
      isLoadingGroupsRef.current = false;
      isLoadingSectionsRef.current = false;
      setGroupOffset(0);
      setSectionOffset(0);
    }
  }, [queryConfig]);

  // Compute data from engine, accumulating the page onto the ones before it. Runs
  // when the thread is idle for every page after the first, which arrives while
  // the list is on screen and scrolling.
  const computeData = useCallback((): PageRead => {
    try {
      const engine = getEngine();
      if (!engine) return { data: lastResultRef.current, error: null };

      // A load-more raises its list's guard, so a read with one guard up pages
      // that list alone; the head, a reset or both at once reads both.
      // A trigger no read has answered yet re-reads the head with each limit set to the
      // rows already loaded, plus the page a load-more has raised and not yet read, so a
      // list keeps its length and a load-more that overtakes the re-read is not lost.
      const refresh = combinedTrigger !== answeredTriggerRef.current;
      const kind: RoutesPageKind = refresh
        ? 'both'
        : isLoadingGroupsRef.current === isLoadingSectionsRef.current
          ? 'both'
          : isLoadingGroupsRef.current
            ? 'groups'
            : 'sections';
      const paging = refresh
        ? {
            groupOffset: 0,
            sectionOffset: 0,
            groupLimit: Math.max(
              groupLimit,
              groupsRef.current.length,
              isLoadingGroupsRef.current ? groupOffset + groupLimit : 0
            ),
            sectionLimit: Math.max(
              sectionLimit,
              sectionsRef.current.length,
              isLoadingSectionsRef.current ? sectionOffset + sectionLimit : 0
            ),
          }
        : { groupOffset, groupLimit, sectionOffset, sectionLimit };
      const result = routes.getRoutesScreenData({
        ...routesPageQuery(kind, paging),
        minGroupActivityCount: 2,
        groupSort,
        groupSearch,
        sectionSort,
        sectionSearch,
        sectionFilters,
        routeFilters,
        ...(groupSportType !== undefined && { groupSportType }),
        ...(sectionSportType !== undefined && { sectionSportType }),
        userLat,
        userLng,
      });
      if (!result) return { data: lastResultRef.current, error: null };

      // Accumulate the list that was read; the other one was asked for no rows.
      if (kind === 'sections') {
        // Groups unchanged.
      } else if (refresh || groupOffset === 0) {
        groupsRef.current = result.groups;
      } else {
        const existingGroupIds = new Set(groupsRef.current.map((g) => g.groupId));
        for (const g of result.groups) {
          if (!existingGroupIds.has(g.groupId)) {
            groupsRef.current.push(g);
          }
        }
      }

      if (kind === 'groups') {
        // Sections unchanged.
      } else if (refresh || sectionOffset === 0) {
        sectionsRef.current = result.sections;
      } else {
        const existingSectionIds = new Set(sectionsRef.current.map((s) => s.id));
        for (const s of result.sections) {
          if (!existingSectionIds.has(s.id)) {
            sectionsRef.current.push(s);
          }
        }
      }

      const hasMore = mergeHasMore(kind, result, {
        hasMoreGroups: hasMoreGroupsRef.current,
        hasMoreSections: hasMoreSectionsRef.current,
      });
      hasMoreGroupsRef.current = hasMore.hasMoreGroups;
      hasMoreSectionsRef.current = hasMore.hasMoreSections;

      const isHead = refresh || (groupOffset === 0 && sectionOffset === 0);
      const data: PaginatedRoutesData = pageData(
        result,
        {
          groups: [...groupsRef.current],
          sections: [...sectionsRef.current],
          hasMoreGroups: hasMore.hasMoreGroups,
          hasMoreSections: hasMore.hasMoreSections,
        },
        isHead ? undefined : (lastResultRef.current ?? undefined)
      );

      lastResultRef.current = data;
      // A read that carries the engine's current trigger answers the announcement, so
      // the next focus has nothing owed to re-read.
      answeredTriggerRef.current = combinedTrigger;
      if (trigger === lastSeenTriggerRef.current) dirtyRef.current = false;
      return { data, error: null };
    } catch (e) {
      // On error, stop pagination to prevent infinite loops
      hasMoreGroupsRef.current = false;
      hasMoreSectionsRef.current = false;
      return { data: lastResultRef.current, error: asError(e) };
    } finally {
      // Always clear loading guards so next page can be requested
      isLoadingGroupsRef.current = false;
      isLoadingSectionsRef.current = false;
    }
  }, [
    combinedTrigger,
    trigger,
    groupOffset,
    sectionOffset,
    groupLimit,
    sectionLimit,
    groupSort,
    groupSearch,
    sectionSort,
    sectionSearch,
    sectionFilters,
    routeFilters,
    groupSportType,
    sectionSportType,
    userLat,
    userLng,
  ]);

  // What a read was asked: the query, its paging and the retry it answers. The
  // read effect skips a read whose key the current page already answers, which
  // is the mount after the first page read while rendering. The key goes on the
  // page when the read runs rather than when it is scheduled, so a cancelled
  // read is not taken for a finished one.
  const readKey = `${queryConfig}|${combinedTrigger}|${groupOffset}|${sectionOffset}|${retryTick}`;

  // The first page is read while rendering, so frame one already has it rather
  // than a skeleton the list used to fill from a summary read of its own. It
  // takes no accumulator with it: at offset zero the page IS the accumulation,
  // and a render that touches a ref is a render that can be discarded.
  const [read, setRead] = useState<PageRead & { answers: string | null }>(() => {
    const first = readFirstPage({
      groupLimit,
      sectionLimit,
      groupSort,
      groupSearch,
      sectionSort,
      sectionSearch,
      sectionFilters,
      routeFilters,
      groupSportType,
      sectionSportType,
      userLat,
      userLng,
    });
    // A page that landed answers the read the mount would otherwise repeat; a
    // failed or engine-less one is read again once idle.
    return { ...first, answers: first.data ? readKey : null };
  });

  // The accumulators catch up to that page once, off the render path, so the
  // next page appends to it rather than replacing it.
  const { data, error } = read;
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !data) return;
    seeded.current = true;
    groupsRef.current = [...data.groups];
    sectionsRef.current = [...data.sections];
    hasMoreGroupsRef.current = data.hasMoreGroups;
    hasMoreSectionsRef.current = data.hasMoreSections;
    lastResultRef.current = data;
  }, [data]);

  const answered = read.answers === readKey;
  useEffect(
    () =>
      answered ? undefined : runWhenIdle(() => setRead({ ...computeData(), answers: readKey })),
    [answered, readKey, computeData]
  );

  // A running, held or owed detect moves with no announcement, so while a list
  // says one of them, or a regroup is held behind one, the page is read again
  // each time the jobs it names move.
  const followsJobs =
    reasonMovesOnItsOwn(data?.groupEmptyReason) ||
    reasonMovesOnItsOwn(data?.sectionEmptyReason) ||
    data?.groupsHold !== undefined;
  useEffect(() => {
    if (!followsJobs) return undefined;
    let last: string | null = null;
    return followRoutesStatus((status) => {
      const key = reasonJobsKey(status);
      if (last !== null && key !== last) setJobTick((t) => t + 1);
      last = key;
    });
  }, [followsJobs]);

  const retry = useCallback(() => {
    groupsRef.current = [];
    sectionsRef.current = [];
    hasMoreGroupsRef.current = false;
    hasMoreSectionsRef.current = false;
    isLoadingGroupsRef.current = false;
    isLoadingSectionsRef.current = false;
    setGroupOffset(0);
    setSectionOffset(0);
    setRetryTick((t) => t + 1);
  }, []);

  const loadMoreGroups = useCallback(() => {
    if (hasMoreGroupsRef.current && !isLoadingGroupsRef.current) {
      isLoadingGroupsRef.current = true;
      setGroupOffset((prev) => prev + groupLimit);
    }
  }, [groupLimit]);

  const loadMoreSections = useCallback(() => {
    if (hasMoreSectionsRef.current && !isLoadingSectionsRef.current) {
      isLoadingSectionsRef.current = true;
      setSectionOffset((prev) => prev + sectionLimit);
    }
  }, [sectionLimit]);

  return {
    data,
    status: data ? 'loaded' : error ? 'error' : 'loading',
    error,
    retry,
    loadMoreGroups,
    loadMoreSections,
    hasMoreGroups: data?.hasMoreGroups ?? false,
    hasMoreSections: data?.hasMoreSections ?? false,
  };
}

/**
 * How many sections the ledger retired, for the entry points to the retired screen: the Sections
 * list, detection settings and the change card. The engine counts it in SQL, the same figure the
 * routes screen read carries as `ledgerRetiredCount`, so no entry point builds the retired list.
 *
 * The retired screen decodes every retired section with its versions, which is too heavy to call
 * from a settings row to learn whether to draw a link. Zero while the engine is not open, and zero
 * when the read cannot answer, so an entry point is then absent rather than offered.
 */
export function useRetiredSectionCount(): number {
  return useRetiredCounts().ledger;
}

/**
 * How many of the ledger's retired sections the cutover or a record restore archived, which is
 * what the feed's sections-changed card gates on. A section a later detect dissolved is retired
 * but archived nothing, so it is in the ledger count and not in this one. Read beside the ledger
 * count from the same engine read.
 */
export function useArchivedRetiredCount(): number {
  return useRetiredCounts().archived;
}

/** What `useRetiredMapData` answers: the record, or why there is none. */
interface RetiredMapRead {
  /** Null while the engine is closed or when the read failed. */
  data: FfiRetiredMapData | null;
  /** Set when the read threw, so a caller that must not show a failure as empty can raise it. */
  failure: { error: unknown } | null;
}

/**
 * Everything the old-versus-new sections map draws, in one read: the retired sections with their
 * lines, every catalogue row and the pairs between them. The retired list reads the same record,
 * so the list and the map cannot disagree about which sections left.
 */
export function useRetiredMapData(): RetiredMapRead {
  // While ground pairs are owed, the engine works them out on a thread of its own and announces
  // nothing when it stops, so the read is taken again each time the status says it has stopped.
  const [levelTick, setLevelTick] = useState(0);
  const readRetired = useEngineRead(['sections', 'detectionApplied'], [levelTick]);
  const read = useMemo((): RetiredMapRead => {
    const result = attemptEngineRead(() => readRetired(() => sections.getRetiredMapData()));
    if (!result.ok) return { data: null, failure: { error: result.error } };
    return { data: result.value ?? null, failure: null };
  }, [readRetired]);

  const pending = read.data?.pairsPending === true;
  useEffect(() => {
    if (!pending) return undefined;
    let wasRunning: boolean | null = null;
    return followRoutesStatus((status) => {
      if (!status) return;
      const running = status.retiredPairsRunning;
      // The first idle tick covers a worker that finished before the follow began; after that
      // only a stop is a reason to look again, so a worker that cannot run is not asked forever.
      if (!running && wasRunning !== false) setLevelTick((t) => t + 1);
      wasRunning = running;
    });
  }, [pending]);

  return read;
}

function useRetiredCounts(): RetiredCounts {
  const readRoutes = useEngineRead(['sections', 'detectionApplied', 'cutoverSettled']);
  return useMemo(() => readRoutes(() => retiredCounts()) ?? NO_RETIRED, [readRoutes]);
}

interface RetiredCounts {
  ledger: number;
  archived: number;
}

const NO_RETIRED: RetiredCounts = { ledger: 0, archived: 0 };

function retiredCounts(): RetiredCounts {
  const result = attemptEngineRead(() => routes.getRetiredCounts());
  if (!result.ok) {
    console.warn('[Routes] Could not read the retired section count:', result.error);
    return NO_RETIRED;
  }
  return result.value ?? NO_RETIRED;
}
