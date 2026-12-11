import { useMemo } from 'react';
import { routeHeadline } from '../lib/routeHeadline';
import { useRouteDetailData } from './useRouteDetailData';
import { useRouteDetailPerformance } from './useSectionDetailData';

/** One attempt as the route sheet words it: the time and the activity it came from. */
interface PreviewEffort {
  timeSeconds: number;
  activityName: string;
}

interface RoutePreview {
  elevationGainMeters: number;
  best: PreviewEffort | null;
  latest: PreviewEffort | null;
}

const NO_PREVIEW: RoutePreview = { elevationGainMeters: 0, best: null, latest: null };

const toEffort = (
  r: { timeSeconds: number; activityName: string } | undefined
): PreviewEffort | null =>
  r ? { timeSeconds: r.timeSeconds, activityName: r.activityName } : null;

/**
 * What a route's map sheet previews of its page: the climbing of the head and the best and latest
 * attempt, from the same two reads the page makes over every date and the engine's default sport.
 */
export function useRoutePreview(routeId: string | null): RoutePreview {
  const { data: detail } = useRouteDetailData(routeId ?? undefined);
  const { data: performance } = useRouteDetailPerformance(routeId ?? undefined, 0, undefined);
  return useMemo(() => {
    if (!routeId) return NO_PREVIEW;
    return {
      elevationGainMeters: routeHeadline(detail).elevationGain,
      best: toEffort(performance?.preview.best),
      latest: toEffort(performance?.preview.latest),
    };
  }, [routeId, detail, performance]);
}
