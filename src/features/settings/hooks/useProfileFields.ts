/**
 * The athlete's name, sex and birth date with the value each source gives, read
 * from the engine when the screen opens.
 */

import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/shared/query/queryKeys';
import { settings, type FfiProfileFieldEntry } from 'veloqrs';

export function useProfileFields() {
  const query = useQuery({
    queryKey: queryKeys.profile.fields,
    queryFn: (): FfiProfileFieldEntry[] => settings.profileFields(),
    staleTime: 0,
    gcTime: 0,
  });

  return { fields: query.data };
}
