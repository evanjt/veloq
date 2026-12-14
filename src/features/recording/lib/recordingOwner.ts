import { FfiSourceKind, type FfiLibrarySourceEntry, settings } from 'veloqrs';
import { useAuthStore } from '@/shared/app/AuthStore';
import { isEngineReady } from '@/shared/native/engine';

/** The engine setting holding the library's own id, minted at its first open. */
const LIBRARY_ID_SETTING = '__library_id';

interface OwnerInputs {
  authMethod: string | null;
  athleteId: string | null;
}

/**
 * Whose a recording, its backup and its live session are: the library's own
 * id, whatever source names it, so a sign-in never moves them. Null when
 * nobody is signed in or the library is not open.
 */
function recordingOwnerFor({ authMethod, athleteId }: OwnerInputs): string | null {
  if (!athleteId && authMethod !== 'files') return null;
  return ownLibraryId();
}

/**
 * The library's own id, whatever account is signed in, or null when the
 * library is not open.
 */
export function ownLibraryId(): string | null {
  if (!isEngineReady()) return null;
  try {
    return settings.getSetting(LIBRARY_ID_SETTING) || null;
  } catch {
    // empty-on-error: an unreadable library names nobody, and nothing records into it.
    return null;
  }
}

/**
 * The intervals.icu account the engine holds connected, which is what a saved
 * recording is stamped with. Null when no intervals.icu source is connected,
 * as in a files library or a Garmin one, or when the library cannot be read.
 */
export function connectedIntervalsAccount(): string | null {
  if (!isEngineReady()) return null;
  try {
    const sources: FfiLibrarySourceEntry[] = settings.getLibrarySources() ?? [];
    const source = sources.find((entry) => entry.kind === FfiSourceKind.Intervals && entry.enabled);
    return source?.accountRef?.trim() || null;
  } catch {
    // empty-on-error: an unreadable library has no connected account to stamp a recording with.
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
