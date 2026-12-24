/** Map activities and filter counts from one Rust screen read. */
import { useCallback, useMemo, useState } from 'react';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { ActivityBoundsItem } from '@/types';
import { maps, MapDistanceBand } from 'veloqrs';
import type { FfiMapEmptyReason, FfiMapFilter, FfiMapUnmapped, FfiRouteLineLayer } from 'veloqrs';
import type { RouteLineLayerInput } from '@/features/maps/lib/routeLineCollection';
import { createLayerHold } from '@/features/maps/lib/mapLayerHold';
import { createSectionLineCache, type MapSection } from '@/features/maps/lib/sectionLineCollection';
import { fromEngineSportFamily, toEngineSportFamily } from '@/shared/activity/engineSportFamily';
import { fromEngineOpeningFrame, type OpeningFrame } from '@/features/maps/lib/openingFrame';
import type { SportFamily } from '@/shared/activity/sportCategories';
import type { NumericRange } from '@/features/activity';

const NO_UNMAPPED: FfiMapUnmapped = { withoutGps: 0, downloading: 0 };

export type { MapSection } from '@/features/maps/lib/sectionLineCollection';

/** A route-line layer that carries its lines rather than leaving them with the caller. */
function carriesRoutes(layer: FfiRouteLineLayer): layer is FfiRouteLineLayer & RouteLineLayerInput {
  return layer.routes !== undefined;
}

interface UseEngineMapActivitiesOptions {
  /** Start of date range filter */
  startDate: Date;
  /** End of date range filter */
  endDate: Date;
  /** Sport families to include (empty = all families) */
  selectedFamilies: ReadonlySet<SportFamily>;
  /** Distance span to keep, in metres. Null keeps every distance. */
  distanceRange?: NumericRange | null;
  /** Moving-time span to keep, in seconds. Null keeps every duration. */
  durationRange?: NumericRange | null;
  /** Climb span to keep, in metres. Null keeps every climb. */
  climbRange?: NumericRange | null;
  /** Climb-per-kilometre span to keep, in metres per kilometre. Null keeps every rate. */
  climbPerKmRange?: NumericRange | null;
  /** Whether distances use metric units */
  isMetric: boolean;
  /** Text the activity name must contain, ignoring case. Empty matches all. */
  nameNeedle?: string;
  /** Whether the read carries the route-line layer */
  showRoutes?: boolean;
  showSections?: boolean;
  /** Whether the filter also narrows the heatmap and a tap under it. Off, the heat is the whole library's. */
  heatmapFollowsFilter?: boolean;
  /** Route matching is on; off, the read carries no section count or overlay */
  sectionsEnabled?: boolean;
  /** Whether to enable the hook (allows conditional usage) */
  enabled?: boolean;
}

interface UseEngineMapActivitiesReturn {
  /** Filtered activities ready for map rendering */
  activities: ActivityBoundsItem[];
  /** Total activities in engine (unfiltered count) */
  totalCount: number;
  /** Available sport types from engine data */
  availableTypes: string[];
  /** Counts in the date window, before sport and distance filters */
  categoryCounts: { category: SportFamily; count: number }[];
  /** Routes the map can draw, whether or not the layer was asked for */
  routeCount: number;
  /** The route-line layer, present only when asked for and current */
  routeLines: RouteLineLayerInput | undefined;
  sectionCount: number;
  sections: MapSection[];
  /** The overlay's lines, the same object while the engine's stamp is unchanged */
  sectionsGeoJSON: GeoJSON.FeatureCollection;
  /** Why the map draws no activity, as the engine names it; undefined while it draws one */
  emptyReason: FfiMapEmptyReason | undefined;
  /** The period's activities the filters keep and the map cannot draw, by why */
  unmapped: FfiMapUnmapped;
  /** Names the filter in the heatmap's tile source; undefined while the heat is the whole library's */
  heatmapToken: string | undefined;
  /** The engine's key for the kept activities' marks, which the page fetches by URL */
  marksKey: string | undefined;
  /** Where the map opens over the kept activities, null while there are none */
  openingFrame: OpeningFrame | null;
  /** The screen read threw, so nothing above describes the library */
  isError: boolean;
  /** What the screen read threw, when it did */
  error: unknown;
  /** Read again, after a failure */
  refetch: () => void;
}

