import type { RoutePath } from '@/shared/app/navigation';
import type { RecordingStatus } from '../types';
import type { ActivityType } from '@/types';

/**
 * Where a way back into the session under way leads. A stopped ride is still
 * a session: it is unsaved, and review is the only screen that can save or
 * discard it. A stopped ride the library already holds is saved, and there is
 * nothing to return to. A ride in the store comes before a live strength
 * workout. Null when there is nothing to return to.
 */
export function sessionReturnRoute({
  status,
  activityType,
  savedToLibrary = false,
  strengthLive = false,
}: {
  status: RecordingStatus;
  activityType: ActivityType | null;
  savedToLibrary?: boolean;
  /** The engine holds a live strength workout, which the recording store does not. */
  strengthLive?: boolean;
}): RoutePath | null {
  if (status === 'stopped' && !savedToLibrary) return '/recording/review';
  if ((status === 'recording' || status === 'paused') && activityType) {
    return `/recording/${activityType}`;
  }
  return strengthLive ? '/recording/WeightTraining' : null;
}
