/**
 * What a sign-in or demo entry owes the library already on the device.
 *
 * A real sign-in never deletes a library: another account's rides stay and the
 * engine reports the change when the source is connected. Entering demo mode
 * over a real library is the one wipe left, and it is confirmed first.
 */

import { settings } from 'veloqrs';
import { i18n } from '@/i18n';
import { getEngine, isEngineReady } from '@/shared/native/engine';
import { DEMO_ATHLETE_ID } from '@/shared/app/AuthStore';
import { ownLibraryId } from '@/shared/app/recordingOwner';
import { adoptsGarminLibrary } from '@/shared/app/storedSession';
import {
  rememberCachedAthleteId,
  readCachedAthleteIdMirror,
  readLibraryIdMirror,
  rememberLibraryId,
  wipeListText,
} from '@/shared/storage';
import { confirmAction } from '@/shared/ui/dialog';

/**
 * Returns the cached athlete id, or null if the device holds no account data.
 *
 * Three sources, in order of confidence. The engine is only initialised in
 * the authenticated branch, so at the login screen on a cold start it is
 * closed and every read answers its empty default for a device that is full
 * of another account's data. The gate is readiness, not the handle: the
 * handle is a singleton that exists from the first require and is never null
 * once the native module loads, so branching on it reads those defaults as
 * facts. A plain sign-out keeps the profile, which answers while the engine
 * is up. The `__athlete_id` setting covers a library without a profile, and
 * the AsyncStorage mirror covers a closed engine or one not yet told whose
 * library it holds. Account deletion removes the profile and mirror.
 */
export async function getCachedAthleteId(): Promise<string | null> {
  const engine = isEngineReady() ? getEngine() : null;
  if (engine) {
    let id: string | undefined;
    try {
      id = settings.getAthleteProfile()?.id || settings.getSetting('__athlete_id');
    } catch {
      // A failed read names no one, and the mirror below is the fallback for that.
      id = undefined;
    }
    if (id) {
      await rememberCachedAthleteId(id);
      return id;
    }
  }
  return readCachedAthleteIdMirror();
}

/** The engine setting holding the library's own id, minted at its first open. */
const LIBRARY_ID_SETTING = '__library_id';

/**
 * The library's own id, or null when the device cannot say.
 *
 * The engine mints it at the library's first open and keeps it whatever
 * source names the library, so it is the answer to "is there a library here
 * that is the athlete's own" where the athlete id answers "whose account". An
 * open engine is read and mirrored; a closed one, which is the login screen on
 * a cold start, answers from the mirror.
 */
export async function getLibraryId(): Promise<string | null> {
  if (isEngineReady()) {
    let id: string | undefined;
    try {
      id = settings.getSetting(LIBRARY_ID_SETTING) || undefined;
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

/** Names the library for `athleteId`, in the engine and in the device mirror a closed engine reads. */
export async function nameLibrary(athleteId: string): Promise<void> {
  const engine = getEngine();
  let previous: string | undefined;
  try {
    previous = settings.getSetting('__athlete_id') || undefined;
  } catch {
    previous = undefined;
  }
  if (engine && previous && adoptsGarminLibrary(previous, athleteId)) {
    // The interrupted-ride backup recorded beside a Garmin library moves with it.
    const { adoptRecordingBackups } = await import('@/features/recording');
    await adoptRecordingBackups(previous, athleteId);
  }
  const libraryId = ownLibraryId();
  if (libraryId && libraryId !== athleteId) {
    // The interrupted-ride backup a files library kept under its own id belongs to this athlete now.
    const { adoptFilesLibraryRecordings } = await import('@/features/recording');
    await adoptFilesLibraryRecordings(athleteId);
  }
  settings.setSetting('__athlete_id', athleteId);
  await rememberCachedAthleteId(athleteId);
}

/**
 * Ends the one-time adoption of an older build's ownerless data before a
 * sign-in names an unnamed library for the incoming athlete. Imported late
 * because the recording feature imports this one.
 */
export async function settleBeforeNamingLibrary(): Promise<void> {
  const { settleOwnerlessAdoptions } = await import('@/features/recording');
  await settleOwnerlessAdoptions();
}

/** What a sign-in or demo entry owes the data already on the device. */
export type AccountChangeAction = 'keep' | 'adopt' | 'wipe' | 'confirm-then-wipe';

/**
 * The one rule three screens ask: the two login paths and `Try demo`.
 *
 * A real account over any real library keeps it, whichever account the library
 * was last synced for. A library with its own id and no athlete id, which is
 * what a library filled from files is, belongs to no account yet, so the first
 * source signed in adopts it with nothing asked.
 *
 * Demo fixtures are not an account. They are generated on demand and the demo
 * banner already discards them without asking, so a sign-in that has to clear
 * them asks nothing either. Try Demo is not a source, so it adopts nothing, and
 * over a real library it asks before it wipes.
 */
export function accountChangeAction(
  cachedAthleteId: string | null,
  incomingAthleteId: string,
  storedActivityCount = 0,
  libraryId: string | null = null
): AccountChangeAction {
  if (cachedAthleteId === incomingAthleteId) return 'keep';
  if (!cachedAthleteId && libraryId && incomingAthleteId !== DEMO_ATHLETE_ID) return 'adopt';
  // A library the device cannot identify, as a closed engine with no mirror
  // leaves it, has only the count as evidence there is anything to lose.
  if (!cachedAthleteId) return storedActivityCount > 0 ? 'confirm-then-wipe' : 'keep';
  if (cachedAthleteId === DEMO_ATHLETE_ID) return 'wipe';
  return incomingAthleteId === DEMO_ATHLETE_ID ? 'confirm-then-wipe' : 'keep';
}

/**
 * Stands in for the athlete of a library the device cannot name, which is
 * what a restore from the login screen leaves until the sign-in stamps it.
 */
export const UNNAMED_LIBRARY = '__unnamed__';

interface ConfirmAccountChangeArgs {
  /** Identifier of the account currently cached, or `UNNAMED_LIBRARY`. */
  cachedAthleteId: string;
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
export function confirmAccountChange(args: ConfirmAccountChangeArgs): Promise<boolean> {
  const { cachedAthleteId } = args;
  const t = i18n.t.bind(i18n);

  const title = t('alerts.accountChangeTitle', {
    defaultValue: 'Different account detected',
  });
  const body =
    cachedAthleteId === UNNAMED_LIBRARY
      ? t('alerts.accountChangeUnknownDemoMessage', {
          defaultValue:
            'This device holds a library from another account. Continuing to demo mode will permanently delete it. To keep it, go back and sign in to that account first.',
        })
      : t('alerts.accountChangeDemoMessage', {
          cachedAthleteId,
          defaultValue:
            'This device has cached data for another account ({{cachedAthleteId}}). Continuing to demo mode will permanently delete that data. To keep it, go back and sign in to that account first.',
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
