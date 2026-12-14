/**
 * The athlete's name, sex and birth date with what the athlete set and the
 * sourced value that answers without it, read from the engine and read again
 * after every write. A write also refreshes the resolved profile the account
 * rows draw.
 */

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/shared/query/queryKeys';
import { settings, type FfiProfileField, type FfiProfileFieldEntry } from 'veloqrs';

export function useProfileFields() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.profile.fields,
    queryFn: (): FfiProfileFieldEntry[] => settings.profileFields(),
    staleTime: 0,
    gcTime: 0,
  });

  /** Sets the athlete's own value of a field, or clears it with `null`. Throws when the engine refuses the value. */
  const setField = useCallback(
    async (field: FfiProfileField, value: string | null) => {
      settings.setProfileField(field, value);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.profile.fields }),
        client.invalidateQueries({ queryKey: queryKeys.profile.athlete }),
      ]);
    },
    [client]
  );

  return { fields: query.data, setField };
}
