/**
 * Which session the credentials in the keychain and the library's sources make.
 *
 * Pure, so launch and the tests read one rule. An intervals.icu credential
 * decides first. A Garmin key is the session when the library lists a Garmin
 * source, or, before the engine has opened, when it is held with the library
 * identity a Garmin-only sign-in wrote. A key alone with no library to list it
 * is what an intervals.icu sign-out leaves behind, and it signs nobody in.
 * Otherwise the library itself is the session: once the engine is open and
 * lists the sources, the session lives while the library does, whatever was
 * removed from it, and before then the athlete's stored choice to keep it is
 * what opens it.
 */

import { DEMO_ATHLETE_ID, type AuthMethod } from '@/shared/app/source';

/** What names a library that belongs to a Garmin account rather than an intervals.icu athlete. */
const GARMIN_ATHLETE_PREFIX = 'garmin:';

/** The library identity for the account Garmin keeps under `accountId`. */
export function garminAthleteId(accountId: string): string {
  return `${GARMIN_ATHLETE_PREFIX}${accountId.trim()}`;
}

/** Whether `athleteId` is a library identity a Garmin-only sign-in wrote. */
export function isGarminAthleteId(athleteId: string | null | undefined): boolean {
  return (
    typeof athleteId === 'string' &&
    athleteId.startsWith(GARMIN_ATHLETE_PREFIX) &&
    athleteId.slice(GARMIN_ATHLETE_PREFIX.length).trim().length > 0
  );
}

/**
 * Whether a library named for a Garmin account meets an intervals.icu athlete
 * signing in. The library stays: the sign-in names it for the athlete and the
 * first sync links its rides to intervals.icu's copies. Another Garmin account,
 * or demo mode, is not that.
 */
export function adoptsGarminLibrary(cachedAthleteId: string, incomingAthleteId: string): boolean {
  return (
    isGarminAthleteId(cachedAthleteId) &&
    !isGarminAthleteId(incomingAthleteId) &&
    incomingAthleteId !== DEMO_ATHLETE_ID
  );
}

function present(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

interface StoredCredentials {
  apiKey: string | null;
  accessToken: string | null;
  athleteId: string | null;
  garminKey: string | null;
  /** The athlete chose a library filled from files, with no connector. */
  filesSource?: boolean;
}

interface StoredSession {
  authMethod: Exclude<AuthMethod, 'demo'> | null;
  isAuthenticated: boolean;
}

/** A source the engine lists for the library. */
export type LibrarySourceKind =
  'intervals' | 'garmin' | 'files' | 'phone' | 'healthConnect' | 'appleHealth';

/** The library the engine holds, read once it is open. */
export interface StoredLibrary {
  /** The sources connected now; a removed one is not listed. */
  connected: readonly LibrarySourceKind[];
}

/**
 * OAuth first, then an API key, then a Garmin key, then the library itself.
 * `library` is null while the engine is closed, as it is at launch.
 */
export function resolveStoredSession(
  stored: StoredCredentials,
  library: StoredLibrary | null = null
): StoredSession {
  if (present(stored.athleteId)) {
    if (present(stored.accessToken)) return { authMethod: 'oauth', isAuthenticated: true };
    if (present(stored.apiKey)) return { authMethod: 'apiKey', isAuthenticated: true };
  }
  if (present(stored.garminKey)) {
    const listed = library
      ? library.connected.includes('garmin')
      : present(stored.athleteId) && isGarminAthleteId(stored.athleteId.trim());
    if (listed) return { authMethod: 'garmin', isAuthenticated: true };
  }
  if (library || stored.filesSource === true) return { authMethod: 'files', isAuthenticated: true };
  return { authMethod: null, isAuthenticated: false };
}
