import { useMemo } from 'react';
import { settings, type FfiLibrarySourceEntry } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineRead } from '@/shared/native/useEngineSubscription';

import { sourceFor } from './index';
import { libraryOriginOf, type LibraryOrigin } from './libraryOrigin';
import { useSource } from './useSource';

export { libraryOriginOf, type LibraryOrigin } from './libraryOrigin';

export function useLibraryOrigin(): LibraryOrigin {
  const sessionSource = useSource()?.id ?? null;
  const readSources = useEngineRead(['settings', 'activities']);
  const sources = useMemo(() => readSources(() => settings.getLibrarySources()), [readSources]);
  return useMemo(() => libraryOriginOf(sources, sessionSource), [sources, sessionSource]);
}

/**
 * The origin read now, outside React, for the insights run that the background task also makes.
 * It reads the same engine list and the same session as the hook, so the two cannot disagree.
 */
export function libraryOriginNow(): LibraryOrigin {
  const { authMethod, isDemoMode, athleteId } = useAuthStore.getState();
  const sessionSource = sourceFor({ authMethod, isDemoMode, athleteId })?.id ?? null;
  let sources: readonly FfiLibrarySourceEntry[] | null = null;
  try {
    sources = settings.getLibrarySources() ?? null;
  } catch {
    // empty-on-error: a list the engine cannot give falls back on the session, as the hook does.
    sources = null;
  }
  return libraryOriginOf(sources, sessionSource);
}
