import { openSheet } from '@/shared/app/sheetRequest';

export interface RecoveryKeySheetInput {
  /**
   * Called with each key typed. False keeps the sheet open and says the key
   * does not open the backup. True closes it.
   */
  attempt: (typed: string) => Promise<boolean>;
  /**
   * Offer Start without it after "I don't have this key". Set only for the
   * first-launch restore, where the library can begin empty.
   */
  startWithout?: boolean;
  /** When the backup was written, as an ISO string, where the file or offer gives it. */
  writtenAt?: string | undefined;
}

/** How the sheet closed when a key opened the backup or the athlete chose to start without it. */
export type RecoveryKeySheetResult = 'opened' | 'startWithout';

/** The first-launch restore now asking, or null for any other restore. */
let firstLaunch: { startedWithout: boolean } | null = null;

/**
 * Ask for the recovery key in its sheet. False when the athlete cancels or
 * starts without the backup, which refuses the restore.
 */
export async function askRecoveryKey(
  attempt: RecoveryKeySheetInput['attempt'],
  writtenAt?: string
): Promise<boolean> {
  const scope = firstLaunch;
  const input: RecoveryKeySheetInput = scope
    ? { attempt, writtenAt, startWithout: true }
    : { attempt, writtenAt };
  const result = await openSheet('sheets/recovery-key', input);
  if (result.kind !== 'selected') return false;
  if (result.value === 'startWithout') {
    if (scope) scope.startedWithout = true;
    return false;
  }
  return true;
}

/**
 * Run the first-launch restore so its recovery key sheet offers Start without
 * it. Resolves `{ startedWithout: true }` when the athlete chose that, which
 * ends the restore with nothing changed and no backup removed. Any other
 * failure is rethrown.
 */
export async function offerFirstLaunchRestore<T>(
  run: () => Promise<T>
): Promise<{ result: T } | { startedWithout: true }> {
  const scope = { startedWithout: false };
  firstLaunch = scope;
  try {
    return { result: await run() };
  } catch (error) {
    if (scope.startedWithout) return { startedWithout: true };
    throw error;
  } finally {
    firstLaunch = null;
  }
}
