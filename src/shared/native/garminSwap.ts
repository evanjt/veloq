/**
 * The engine's Garmin file swap calls, behind the shared engine layer so a
 * feature does not reach the engine itself.
 */

import { sync } from 'veloqrs';

/** What the activity offers from Garmin. Makes no request. */
export const garminSwapState = (activityId: string) => sync.garminSwapState(activityId);

/** Compare Garmin's file with intervals.icu's and remember the answer. */
export const garminSwapCheck = (activityId: string) => sync.garminSwapCheck(activityId);

/** What the last check found: both files and the fields only Garmin's holds. */
export const garminSwapMatch = (activityId: string) => sync.garminSwapMatch(activityId);

/** Replace intervals.icu's file for the activity with Garmin's original. */
export const garminSwapReplace = (activityId: string) => sync.garminSwapReplace(activityId);

/** Put the file intervals.icu held before the swap back. */
export const garminSwapUndo = (activityId: string) => sync.garminSwapUndo(activityId);

/** What the lift offers for its Garmin copy on intervals.icu. Makes no request. */
export const garminUpdateState = (activityId: string) => sync.garminUpdateState(activityId);

/** Put the phone's sets into intervals.icu's Garmin copy of the lift. Undo is `garminSwapUndo`. */
export const garminUpdateSend = (activityId: string) => sync.garminUpdateSend(activityId);
