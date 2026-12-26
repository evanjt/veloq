/**
 * Batch-fetches section indicators (from materialised table), route highlights
 * (computed inline) and new-ground coverage (from its materialised table) for a
 * list of activity IDs.
 *
 * The same read carries the strength cards of the feed, which draw whether or not route
 * matching is on; the switch withholds the section and route highlights and the
 * new-ground coverage.
 *
 * Section indicators: read from the `activity_indicators` table through
 * `getActivityHighlightsBundle`.
 * Route highlights: the same bundle's `routeHighlights`, computed in Rust from groups and
 * activity_metrics.
 *
 * NOTE: The feed badge counts here are derived from the materialised
 * `activity_indicators` table populated by `compute_section_indicators()` in
 * Rust. The section detail page's calendar shows trophies at year/month
 * aggregation levels, so the user may see 3 trophy icons in the calendar
 * for what is really one all-time PR - that is a visualization artifact in
 * SectionStatsCards, not a count mismatch in this hook.
 */

import { useMemo, useRef } from 'react';
import { activities, type ActivityHighlightsBundle, type FfiActivitySectionCounts } from 'veloqrs';
import { isRouteMatchingEnabled } from '@/features/routes';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { debug } from '@/shared/debug/debug';

const log = debug.create('ActivitySectionHighlights');

const NO_STRENGTH_CARDS: ActivityHighlightsBundle['strengthCards'] = [];

export interface ActivitySectionHighlight {
  sectionId: string;
  sectionName: string;
  direction: string;
  lapTime: number;
  isPr: boolean;
  trend: number; // -1=slower, 0=neutral, 1=faster vs preceding avg
  startIndex: number;
  endIndex: number;
}

export interface ActivityRouteHighlight {
  routeId: string;
  routeName: string;
  isPr: boolean;
  /** The record is recent by the engine's rule. */
  isRecentPr: boolean;
  trend: number; // -1=slower, 0=neutral, 1=faster vs preceding avg
  /** Seconds vs route PR moving time. Negative = ahead, positive = behind, 0 = same. Null when no comparison. */
  timeDeltaSeconds: number | null;
  /** Seconds a PR beat the previous route best by. Null when not a PR or no earlier attempt. */
  prImprovementSeconds: number | null;
  /** Seconds quicker than the median of the three attempts before it. Null unless it was quicker. */
  usualGapSeconds: number | null;
}

/** How much of an activity's ground no earlier activity had covered. */
export interface ActivityNewGround {
  /** New tiles over tiles touched, from 0 to 1. */
  fraction: number;
  tiles: number;
  newTiles: number;
}

function newGroundKey(ground: ActivityNewGround): string {
  return `${ground.tiles}|${ground.newTiles}`;
}

/**
 * Content-addressed identity for the highlight objects.
 *
 * `ActivityCard`'s comparator compares both highlight props by identity, and
 * the engine announces sections, groups and activities separately, five times
 * during launch alone. Each announcement rebuilds this hook's result, so
 * without this every highlighted card re-renders with nothing new to draw.
 * Keying on the rendered fields means equal content is literally the same
 * object. Each mounted hook keeps its own cache so a detail read cannot prune
 * the feed's entries.
 */
function sectionsKey(highlights: ActivitySectionHighlight[]): string {
  return highlights
    .map((h) => `${h.sectionId}|${h.direction}|${h.sectionName}|${h.lapTime}|${h.isPr}|${h.trend}`)
    .join(';');
}

function routeKey(highlight: ActivityRouteHighlight): string {
  const {
    routeId,
    routeName,
    isPr,
    isRecentPr,
    trend,
    timeDeltaSeconds,
    prImprovementSeconds,
    usualGapSeconds,
  } = highlight;
  return `${routeId}|${routeName}|${isPr}|${isRecentPr}|${trend}|${timeDeltaSeconds}|${prImprovementSeconds}|${usualGapSeconds}`;
}

/** The stored object when the content matches, otherwise `value`, now stored. */
function carry<T>(
  cache: Map<string, { key: string; value: T }>,
  id: string,
  value: T,
  key: string
): T {
  const held = cache.get(id);
  if (held && held.key === key) return held.value;
  cache.set(id, { key, value });
  return value;
}

/** The cache follows the batch, so a feed that scrolls does not grow it. */
function prune(ids: string[], caches: Map<string, unknown>[]): void {
  const live = new Set(ids);
  for (const cache of caches) {
    for (const id of cache.keys()) {
      if (!live.has(id)) cache.delete(id);
    }
  }
}

/**
 * Returns maps of activity ID → section/route highlights for a batch of activities.
 * Re-queries when section data changes (engine subscription).
 */
