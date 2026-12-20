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

const routeReads = createSharedEngineRead<DetailRead<RouteDetailData>>(['groups']);

/**
 * The route detail screen's read of what one sport and one range do not
 * change: the route and its shown name, the representative polyline and
 * headline, exclusions and signatures. Attempt times come from
 * `useRouteDetailPerformance`.
 *
 * Every reader of one route shares the read: the card, its map and its
 * calendar take the same answer per announcement, and `bumpDetailRefresh`
 * reaches all of them.
 */
export function useRouteDetailData(groupId: string | undefined): DetailRead<RouteDetailData> {
  const refreshKey = useDetailRefreshKey(groupId);
  const count = routeReads.useAnnouncementCount();
  const readGroups = useEngineRead(['groups'], [refreshKey]);

  return useMemo(() => {
    const closed: DetailRead<RouteDetailData> = { status: { kind: 'closed' }, data: null };
    if (!groupId) return { status: { kind: 'missing' } as DetailReadStatus, data: null };
    return (
      readGroups(() =>
        routeReads.share(`${groupId}|${refreshKey}`, count, () =>
          classifyDetailRead(
            () => routes.getRouteDetailData(groupId),
            (result) => result,
            (result) => !result.group
          )
        )
      ) ?? closed
    );
  }, [groupId, refreshKey, count, readGroups]);
}
