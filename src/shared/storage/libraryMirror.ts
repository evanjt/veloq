/**
 * AsyncStorage mirrors of what the library on disk is, for a closed engine.
 *
 * The engine only initialises inside the authenticated branch, so on a cold
 * start at the login screen it is closed and every SQLite read answers its
 * empty default for a device that is full of a library. The mirrors survive
 * the engine being down, so the destructive paths can still tell what is on
 * disk. Each is written where the engine is open and the fact is known, and
 * removed by `wipeLibrary`, which every path that empties the library takes.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { settings } from 'veloqrs';

/**
 * How many activities the library on disk holds.
 *
 * `getActivityCount()` on a closed engine answers 0, which is also the honest
 * answer for an empty device, so a destructive path at the login screen could
 * not tell a restored library from no library at all. The mirror is written
 * where the count is known and the engine is open, and read where it is not.
 */
const STORED_ACTIVITY_COUNT_KEY = 'stored_activity_count';
// Whether the library holds any work of the athlete's own beside its activities,
// which the count alone cannot say: a week plan or a saved workout is not one.
const HOLDS_ATHLETE_DATA_KEY = 'stored_holds_athlete_data';

export async function rememberStoredActivityCount(
  count: number,
  holdsAthleteData = false
): Promise<void> {
  try {
    await AsyncStorage.setItem(STORED_ACTIVITY_COUNT_KEY, String(count));
    await AsyncStorage.setItem(HOLDS_ATHLETE_DATA_KEY, holdsAthleteData ? '1' : '0');
  } catch {
    // Best-effort: the engine stays authoritative while it is open
  }
}

export async function forgetStoredActivityCount(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORED_ACTIVITY_COUNT_KEY);
    await AsyncStorage.removeItem(HOLDS_ATHLETE_DATA_KEY);
  } catch {
    // Best-effort, as above
  }
}

/** Zero for a device with no mirror, which is what an empty library reads as. */
export async function readStoredActivityCountMirror(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(STORED_ACTIVITY_COUNT_KEY);
    const parsed = raw === null ? NaN : Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export async function readHoldsAthleteDataMirror(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(HOLDS_ATHLETE_DATA_KEY)) === '1';
  } catch {
    return false;
  }
}

/**
 * The engine's `__library_id`: the login screen meets a library filled from
 * files with the engine closed, and the id is what says a source signing in
 * adopts it rather than meeting a stranger's.
 */
const LIBRARY_ID_KEY = 'cached_library_id';

export async function rememberLibraryId(libraryId: string): Promise<void> {
  if (!libraryId) return;
  try {
    await AsyncStorage.setItem(LIBRARY_ID_KEY, libraryId);
  } catch {
    // Best-effort, as above
  }
}

export async function forgetLibraryIdMirror(): Promise<void> {
  try {
    await AsyncStorage.removeItem(LIBRARY_ID_KEY);
  } catch {
    // Best-effort, as above
  }
}

export async function readLibraryIdMirror(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(LIBRARY_ID_KEY);
  } catch {
    return null;
  }
}

/**
 * Whether the library on disk has an intervals.icu source. A file shared before any sign-in
 * reads this to tell a library that belongs to an athlete, which waits for the sign-in, from a
 * device with none, where the share starts a files library. The engine is closed by then.
 */
const INTERVALS_LIBRARY_KEY = 'intervals_library';

export async function rememberIntervalsLibrary(kept: boolean): Promise<void> {
  try {
    if (kept) await AsyncStorage.setItem(INTERVALS_LIBRARY_KEY, '1');
    else await AsyncStorage.removeItem(INTERVALS_LIBRARY_KEY);
  } catch {
    // Best-effort, as above
  }
}

export const forgetIntervalsLibraryMirror = () => rememberIntervalsLibrary(false);

/** False for a device with no mirror, which is what an empty or files library reads as. */
export async function readIntervalsLibraryMirror(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(INTERVALS_LIBRARY_KEY)) === '1';
  } catch {
    return false;
  }
}

/** The engine setting the demo seed writes beside the fixtures, taken by a clear. */
export const DEMO_LIBRARY_SETTING = '__demo_library';

/**
 * The engine's `__demo_library` marker: the library holds the demo fixtures.
 * A real sign-in at the login screen clears a demo library without asking and
 * Try Demo keeps one, so both read this while the engine is closed.
 */
const DEMO_LIBRARY_KEY = 'demo_library';

/**
 * Marks the open library as the demo fixtures, in the engine and in the
 * mirror. Written where the fixtures are loaded.
 */
export function markDemoLibrary(): void {
  settings.setSetting(DEMO_LIBRARY_SETTING, '1');
  void rememberDemoLibrary();
}

export async function rememberDemoLibrary(): Promise<void> {
  try {
    await AsyncStorage.setItem(DEMO_LIBRARY_KEY, '1');
  } catch {
    // Best-effort, as above
  }
}

export async function forgetDemoLibraryMirror(): Promise<void> {
  try {
    await AsyncStorage.removeItem(DEMO_LIBRARY_KEY);
  } catch {
    // Best-effort, as above
  }
}

/** False for a device with no mirror, which is what a real or empty library reads as. */
export async function readDemoLibraryMirror(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(DEMO_LIBRARY_KEY)) === '1';
  } catch {
    return false;
  }
}

/**
 * The athlete id mirror 0.4.x wrote, which the current build neither writes
 * nor trusts. A library an older release left names its athlete only here, so
 * the login screen reads it as an identity when the library cannot be opened,
 * and drops it once the mirrors above are written from the library itself.
 * `demo` is what a demo entry wrote in its place.
 */
const LEGACY_ATHLETE_ID_KEY = 'cached_athlete_id';

export async function readLegacyAthleteIdMirror(): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(LEGACY_ATHLETE_ID_KEY)) || null;
  } catch {
    return null;
  }
}

export async function forgetLegacyAthleteIdMirror(): Promise<void> {
  try {
    await AsyncStorage.removeItem(LEGACY_ATHLETE_ID_KEY);
  } catch {
    // Best-effort, as above
  }
}

/**
 * AsyncStorage caches older releases wrote that hold athlete data and that no
 * current build reads or writes: the 0.3.x query cache, which kept the profile,
 * activities and wellness, and the geocode cache beside it. An update from 0.3.x
 * keeps them on the device, so the account wipe and every launch remove them.
 * Keep the list while any 0.3.x release is a supported upgrade source.
 */
const RETIRED_CACHE_KEYS = ['veloq-query-cache', 'veloq_geocode_cache'] as const;

export async function forgetRetiredCaches(): Promise<void> {
  await Promise.all(
    RETIRED_CACHE_KEYS.map(async (key) => {
      try {
        await AsyncStorage.removeItem(key);
      } catch {
        // Best-effort, as above
      }
    })
  );
}
