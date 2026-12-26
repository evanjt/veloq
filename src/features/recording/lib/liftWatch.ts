/**
 * The watch link belongs to the live lift, not to the screen that shows it. It is followed at
 * launch when the engine holds a lift the watch can still change, and each change the watch makes
 * is applied here: the lock-screen surfaces are drawn from it, and a stop ends them and the link.
 * Screens only draw what the watch changed.
 */

import { strength, type FfiLiveStrengthOutcome, type FfiLiveStrengthSession } from 'veloqrs';

import { debug } from '@/shared/debug/debug';
import { getEngine } from '@/shared/native/engine';

import { holdLiveLiftActions } from './recordingNotification';
import {
  drawStrengthSurfaces,
  endStrengthSurfaces,
  settleStrengthSurfaces,
} from './strengthSurfaces';
import {
  followStrengthWatch,
  isFollowingStrengthWatch,
  onStrengthWatchOutcome,
} from './strengthWatch';

const log = debug.create('LiftWatch');

let applying = false;
let unsubscribeEngine: (() => void) | null = null;

/**
 * A lift stopped elsewhere, as in a linked browser, is announced on the engine's strength channel.
 * With no lift screen open nothing else reads it, so the link's owner takes down the countdown and
 * keeps the link, as for a stop on the phone: the review closes it.
 */
function settleOnEngineChange(): void {
  if (!isFollowingStrengthWatch()) return;
  try {
    settleStrengthSurfaces(strength.getLiveStrengthSession() ?? null);
  } catch (e) {
    log.warn('live lift read failed:', e);
  }
}

/**
 * Apply a change the watch made to the lift. A running lift is drawn on the lock screen. A stopped
 * one is settled by the pause rule: a pause from the watch ends the countdown and keeps the link,
 * any other stop from the watch ends both.
 */
export function applyWatchOutcome(outcome: FfiLiveStrengthOutcome): void {
  if (outcome.session.endedAt == null) drawStrengthSurfaces(outcome.session, outcome.focus);
  else if (outcome.session.watchPausedAt != null) settleStrengthSurfaces(outcome.session);
  else endStrengthSurfaces();
}

/** Follow the live lift on the watch, each change it makes applied whichever screen is open. */
export function followLiftOnWatch(): void {
  if (!applying) {
    applying = true;
    onStrengthWatchOutcome(applyWatchOutcome);
  }
  if (!unsubscribeEngine) {
    unsubscribeEngine = getEngine()?.subscribe('strength', settleOnEngineChange) ?? null;
  }
  followStrengthWatch();
}

/** A lift the watch can still change: one running, or one the watch holds paused. */
function watchCanChange(session: FfiLiveStrengthSession | null): boolean {
  return session != null && (session.endedAt == null || session.watchPausedAt != null);
}

/**
 * Follow the watch for a lift the engine holds, as at launch once the engine is open and the app
 * is in front. A link already followed is left as it is.
 */
export function followLiveLiftOnWatch(): void {
  let session: FfiLiveStrengthSession | null;
  try {
    session = strength.getLiveStrengthSession() ?? null;
  } catch (e) {
    log.warn('live lift read failed:', e);
    return;
  }
  // A Finish pressed while no process ran waits in the queue until a listener drains it.
  if (session != null && session.endedAt == null) holdLiveLiftActions();
  if (isFollowingStrengthWatch()) return;
  if (watchCanChange(session)) followLiftOnWatch();
}
