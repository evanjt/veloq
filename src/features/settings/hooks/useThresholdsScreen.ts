/**
 * The athlete's threshold figures and zone edges with their sources, read from
 * the engine when the screen opens and again after every write.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/shared/query/queryKeys';
import {
  settings,
  type FfiThresholdField,
  type FfiThresholdsScreenData,
  type FfiZoneKind,
} from 'veloqrs';

export function useThresholdsScreen() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.thresholdsScreen,
    queryFn: (): FfiThresholdsScreenData | null => settings.getThresholdsScreenData() ?? null,
    staleTime: 0,
    gcTime: 0,
  });

  /**
   * Sets a figure from the day `effectiveFrom` (`YYYY-MM-DD`, `null` for the
   * start of history), or clears the one set from that day with `null`. Throws
   * when the engine refuses the value.
   */
  const setFigure = useCallback(
    async (
      sport: string,
      field: FfiThresholdField,
      value: number | null,
      effectiveFrom: string | null
    ) => {
      settings.setThresholdOverride(sport, field, value, effectiveFrom);
      await client.invalidateQueries({ queryKey: queryKeys.thresholdsScreen });
    },
    [client]
  );

  /**
   * Sets a sport's zone edges of one kind, or clears the athlete's own with
   * `null`. Throws when the engine refuses the list.
   */
  const setZones = useCallback(
    async (sport: string, kind: FfiZoneKind, upper: number[] | null) => {
      settings.setZones(sport, kind, upper);
      await client.invalidateQueries({ queryKey: queryKeys.thresholdsScreen });
    },
    [client]
  );

  return { data: query.data, failed: query.isError, setFigure, setZones };
}
