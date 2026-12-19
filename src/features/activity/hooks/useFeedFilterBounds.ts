/**
 * The span of the library the feed's filter bars draw across: the first and
 * last start, and the shortest and longest distance and moving time.
 *
 * The engine answers it in one read over the stored metrics, and the activities
 * channel refreshes it when a body lands, so a sync that adds an older ride
 * widens the bars without a reload. With sport chips chosen, the distance and
 * duration bars span those sports only, so the answer is read again as the
 * chips change.
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { activities } from 'veloqrs';

import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { feedSportGroup, type FeedGroup } from '@/features/activity/lib/feedActivityGroups';
import { queryKeys } from '@/shared/query/queryKeys';

export function useFeedFilterBounds(groups?: ReadonlySet<FeedGroup>) {
  useEngineChannel('activities', queryKeys.activities.filterBounds);
  const families = useMemo(() => [...(groups ?? [])].map(feedSportGroup).sort(), [groups]);

  return useQuery({
    queryKey: [...queryKeys.activities.filterBounds, families],
    // An engine that is not up yet answers undefined, which the query cache refuses, so it reads null.
    queryFn: () => activities.getFeedFilterBounds(families) ?? null,
    // The bars keep the last span while the new sport's answer is read, so they do not blink.
    placeholderData: (previous) => previous,
    staleTime: Infinity,
  });
}
