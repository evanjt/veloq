/**
 * Every stored change of the athlete's thresholds, read from the engine off the
 * JS thread when the list opens.
 */

import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/shared/query/queryKeys';
import { settings, type FfiThresholdHistory } from 'veloqrs';

export function useThresholdHistory() {
  const query = useQuery({
    queryKey: queryKeys.thresholdHistory,
    queryFn: async (): Promise<FfiThresholdHistory | null> =>
      (await settings.getThresholdHistory()) ?? null,
    staleTime: 0,
    gcTime: 0,
  });

  return { data: query.data, failed: query.isError };
}
