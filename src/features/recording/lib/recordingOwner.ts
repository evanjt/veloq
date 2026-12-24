import { FfiSourceKind, type FfiLibrarySourceEntry, settings } from 'veloqrs';
import { useAuthStore } from '@/shared/app/AuthStore';
import { isEngineReady } from '@/shared/native/engine';
import { readLibraryId } from '@/shared/native/libraryId';
import { readLibraryIdMirror } from '@/shared/storage/libraryMirror';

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
  try {
    return readLibraryId();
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

/**
 * The intervals.icu account the library was made for, read from its source row
 * whether or not that row is enabled, since a credential that has gone leaves
 * the row disabled and the account's own unfinished work still theirs. Null
 * when the library has no such row or cannot be read.
 */
export function libraryIntervalsAccount(): string | null {
  try {
    const sources: FfiLibrarySourceEntry[] = settings.getLibrarySources() ?? [];
    const source = sources.find((entry) => entry.kind === FfiSourceKind.Intervals);
    return source?.accountRef?.trim() || null;
  } catch {
    // empty-on-error: an unreadable library names no account, and nothing is adopted on a guess.
    return null;
  }
}

export function recordingOwnerId(): string | null {
  return recordingOwnerFor(useAuthStore.getState());
}

/**
 * The owner for a runtime that renders no layout, where nothing has opened the
 * engine: the library id the open engine holds, else the mirror written where it
 * was open. Null when nobody is signed in or no library id is known.
 */
export async function resolveRecordingOwner(): Promise<string | null> {
  const owner = recordingOwnerId();
  if (owner) return owner;
  const { authMethod, athleteId } = useAuthStore.getState();
  if (!athleteId && authMethod !== 'files') return null;
  if (isEngineReady()) return null;
  return readLibraryIdMirror();
}

/** The signed-in recording owner, re-read when the session changes. */
export function useRecordingOwner(): string | null {
  return useAuthStore((s) => recordingOwnerFor(s));
}
