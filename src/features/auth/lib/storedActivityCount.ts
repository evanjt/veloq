/**
 * How much library a destructive path is about to destroy.
 *
 * The engine is closed on the login screen by design, and a closed handle
 * answers the library count with 0, which is the same answer an empty
 * device gives. A backup restored from that screen therefore read as nothing
 * to lose: Try Demo seeded the demo fixtures straight into it without asking,
 * and the sign-in after that wiped it without asking either.
 *
 * So the count comes from the library, not the handle. An open engine is
 * authoritative and answers it directly; a closed one is answered from the
 * mirror the restore left behind.
 */

import * as FileSystem from 'expo-file-system/legacy';

import { getEngine, getRouteDbPath, isEngineReady } from '@/shared/native/engine';
import { readLibraryCount } from '@/shared/native/libraryCount';
import { openLibraryAsync } from '@/shared/storage/routeDbLocation';
import {
  forgetLegacyAthleteIdMirror,
  readDemoLibraryMirror,
  readLegacyAthleteIdMirror,
  readLibraryIdMirror,
  readStoredActivityCountMirror,
  readHoldsAthleteDataMirror,
  rememberStoredActivityCount,
} from '@/shared/storage';
import { DEMO_ATHLETE_ID } from '@/shared/app/AuthStore';
import {
  accountChangeAction,
  getLibraryId,
  isDemoLibrary,
  type AccountChangeAction,
  type LibraryOnDevice,
} from './accountChange';

export async function resolveStoredActivityCount(): Promise<number> {
  if (isEngineReady()) {
    const engine = getEngine();
    return engine ? readLibraryCount(engine) : 0;
  }
  return readStoredActivityCountMirror();
}

/** Whether the library holds any of the athlete's own work, read as the count is. */
async function resolveHoldsAthleteData(): Promise<boolean> {
  if (isEngineReady()) {
    try {
      return getEngine()?.getStats()?.holdsAthleteData === true;
    } catch {
      return false;
    }
  }
  return readHoldsAthleteDataMirror();
}

/**
 * Learns what an older release's library is when the engine is closed and no
 * mirror names it. Releases before the current mirrors wrote none, or wrote
 * the athlete id under another key, and the engine opens only when signed in,
 * so the login screen would read the library as empty. The library is opened
 * off the JavaScript thread, which also runs its upgrade, and the mirrors are
 * written from it. Returns true when a database file is on disk and could not
 * be opened, so what it holds is unknown.
 *
 * A library id with a count above 0 is trusted as it stands. A count of 0
 * beside an id is not: the launch that writes the id writes the count before
 * the first sync has stored anything, so a library filled in that session still
 * reads 0 here. The file is opened to read the count instead.
 */
async function learnClosedLibrary(): Promise<boolean> {
  if (isEngineReady()) return false;
  if ((await readLibraryIdMirror()) && (await readStoredActivityCountMirror()) > 0) return false;
  const engine = getEngine();
  if (!engine) return false;
  const dbPath = getRouteDbPath();
  if (!dbPath) return false;
  try {
    const info = await FileSystem.getInfoAsync(`file://${dbPath}`);
    if (!info.exists) return false;
    if (!(await openLibraryAsync(engine, dbPath))) return true;
  } catch {
    return true;
  }
  await getLibraryId();
  await isDemoLibrary();
  await rememberStoredActivityCount(
    await resolveStoredActivityCount(),
    await resolveHoldsAthleteData()
  );
  await forgetLegacyAthleteIdMirror();
  return false;
}

/**
 * What the device can say about its library, read the same way whether the
 * engine is open or not: the demo marker, the library's own id and its count.
 * A library that cannot be read reads as the older id mirror says, and as full.
 */
export async function readLibraryOnDevice(): Promise<LibraryOnDevice> {
  const unreadable = await learnClosedLibrary();
  const legacyId = unreadable ? await readLegacyAthleteIdMirror() : null;
  const legacyDemo = legacyId === DEMO_ATHLETE_ID;
  const libraryId = await getLibraryId();
  return {
    demo:
      (await isDemoLibrary()) || (unreadable && (legacyDemo || (await readDemoLibraryMirror()))),
    libraryId: libraryId ?? (legacyId && !legacyDemo ? legacyId : null),
    storedActivityCount: await resolveStoredActivityCount(),
    holdsAthleteData: await resolveHoldsAthleteData(),
    unreadable,
  };
}

/** What Try Demo owes whatever is already on the device. */
export async function demoEntryAction(): Promise<AccountChangeAction> {
  return accountChangeAction(await readLibraryOnDevice(), DEMO_ATHLETE_ID);
}
