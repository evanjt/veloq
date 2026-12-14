import { settings } from 'veloqrs';
import { useAuthStore } from '@/shared/app/AuthStore';
import { isEngineReady } from '@/shared/native/engine';

/** The engine setting holding the library's own id, minted at its first open. */
const LIBRARY_ID_SETTING = '__library_id';

interface OwnerInputs {
  authMethod: string | null;
  athleteId: string | null;
}

/**
 * Who a recording, its backup and its saved row belong to. An account names
 * its athlete; a library filled from files has no account, so the library's
 * own id names it. Null when nobody is signed in or the library is not open.
 */
function recordingOwnerFor({ authMethod, athleteId }: OwnerInputs): string | null {
  if (athleteId) return athleteId;
  if (authMethod !== 'files') return null;
  return ownLibraryId();
}

/**
 * The library's own id, whatever account is signed in, or null when the
 * library is not open. Rides stamped with it are the ones an intervals.icu
 * sign-in adopts.
 */
export function ownLibraryId(): string | null {
  if (!isEngineReady()) return null;
  try {
    return settings.getSetting(LIBRARY_ID_SETTING) || null;
  } catch {
    // An unreadable library names nobody, and nothing records into it.
    return null;
  }
}

export function recordingOwnerId(): string | null {
  return recordingOwnerFor(useAuthStore.getState());
}

/** The signed-in recording owner, re-read when the session changes. */
export function useRecordingOwner(): string | null {
  return useAuthStore((s) => recordingOwnerFor(s));
}
