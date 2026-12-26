import { useMemo } from 'react';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { routes } from 'veloqrs';
import type { RouteDetailData } from 'veloqrs';
import {
  classifyDetailRead,
  type DetailRead,
  type DetailReadStatus,
} from '../lib/detailReadResult';
import { createSharedEngineRead, useDetailRefreshKey } from '../lib/sharedDetailRead';

/** How a route that names no group left, and where it went. */
export type RouteDeparture = NonNullable<RouteDetailData['retirement']>;

/** The read, and while it is missing, the departure its history holds. */
type RouteDetailRead = DetailRead<RouteDetailData> & { retirement: RouteDeparture | null };

const routeReads = createSharedEngineRead<RouteDetailRead>(['groups']);

function fetchRouteDetailData(groupId: string): RouteDetailRead {
  let retirement: RouteDeparture | null = null;
  const read = classifyDetailRead(
    () => {
      const result = routes.getRouteDetailData(groupId);
      retirement = result?.group ? null : (result?.retirement ?? null);
      return result;
    },
    (result) => result,
    (result) => !result.group
  );
  return { ...read, retirement };
}

/**
 * The route detail screen's read of what one sport and one range do not
 * change: the route and its shown name, the representative polyline and
 * headline, exclusions and signatures. Attempt times come from
 * `useRouteDetailPerformance`.
 *
 * A route that merged away or dissolved reads as missing, with `retirement` saying how it left.
 *
 * Every reader of one route shares the read: the card, its map and its
 * calendar take the same answer per announcement, and `bumpDetailRefresh`
 * reaches all of them.
 */
export function useRouteDetailData(groupId: string | undefined): RouteDetailRead {
  const refreshKey = useDetailRefreshKey(groupId);
  const count = routeReads.useAnnouncementCount();
  const readGroups = useEngineRead(['groups'], [refreshKey]);

  return useMemo(() => {
    const closed: RouteDetailRead = { status: { kind: 'closed' }, data: null, retirement: null };
    if (!groupId) {
      return { status: { kind: 'missing' } as DetailReadStatus, data: null, retirement: null };
    }
    return (
      readGroups(() =>
        routeReads.share(`${groupId}|${refreshKey}`, count, () => fetchRouteDetailData(groupId))
      ) ?? closed
    );
  }, [groupId, refreshKey, count, readGroups]);
}
