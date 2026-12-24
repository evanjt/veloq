import { useEffect } from 'react';

import { activities } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { BODY_STORED_CHANNEL } from '@/shared/native/engineChannels';

interface PulledRideEntry {
  title: string;
  body: string;
  kind?: string;
  replace?: boolean;
}

/** What the hook calls into the features for, handed in by the composition root. */
export interface PulledRideNotifier {
  /** Build the handler for `bodyStored` announcements out of the engine reads and the presenter. */
  createPoster: (deps: {
    readEntry: (activityId: string) => PulledRideEntry | null;
    present: (activityId: string, title: string, body: string, kind?: string) => Promise<void>;
    inTray?: (activityId: string) => Promise<boolean>;
    confirm: (activityId: string, title: string, body: string) => void;
  }) => (payload: unknown) => Promise<unknown>;
  /** Show the tray entry for an activity, opening `/activity/<id>` on a tap. */
  present: (
    activityId: string,
    title: string,
    body: string,
    target: { route: string; activityId: string },
    delaySeconds?: undefined,
    kind?: string
  ) => Promise<void>;
  /** Whether the tray still holds the activity's entry. */
  isInTray?: (activityId: string) => Promise<boolean>;
}

function readEntry(activityId: string): PulledRideEntry | null {
  return activities.pulledRideEntry(activityId);
}

/**
 * Post the entry the engine recorded for a Garmin ride the phone pulled itself.
 * The engine withholds the announcement when a push already announced the ride
 * or notifications are off, and records the plain entry for a ride with nothing
 * to say.
 */
export function usePulledRideNotification({
  createPoster,
  present,
  isInTray,
}: PulledRideNotifier): void {
  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    const post = createPoster({
      readEntry,
      present: (activityId, title, body, kind) =>
        present(
          activityId,
          title,
          body,
          { route: `/activity/${activityId}`, activityId },
          undefined,
          kind
        ),
      ...(isInTray ? { inTray: isInTray } : {}),
      confirm: (activityId, title, body) =>
        activities.confirmPulledRidePosted(activityId, title, body),
    });
    return engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      void post(payload);
    });
  }, [createPoster, present, isInTray]);
}
