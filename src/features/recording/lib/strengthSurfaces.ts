/**
 * The lock-screen surfaces of the live strength workout: the Android notification, the iPhone card
 * and the rest-end alert. They last as long as the workout, not the screen that draws them, so
 * stopping, finishing or discarding the workout is what ends them.
 */

import { strength } from 'veloqrs';

import { clearRecordingNotification } from './recordingNotification';
import { endStrengthLiveActivity } from './liveActivity/controller';
import { createRestAlert, notificationRestAlertPort } from './liveActivity/restAlert';
import { stopStrengthWatch } from './strengthWatch';

/** The one pending rest alert, held here so it can be cancelled after its screen is gone. */
export const strengthRestAlert = createRestAlert(notificationRestAlertPort);

export function endStrengthSurfaces(): void {
  // The link to the watch goes first: its service holds the notification cleared next.
  stopStrengthWatch();
  clearRecordingNotification();
  endStrengthLiveActivity();
  void strengthRestAlert.clear();
}

/** Drop the live workout and everything in it, with its lock-screen surfaces. */
export function discardStrengthSession(): void {
  strength.discardLiveStrengthSession();
  endStrengthSurfaces();
}