export function useActivitySectionHighlights(
  activityIds: string[],
  preComputedBundle?: ActivityHighlightsBundle
): {
  sections: Map<string, ActivitySectionHighlight[]>;
  routes: Map<string, ActivityRouteHighlight>;
  newGround: Map<string, ActivityNewGround>;
  strengthCards: ActivityHighlightsBundle['strengthCards'];
  /** The engine's section counts by activity id, one card per section. */
  counts: Map<string, FfiActivitySectionCounts>;
} {
  // `fitParsed` because a FIT landing turns an owed strength card into a drawn one.
  const readHighlights = useEngineRead(['sections', 'groups', 'activities', 'fitParsed']);
  const sectionIdentity = useRef(
    new Map<string, { key: string; value: ActivitySectionHighlight[] }>()
  );
  const routeIdentity = useRef(new Map<string, { key: string; value: ActivityRouteHighlight }>());
  const newGroundIdentity = useRef(new Map<string, { key: string; value: ActivityNewGround }>());
  // The list arrives as a fresh array every render, so the joined ids are what
  // the memo is keyed on, and the memo splits them back rather than closing
  // over the array its key stands in for.
  const activityKey = activityIds.join(',');

  return useMemo(() => {
    const ids = activityKey === '' ? [] : activityKey.split(',');
    const empty = {
      sections: new Map<string, ActivitySectionHighlight[]>(),
      routes: new Map<string, ActivityRouteHighlight>(),
      newGround: new Map<string, ActivityNewGround>(),
      strengthCards: NO_STRENGTH_CARDS,
      counts: new Map<string, FfiActivitySectionCounts>(),
    };

    if (ids.length === 0) return empty;
    const matching = isRouteMatchingEnabled();

    try {
      // Single FFI call returns both section indicators and route highlights,
      // unless the caller already has the bundle.
      let bundle = preComputedBundle;
      if (!bundle) {
        bundle = readHighlights(() => activities.getActivityHighlightsBundle(ids));
        if (!bundle) return empty;
      }
      const indicators = matching ? bundle.indicators : [];
      const rawRoutes = matching ? bundle.routeHighlights : [];
      const sectionMap = new Map<string, ActivitySectionHighlight[]>();

      for (const ind of indicators) {
        if (ind.indicatorType !== 'section_pr' && ind.indicatorType !== 'section_trend') {
          continue;
        }
        const isPr = ind.indicatorType === 'section_pr';

        const existing = sectionMap.get(ind.activityId);
        const existingEntry = existing?.find(
          (e) => e.sectionId === ind.targetId && e.direction === ind.direction
        );
        if (existingEntry) {
          if (isPr && !existingEntry.isPr) {
            existingEntry.isPr = true;
            existingEntry.trend = 1;
            existingEntry.lapTime = ind.lapTime;
          } else if (!existingEntry.isPr && ind.trend > existingEntry.trend) {
            existingEntry.trend = ind.trend;
          }
        } else {
          const entry: ActivitySectionHighlight = {
            sectionId: ind.targetId,
            sectionName: ind.targetName,
            direction: ind.direction,
            lapTime: ind.lapTime,
            isPr,
            trend: isPr ? 1 : ind.trend,
            startIndex: 0,
            endIndex: 0,
          };
          if (existing) {
            existing.push(entry);
          } else {
            sectionMap.set(ind.activityId, [entry]);
          }
        }
      }

      // Route highlights already fetched in the bundle above.
      const routeMap = new Map<string, ActivityRouteHighlight>();
      for (const r of rawRoutes) {
        routeMap.set(r.activityId, {
          routeId: r.routeId,
          routeName: r.routeName,
          isPr: r.isPr,
          isRecentPr: r.isRecentPr,
          trend: r.trend,
          timeDeltaSeconds: r.timeDeltaSeconds ?? null,
          prImprovementSeconds: r.prImprovementSeconds ?? null,
          usualGapSeconds: r.usualGapSeconds ?? null,
        });
      }

      const newGroundMap = new Map<string, ActivityNewGround>();
      for (const g of matching ? bundle.newGround : []) {
        newGroundMap.set(g.activityId, {
          fraction: g.fraction,
          tiles: g.tiles,
          newTiles: g.newTiles,
        });
      }

      if (__DEV__) {
        const prRoutes = rawRoutes.filter((r) => r.isPr);
        const trendRoutes = rawRoutes.filter((r) => r.trend !== 0 && !r.isPr);
        log.log(
          `[Indicators] sections: ${sectionMap.size}, routes: ${rawRoutes.length} raw (${prRoutes.length} PR, ${trendRoutes.length} trend)`
        );
        if (prRoutes.length > 0) {
          log.log(
            `[Indicators] Route PRs:`,
            prRoutes.map((r) => `${r.activityId.slice(-6)} "${r.routeName}" trend=${r.trend}`)
          );
        }
      }

      // These refs cache object identity for this hook's batch only.
      // eslint-disable-next-line react-hooks/refs
      prune(ids, [sectionIdentity.current, routeIdentity.current, newGroundIdentity.current]);
      for (const [id, highlights] of sectionMap) {
        // eslint-disable-next-line react-hooks/refs
        sectionMap.set(id, carry(sectionIdentity.current, id, highlights, sectionsKey(highlights)));
      }
      for (const [id, highlight] of routeMap) {
        // eslint-disable-next-line react-hooks/refs
        routeMap.set(id, carry(routeIdentity.current, id, highlight, routeKey(highlight)));
      }
      for (const [id, ground] of newGroundMap) {
        newGroundMap.set(
          id,
          // eslint-disable-next-line react-hooks/refs
          carry(newGroundIdentity.current, id, ground, newGroundKey(ground))
        );
      }
      return {
        sections: sectionMap,
        routes: routeMap,
        newGround: newGroundMap,
        strengthCards: bundle.strengthCards,
        counts: new Map((matching ? bundle.sectionCounts : []).map((c) => [c.activityId, c])),
      };
    } catch (e) {
      if (__DEV__) {
        console.warn('[Indicators] Failed:', e);
      }
      return empty;
    }
  }, [activityKey, readHighlights, preComputedBundle]);
}
