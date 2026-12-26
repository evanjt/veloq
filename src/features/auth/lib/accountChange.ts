/**
 * What a sign-in or demo entry owes the library already on the device.
 *
 * A real sign-in never deletes a library: another account's rides stay and the
 * engine reports the change when the source is connected. Entering demo mode
 * over a real library is the one wipe left, and it is confirmed first.
 */

import { settings } from 'veloqrs';
import { i18n } from '@/i18n';
import { isEngineReady } from '@/shared/native/engine';
import { readLibraryId } from '@/shared/native/libraryId';
import { DEMO_ATHLETE_ID } from '@/shared/app/AuthStore';
import {
  DEMO_LIBRARY_SETTING,
  readDemoLibraryMirror,
  readLibraryIdMirror,
  rememberDemoLibrary,
  rememberLibraryId,
  wipeListText,
} from '@/shared/storage';
import { confirmAction } from '@/shared/ui/dialog';

/**
 * The library's own id, or null when the device cannot say.
 *
 * The engine mints it at the library's first open and keeps it whatever
 * source names the library, so it is the answer to "is there a library here
 * that is the athlete's own". An open engine is read and mirrored; a closed
 * one, which is the login screen on a cold start, answers from the mirror.
 */
export async function getLibraryId(): Promise<string | null> {
  if (isEngineReady()) {
    let id: string | undefined;
    try {
      id = readLibraryId() ?? undefined;
    } catch {
      // A failed read names nothing, and the mirror below is the fallback.
      id = undefined;
    }
    if (id) {
      await rememberLibraryId(id);
      return id;
    }
  }
  return readLibraryIdMirror();
}

/**
 * Whether the library on the device holds the demo fixtures.
 *
 * The gate is readiness, not the handle: the handle is a singleton that exists
 * from the first require, and a closed one answers every read with its empty
 * default. An open engine answers from the marker and mirrors a set one; a
 * closed one, or a read that fails, answers from the mirror.
 */
export async function isDemoLibrary(): Promise<boolean> {
  if (isEngineReady()) {
    let marked: boolean | undefined;
    try {
      marked = settings.getSetting(DEMO_LIBRARY_SETTING) === '1';
    } catch {
      // A failed read says nothing, and the mirror below is the fallback.
      marked = undefined;
    }
    if (marked) await rememberDemoLibrary();
    if (marked !== undefined) return marked;
  }
  return readDemoLibraryMirror();
}

/**
 * Ends the one-time adoption of an older build's ownerless data before a
 * sign-in adds the first source to a library. Imported late because the
 * recording feature imports this one.
 */
export async function settleBeforeNamingLibrary(): Promise<void> {
  const { settleOwnerlessAdoptions } = await import('@/features/recording');
  await settleOwnerlessAdoptions();
}

/** What a sign-in or demo entry owes the data already on the device. */
export type AccountChangeAction = 'keep' | 'adopt' | 'wipe' | 'confirm-then-wipe';

/** What the device can say about the library on it, open engine or not. */
export interface LibraryOnDevice {
  /** The library holds the demo fixtures, by the marker the demo seed writes. */
  demo: boolean;
  /** The library's own id, or null when the device holds none it can read. */
  libraryId: string | null;
  /** How many activities it holds, 0 when the device cannot say. */
  storedActivityCount: number;
  /**
   * Any row of the athlete's own work is held, a plan line or a saved workout
   * as much as an activity. It is full whatever the count says.
   */
  holdsAthleteData?: boolean;
  /**
   * A database file is on disk and could not be opened to be read, so what it
   * holds is unknown and counts as full.
   */
  unreadable?: boolean;
}

/**
 * The one rule three screens ask: the two login paths and `Try demo`.
 *
 * A real account over any real library keeps it, whichever accounts the
 * library already holds: a library with its own id is adopted with nothing
 * asked. One the device cannot identify, as a closed engine with no mirror
 * leaves it, has only the count as evidence there is anything to lose, so a
 * full one is kept only on the athlete's say-so.
 *
 * Demo fixtures are not an account. They are generated on demand and the demo
 * banner already discards them without asking, so a sign-in that has to clear
 * them asks nothing either. Try Demo is not a source, so it adopts nothing: it
 * keeps a demo library, and over a real one with activities it asks before it
 * wipes.
 */
export function accountChangeAction(
  library: LibraryOnDevice,
  incomingAthleteId: string
): AccountChangeAction {
  const full =
    library.storedActivityCount > 0 ||
    library.holdsAthleteData === true ||
    library.unreadable === true;
  if (incomingAthleteId === DEMO_ATHLETE_ID) {
    return !library.demo && full ? 'confirm-then-wipe' : 'keep';
  }
  if (library.demo) return 'wipe';
  if (library.libraryId) return 'adopt';
  return full ? 'confirm-then-wipe' : 'keep';
}

/**
 * Asks before demo mode replaces a real library, in a Promise<boolean>.
 * Resolves `true` if the user accepts the destructive action (cached data will
 * be wiped), `false` if they back out, by Cancel or by dismissing the dialog.
 *
 * Use the result to gate a `clearAccountData(queryClient)` call. Do NOT
 * proceed with the demo entry on `false` - keep the caller on the current
 * screen.
 */
export function confirmAccountChange(): Promise<boolean> {
  const t = i18n.t.bind(i18n);

  const title = t('alerts.demoLibraryTitle', {
    defaultValue: 'Your library is on this phone',
  });
  const body = t('alerts.accountChangeUnknownDemoMessage', {
    defaultValue: 'Demo mode permanently deletes it. To keep it, go back and open it first.',
  });
  const deleted = wipeListText('deleted', t);
  const continueLabel = t('alerts.accountChangeContinue', {
    defaultValue: 'Continue and delete',
  });
  const cancelLabel = t('common.cancel');

  return new Promise((resolve) => {
    confirmAction({
      title,
      message: `${body}\n\n${deleted}`,
      confirmLabel: continueLabel,
      cancelLabel,
      destructive: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}
