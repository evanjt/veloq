/**
 * The library's labels with how many activities carry each, most used first.
 *
 * The engine answers it in one read. A label write refreshes it through
 * `refreshLibraryLabels`, so the feed's filter and the labels sheet agree.
 */

import { useQuery, type QueryClient } from '@tanstack/react-query';
import { activities } from 'veloqrs';

import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { queryKeys } from '@/shared/query/queryKeys';

export function useLibraryLabels() {
  useEngineChannel('activities', queryKeys.activities.libraryLabels);

  return useQuery({
    queryKey: queryKeys.activities.libraryLabels,
    queryFn: () => activities.getLibraryLabels(),
    staleTime: Infinity,
  });
}

/** Re-reads the library's labels and every read an activity's labels sit in. */
export function refreshLibraryLabels(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: queryKeys.activities.libraryLabels });
}
