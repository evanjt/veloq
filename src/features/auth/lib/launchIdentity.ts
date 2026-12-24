/**
 * What launch owes the library already on disk, and in what order.
 *
 * Launch opens the library, finds out whether it holds demo fixtures, and
 * only then may start anything that writes: the launch sync, the elevation
 * backfill and the detector cutover all carry the signed-in athlete's
 * credentials.
 */

import { DEMO_ATHLETE_ID } from '@/shared/app/source';

/** The two shapes launch can find, once the engine is open. */
type LaunchIdentityAction = 'proceed' | 'wipe-then-proceed';

/**
 * What library is on disk against who signed in.
 *
 * A real account over a real library proceeds with every row kept, whoever
 * the library was last synced for: the engine reports the change when the
 * source is connected. Only demo fixtures left over by a force-quit are
 * cleared, because they are generated on demand and belong to no account.
 */
export function launchIdentityAction(
  demoLibrary: boolean,
  credentialsAthleteId: string | null | undefined,
  authMethod?: string | null
): LaunchIdentityAction {
  if (!demoLibrary) return 'proceed';
  // A files session names no athlete, but its library is the athlete's own from the first import.
  if (!credentialsAthleteId) return authMethod === 'files' ? 'wipe-then-proceed' : 'proceed';
  return credentialsAthleteId === DEMO_ATHLETE_ID ? 'proceed' : 'wipe-then-proceed';
}

interface LaunchIdentitySteps {
  /** Empty the library and re-open it. Resolves once the wipe has finished. */
  wipe: () => Promise<void>;
  /** Re-open the database, off the JavaScript thread. Resolves to whether it opened. */
  reopen: () => Promise<boolean>;
  /**
   * Everything launch does once the library's identity is settled: the sync,
   * the backfill, the cutover, and the stores seeded from the engine.
   */
  proceed: () => void;
}

/**
 * Run the steps in the order the action calls for, and report whether launch
 * proceeded before returning. It does not when a wipe's re-open fails.
 */
export async function completeLaunchIdentity(
  action: LaunchIdentityAction,
  steps: LaunchIdentitySteps
): Promise<boolean> {
  if (action === 'wipe-then-proceed') {
    await steps.wipe();
    if (!(await steps.reopen())) return false;
  }
  steps.proceed();
  return true;
}
