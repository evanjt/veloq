import { strength } from 'veloqrs';

import { settleStrengthSurfaces } from '@/features/recording/lib/strengthSurfaces';
import { strengthWatchChanged } from '@/features/recording/lib/strengthWatch';
import { announceLiveStrengthStopped } from '@/features/recording/lib/liveStrengthStopped';
import { returnToLiveSession } from '@/shared/app/navigation';
import { debug } from '@/shared/debug/debug';

const log = debug.create('StrengthSession');

/**
 * Stop the live lift for review, as Finish on the lift screen does, and open the screen that
 * shows the review. The notification's Finish button calls this, and it can arrive with no screen
 * mounted, so the lift is stopped before the screen is asked for.
 *
 * `session` is the lift the press was posted for, which is when it started. A press that names a
 * lift that is over, or another one, is dropped. `pressedAt` is when the button was pressed, in
 * epoch ms, for a press drained after the process that took it was gone: the lift ends then, not
 * when the queue was read.
 */
export function endStrengthSession(session?: number, pressedAt?: number): void {
  try {
    const live = strength.getLiveStrengthSession();
    if (!live || live.endedAt != null) return;
    if (session !== undefined && live.startedAt !== session) return;
    const now = Date.now() / 1000;
    const pressed = pressedAt === undefined ? now : pressedAt / 1000;
    // A press stamped before the lift began or after now is a clock that moved: use the read.
    const at = pressed >= (live.startedAt ?? 0) && pressed <= now ? pressed : now;
    const outcome = strength.editLiveStrengthSession({ kind: 'Stop' }, at);
    if (!outcome) return;
    settleStrengthSurfaces(outcome.session);
    announceLiveStrengthStopped(outcome);
    strengthWatchChanged();
  } catch (error) {
    log.warn('could not stop the lift from its notification', error);
    return;
  }
  try {
    returnToLiveSession('/recording/WeightTraining');
  } catch (error) {
    log.warn('lift stopped, but could not open its review', error);
  }
}
