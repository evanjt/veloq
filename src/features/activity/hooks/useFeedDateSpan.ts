/**
 * The first and last stored start. The feed's first page needs these two
 * dates and nothing else, and the engine reads them from the metrics without
 * touching a body, so the page does not wait on the filter ranges.
 */

import { useQuery } from '@tanstack/react-query';
import { activities } from 'veloqrs';

import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { queryKeys } from '@/shared/query/queryKeys';

export function useFeedDateSpan() {
  useEngineChannel('activities', queryKeys.activities.dateSpan);

  return useQuery({
    queryKey: queryKeys.activities.dateSpan,
    // An engine that is not up yet answers undefined, which the query cache refuses, so it reads null.
    queryFn: () => activities.getFeedDateSpan() ?? null,
    staleTime: Infinity,
  });
}
