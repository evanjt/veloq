/**
 * Hook for getting route match info for a specific activity.
 * Used in activity detail views.
 */

import { useMemo } from 'react';
import type { RouteGroup as NativeRouteGroup } from 'veloqrs';
import type { RouteGroup } from '@/types';
import { toRouteGroup } from '../lib/buildRouteGroup';

interface UseRouteMatchResult {
  /** The route group this activity belongs to */
  routeGroup: RouteGroup | null;
}

const NO_MATCH: UseRouteMatchResult = { routeGroup: null };

/** Matches an activity against groups the caller already read; it reads none itself. */
export function useRouteMatch(
  activityId: string | undefined,
  groups: readonly NativeRouteGroup[]
): UseRouteMatchResult {
  return useMemo(() => {
    if (!activityId) return NO_MATCH;

    const routeGroup = groups.find((g) => g.activityIds.includes(activityId));
    if (!routeGroup) return NO_MATCH;

    const typedGroup: RouteGroup = toRouteGroup(routeGroup);

    return { routeGroup: typedGroup };
  }, [activityId, groups]);
}
