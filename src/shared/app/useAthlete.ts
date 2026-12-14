/**
 * The athlete profile comes from SQLite, not the API.
 *
 * Rust's sync service stores the raw intervals.icu body and the engine reads
 * it into a typed profile, so the unit system the engine resolved
 * arrives as a field of the record.
 */
import { settings } from 'veloqrs';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { queryKeys } from '@/shared/query/queryKeys';
import type { Athlete } from '@/types';
import { TIME } from '@/shared/app/time';

function readAthlete(): Athlete | null {
  return settings.getAthleteProfile() ?? null;
}

export function useAthlete() {
  // The profile outlives a plain sign-out, so the credential is what says
  // whether it may be drawn. Without this the login screen would show the
  // previous athlete's name and photo.
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const setResolvedFromProfile = useUnitPreference((state) => state.setResolvedFromProfile);
  useEngineChannel('activities', queryKeys.profile.athlete);

  const query = useQuery({
    queryKey: queryKeys.profile.athlete,
    queryFn: readAthlete,
    enabled: isAuthenticated,
    // SQLite is the source, so a sync decides freshness, not a clock.
    staleTime: Infinity,
    gcTime: TIME.DAY,
  });

  useEffect(() => {
    if (query.data) setResolvedFromProfile(query.data);
  }, [query.data, setResolvedFromProfile]);

  return query;
}
