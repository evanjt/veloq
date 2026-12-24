import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { BODY_STORED_CHANNEL } from '@/shared/native/engineChannels';
import { queryKeys } from '@/shared/query/queryKeys';

/**
 * Marks the reads that a screen does not keep subscribed while it is closed.
 *
 * A screen's own channel subscription ends when the screen unmounts, and a
 * query with no observer is only marked out of date, not refetched. The app
 * mounts this once, beside the sync, so a read held from an earlier visit is
 * marked when its data changes and refetches when the next visit mounts it.
 */
export function useClosedScreenInvalidation(): void {
  useEngineChannel('activities', queryKeys.charts.bestEfforts.all);
  useEngineChannel(BODY_STORED_CHANNEL, queryKeys.wellness.all, 'wellness');

  // Reads held with no clock expiry, each marked by the channel that changes its answer.
  useEngineChannel('activities', queryKeys.activities.filterBounds);
  useEngineChannel('activities', queryKeys.activities.libraryLabels);
  useEngineChannel('activities', queryKeys.activities.dateSpan);
  useEngineChannel('activities', queryKeys.calendar.oldestDate);
  useEngineChannel('activities', queryKeys.profile.athlete);
  useEngineChannel('fitParsed', queryKeys.strength.all);
  // A stored activity brings its sets too. An open exercise page refetches with its rows in place.
  useEngineChannel('activities', queryKeys.strength.all);
  // A source connected or removed changes whether the stored plan is offered.
  useEngineChannel(BODY_STORED_CHANNEL, queryKeys.calendar.eventsAll, 'calendar');
  // A removed source takes its name and sex from the athlete profile with it.
  useEngineChannel('settings', queryKeys.profile.athlete);
  useEngineChannel('settings', queryKeys.calendar.eventsAll);
  useEngineChannel('settings', queryKeys.calendar.todayPlanLinesAll);
  // The athlete's own week plan changed, here or on a linked computer.
  useEngineChannel('calendar', queryKeys.calendar.todayPlanLinesAll);
  useEngineChannel('calendar', queryKeys.calendar.eventsAll);
  // A source's planned workouts that sync in carry their own lines of the plan.
  useEngineChannel(BODY_STORED_CHANNEL, queryKeys.calendar.todayPlanLinesAll, 'calendar');
}
