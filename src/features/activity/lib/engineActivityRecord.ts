import { activities, sync, type ActivityAbsence, type ActivityRecord } from 'veloqrs';
import { dayEndEpochSeconds, dayStartEpochSeconds } from '@/shared/time/startDate';
import type { FeedCard } from '../types';

/**
 * The stored activity for one id, typed by the engine.
 *
 * `activity_bodies` is keyed by `activity_id`, so this is a primary-key read.
 * It is named for the one activity rather than for the window that contains
 * its day: the window read returns every body in range and leaves the caller
 * parsing all of them to find one, which on a 490-activity library is 490
 * `JSON.parse` calls on the JS thread, repeated on every sync event that
 * invalidates the query.
 */
export function readActivityRecord(id: string): ActivityRecord | null {
  if (!id) return null;
  return activities.getActivityRecord(id) ?? null;
}

/**
 * Why an activity with no record cannot be opened: removed, or its details
 * damaged beyond repair. Null when a download may still fill it. A read that
 * fails is not an absence, so it answers null and the screen keeps waiting.
 */
export function readActivityAbsence(id: string): ActivityAbsence | null {
  if (!id) return null;
  try {
    return activities.getActivityAbsence(id) ?? null;
  } catch {
    // empty-on-error: a failed read is not an absence, so the screen keeps waiting for the record.
    return null;
  }
}

/**
 * The feed's cards over an inclusive date window, newest first, typed by the
 * engine. Empty when the engine is not open.
 */
export function readFeedCards(oldest: string, newest: string): FeedCard[] {
  return activities.getFeedCards(
    dayStartEpochSeconds(oldest),
    dayEndEpochSeconds(newest)
  ) as FeedCard[];
}

/**
 * Ask the engine to ready one activity again: fetch and store the bodies it
 * still lacks. Settles when the engine has finished, whether or not the
 * activity is ready, because the engine owns the "couldn't sync" mark and
 * clears it only when the activity next readies cleanly.
 */
export async function retryActivitySync(id: string): Promise<void> {
  if (!id) return;
  await sync.readyActivityBodies(id);
}
