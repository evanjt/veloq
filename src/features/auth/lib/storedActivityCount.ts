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

import { getEngine, isEngineReady } from '@/shared/native/engine';
import { readLibraryCount } from '@/shared/native/libraryCount';
import { readStoredActivityCountMirror } from '@/shared/storage';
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

/**
 * What the device can say about its library, read the same way whether the
 * engine is open or not: the demo marker, the library's own id and its count.
 */
export async function readLibraryOnDevice(): Promise<LibraryOnDevice> {
  return {
    demo: await isDemoLibrary(),
    libraryId: await getLibraryId(),
    storedActivityCount: await resolveStoredActivityCount(),
  };
}

/** What Try Demo owes whatever is already on the device. */
export async function demoEntryAction(): Promise<AccountChangeAction> {
  return accountChangeAction(await readLibraryOnDevice(), DEMO_ATHLETE_ID);
}
