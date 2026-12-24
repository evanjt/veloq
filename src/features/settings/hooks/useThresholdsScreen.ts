/**
 * The athlete's threshold figures and zone edges with their sources, read from
 * the engine when the screen opens.
 */

import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/shared/query/queryKeys';
import { settings, type FfiThresholdsScreenData } from 'veloqrs';

export function useThresholdsScreen() {
  const query = useQuery({
    queryKey: queryKeys.thresholdsScreen,
    queryFn: (): FfiThresholdsScreenData | null => settings.getThresholdsScreenData() ?? null,
    staleTime: 0,
    gcTime: 0,
  });

  return { data: query.data, failed: query.isError };
}
