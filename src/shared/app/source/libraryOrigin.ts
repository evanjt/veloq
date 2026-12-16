import { FfiSourceKind, type FfiLibrarySourceEntry } from 'veloqrs';

/**
 * Which accounts and phone stores feed the open library. Copy that says where activities and
 * figures come from reads this, not the sign-in method: a library can hold
 * imported files beside an intervals.icu account, and a files library has
 * none of them.
 */
export interface LibraryOrigin {
  /** An intervals.icu account is connected. */
  intervals: boolean;
  /** A Garmin account is connected. */
  garmin: boolean;
  /** The phone's Health Connect store is connected. */
  healthConnect: boolean;
  /** The phone's Apple Health store is connected. */
  appleHealth: boolean;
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
      healthConnect: false,
      appleHealth: false,
    };
  }
  const connected = (kind: FfiSourceKind) => sources.some((s) => s.enabled && s.kind === kind);
  return {
    intervals: connected(FfiSourceKind.Intervals),
    garmin: connected(FfiSourceKind.Garmin),
    healthConnect: connected(FfiSourceKind.HealthConnect),
    appleHealth: connected(FfiSourceKind.AppleHealth),
  };
}