/** Get the map's filtered activities and unfiltered chip counts. */
export function useEngineMapActivities({
  startDate,
  endDate,
  selectedFamilies,
  distanceRange = null,
  durationRange = null,
  climbRange = null,
  climbPerKmRange = null,
  isMetric,
  nameNeedle = '',
  showRoutes = false,
  showSections = true,
  heatmapFollowsFilter = true,
  sectionsEnabled = true,
  enabled = true,
}: UseEngineMapActivitiesOptions): UseEngineMapActivitiesReturn {
  // The reader carries the subscription: its identity changes when the channel
  // fires and at no other time, so the memo below reads it and re-runs then.
  const readEngine = useEngineRead(['activities', 'groups', 'sections']);
  // What the last read decoded of each layer. Its stamp goes back with the next read, so
  // a filter change is answered without the layers and hands back the same objects.
  const [routeHold] = useState(() =>
    createLayerHold<FfiRouteLineLayer, RouteLineLayerInput | undefined>(undefined, (layer) =>
      carriesRoutes(layer) ? layer : undefined
    )
  );
  const [sectionCache] = useState(createSectionLineCache);
  // A retry has no announcement to wait for, so it moves its own generation.
  const [retries, setRetries] = useState(0);
  const refetch = useCallback(() => setRetries((n) => n + 1), []);

  // One call: engine total, sport types and the filtered activities.
  const {
    activities,
    availableTypes,
    activityCount,
    categoryCounts,
    routeCount,
    routeLines,
    sectionCount,
    sectionOverlay,
    emptyReason,
    unmapped,
    heatmapToken,
    marksKey,
    openingFrame,
    isError,
    error,
  } = useMemo(() => {
    void retries;
    // Built only when there is nothing to show, since it lets go of the held layers.
    const empty = () => ({
      isError: false,
      error: undefined as unknown,
      activities: [],
      availableTypes: [],
      activityCount: 0,
      categoryCounts: [],
      routeCount: 0,
      routeLines: routeHold.take(undefined),
      sectionCount: 0,
      sectionOverlay: sectionCache.overlay(undefined),
      emptyReason: undefined as FfiMapEmptyReason | undefined,
      unmapped: NO_UNMAPPED,
      heatmapToken: undefined as string | undefined,
      marksKey: undefined as string | undefined,
      openingFrame: null as OpeningFrame | null,
    });
    if (!enabled) return empty();

    const filter: FfiMapFilter = {
      oldestTs: startDate.getTime() / 1000, // true-instant: the period start the caller chose, sent as epoch seconds
      newestTs: endDate.getTime() / 1000, // true-instant: the period end the caller chose, sent as epoch seconds
      sportFamilies: Array.from(selectedFamilies, toEngineSportFamily),
      sportTypes: [],
      distanceBand: MapDistanceBand.All,
      isMetric,
      ...(distanceRange && { minDistance: distanceRange.low, maxDistance: distanceRange.high }),
      ...(durationRange && {
        minMovingTime: durationRange.low,
        maxMovingTime: durationRange.high,
      }),
      ...(climbRange && { minClimb: climbRange.low, maxClimb: climbRange.high }),
      ...(climbPerKmRange && {
        minClimbPerKm: climbPerKmRange.low,
        maxClimbPerKm: climbPerKmRange.high,
      }),
      nameNeedle,
    };
    let data;
    try {
      data = readEngine(() =>
        maps.getMapScreenData(
          filter,
          showRoutes,
          showSections && sectionsEnabled,
          heatmapFollowsFilter,
          routeHold.stamp(),
          sectionCache.stamp()
        )
      );
    } catch (readError) {
      return { ...empty(), isError: true, error: readError };
    }
    if (!data) return empty();

    // The list the search, the popup and Fit all read. The marks and the opening frame are
    // the engine's, so nothing here walks the activities for them.
    const items: ActivityBoundsItem[] = data.activities.map((a) => ({
      id: a.activityId,
      bounds: a.bounds,
      type: a.sportType as ActivityBoundsItem['type'],
      name: a.name,
      isVirtual: a.isVirtual,
      // The engine's wall-clock seconds, passed through unread: a Date here would be an instant.
      date: a.date,
      distance: a.distance,
      duration: a.duration,
    }));

    return {
      isError: false,
      error: undefined,
      activities: items,
      availableTypes: data.availableSportTypes,
      activityCount: data.activityCount,
      categoryCounts: data.categoryCounts.map(({ family, count }) => ({
        category: fromEngineSportFamily(family),
        count,
      })),
      routeCount: data.routeCount,
      routeLines: routeHold.take(data.routeLines),
      sectionCount: sectionsEnabled ? data.sectionCount : 0,
      sectionOverlay: sectionCache.overlay(sectionsEnabled ? data.sections : undefined),
      emptyReason: data.emptyReason,
      unmapped: data.unmapped,
      heatmapToken: data.heatmapToken,
      marksKey: data.marksKey,
      openingFrame: data.openingFrame ? fromEngineOpeningFrame(data.openingFrame) : null,
    };
  }, [
    enabled,
    routeHold,
    sectionCache,
    retries,
    readEngine,
    startDate,
    endDate,
    selectedFamilies,
    distanceRange,
    durationRange,
    climbRange,
    climbPerKmRange,
    isMetric,
    showRoutes,
    showSections,
    heatmapFollowsFilter,
    sectionsEnabled,
    nameNeedle,
  ]);

  return {
    activities,
    totalCount: activityCount,
    availableTypes,
    categoryCounts,
    routeCount,
    routeLines,
    sectionCount,
    sections: sectionOverlay.sections,
    sectionsGeoJSON: sectionOverlay.collection,
    emptyReason,
    unmapped,
    heatmapToken,
    marksKey,
    openingFrame,
    isError,
    error,
    refetch,
  };
}
