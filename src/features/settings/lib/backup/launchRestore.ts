/**
 * The order the restores run in on a signed-in launch.
 *
 * A backup picked before signing in goes first and answers the offer, then one
 * opened into the app from outside while it launched. A library still empty
 * after both is offered the newest backup that can be seen, the device
 * backup's record zip among them, and nothing from any of them is applied
 * before the athlete taps Restore. While Veloq is locked the offer waits for the unlock, and an
 * opened backup's question waits the same way inside its own restore.
 */

import type { TFunction } from 'i18next';

import { whenUnlocked } from '@/shared/app/appLock';

import { applyHeldImport } from '../heldImport';
import { applyOpenedFile } from './openedBackup';
import { offerRestorePrompt } from './restorePrompt';

/** `launchCount` is the library count read before the launch sync stores any, null when unread. */
export async function runLaunchRestores(
  launchCount: number | null,
  t: TFunction,
  isCurrent: () => boolean
): Promise<void> {
  await applyHeldImport(t);
  await applyOpenedFile(t);
  await whenUnlocked();
  await offerRestorePrompt(launchCount, isCurrent);
}
