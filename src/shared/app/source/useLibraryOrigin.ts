import { useMemo } from 'react';
import { FfiSourceKind, settings, type FfiLibrarySourceEntry } from 'veloqrs';

import { useEngineRead } from '@/shared/native/useEngineSubscription';

import { useSource } from './useSource';

/**
 * Which accounts feed the open library. Copy that says where activities and
 * figures come from reads this, not the sign-in method: a library can hold
 * imported files beside an intervals.icu account, and a files library has
 * neither.
 */
export interface LibraryOrigin {
  /** An intervals.icu account is connected. */
  intervals: boolean;
  /** A Garmin account is connected. */
  garmin: boolean;
}

/**
 * The origin the engine's source list gives. A list the engine could not give
 * (it is not open) falls back on the session's own source, which is what the
 * library lists once it opens.
 */
export function libraryOriginOf(
  sources: readonly FfiLibrarySourceEntry[] | null | undefined,
  sessionSource: 'intervals' | 'garmin' | 'demo' | 'files' | null
): LibraryOrigin {
  if (!sources) {
    return {
      intervals: sessionSource === 'intervals' || sessionSource === 'demo',
      garmin: sessionSource === 'garmin',
    };
  }
  const connected = (kind: FfiSourceKind) => sources.some((s) => s.enabled && s.kind === kind);
  return { intervals: connected(FfiSourceKind.Intervals), garmin: connected(FfiSourceKind.Garmin) };
}

export function useLibraryOrigin(): LibraryOrigin {
  const sessionSource = useSource()?.id ?? null;
  const readSources = useEngineRead(['settings', 'activities']);
  const sources = useMemo(() => readSources(() => settings.getLibrarySources()), [readSources]);
  return useMemo(() => libraryOriginOf(sources, sessionSource), [sources, sessionSource]);
}
