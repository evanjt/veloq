/**
 * The lock-screen surfaces of the live strength workout: the Android notification, the iPhone card
 * and the rest-end alert. They last as long as the workout, not the screen that draws them, so
 * stopping, finishing or discarding the workout is what ends them.
 */

import { strength, type FfiFocusState, type FfiLiveStrengthSession } from 'veloqrs';

import { i18n } from '@/i18n';

import {
  clearRecordingNotification,
  holdStrengthNotification,
  updateStrengthNotification,
  type HeldStrengthKind,
} from './recordingNotification';
import { endStrengthLiveActivity, pushStrengthLiveActivity } from './liveActivity/controller';
import { createRestAlert, notificationRestAlertPort } from './liveActivity/restAlert';
import { buildStrengthContentState } from './liveActivity/strengthContentState';
import { focusNames, focusSetText, type FocusNames, type FocusTranslate } from './strengthFocus';
import { endStrengthWatch } from './strengthWatch';

/** The one pending rest alert, held here so it can be cancelled after its screen is gone. */
const strengthRestAlert = createRestAlert(notificationRestAlertPort);

const translate: FocusTranslate = (key, fallback, values) =>
  (i18n.t as unknown as FocusTranslate)(key, fallback, values);

/**
 * Draw the lift the engine answered on the lock screen: the notification, the iPhone card and the
 * one rest-end alert of both platforms, all from the same focus read. With no lift, or no set in
 * hand, the card and the alert come down.
 */
export function drawStrengthSurfaces(
  session: FfiLiveStrengthSession | null,
  focus: FfiFocusState | null,
  names: FocusNames = session ? focusNames(session) : { current: '', previous: null, next: null }
): void {
  if (!session || !focus) clearRecordingNotification();
  else updateStrengthNotification(focus, names, session.startedAt ?? 0);

  const now = Date.now();
  const state = session ? buildStrengthContentState(focus, names, now, translate) : null;
  if (!state || !focus?.current) {
    endStrengthLiveActivity();
    void strengthRestAlert.clear();
    return;
  }
  pushStrengthLiveActivity(state, 'WeightTraining');
  const title = translate('strength.focus.nextSet', 'Next: {{set}}', {
    set: `${names.current} · ${focusSetText(focus.current, translate)}`,
  });
  void strengthRestAlert.sync(state.restEndsAt, now, title);
}

/**
 * The lift's countdown on the lock screen: its notification, its card and its rest alert. A lift
 * that keeps its link up has a service whose notification stays, so that one says what it is kept
 * for instead of going.
 */
function endStrengthCountdown(held?: { kind: HeldStrengthKind; session: number }): void {
  if (held) holdStrengthNotification(held.kind, held.session);
  else clearRecordingNotification();
  endStrengthLiveActivity();
  void strengthRestAlert.clear();
}

export function endStrengthSurfaces(): void {
  // The link to the watch goes first: its service holds the notification cleared next. A
  // finished or discarded lift tells the watch it is over before the link stops.
  endStrengthWatch();
  endStrengthCountdown();
}

/**
 * The surfaces a session the engine answered leaves standing. A lift that is stopped takes down
 * its countdown only, whoever stopped it: the review can still undo the stop, and the watch is
 * told the lift is over when it is saved or discarded, so the link stays up until then. A lift
 * the watch paused is held the same way. A running lift leaves them as they are. The link closes
 * on a finish, a discard, a sign-out or a stop from the watch, which `endStrengthSurfaces` does.
 */
export function settleStrengthSurfaces(session: FfiLiveStrengthSession | null | undefined): void {
  if (session?.endedAt == null) return;
  endStrengthCountdown({
    kind: session.watchPausedAt != null ? 'paused' : 'review',
    session: session.startedAt ?? 0,
  });
}

/** Drop the live workout and everything in it, with its lock-screen surfaces. */
export function discardStrengthSession(): void {
  strength.discardLiveStrengthSession();
  endStrengthSurfaces();
}
