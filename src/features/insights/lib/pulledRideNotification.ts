/**
 * The post-ride notification for a Garmin ride the phone pulled itself.
 *
 * The engine decides the ride is owed an entry (notifications on, no push
 * announced the same Garmin id) and says so on `bodyStored` with the kind
 * `ride_notification`. This posts it, with the text the push path builds, once
 * per ride, then confirms it to the engine, which holds the ride as owed until
 * then.
 */

const RIDE_NOTIFICATION_KIND = 'ride_notification';

export interface PulledRideEntry {
  title: string;
  body: string;
}

interface PulledRideDeps {
  /** The title and body the engine recorded for the ride, or null when it recorded none. */
  readEntry: (activityId: string) => PulledRideEntry | null | Promise<PulledRideEntry | null>;
  present: (activityId: string, title: string, body: string) => Promise<void>;
  /** Tell the engine the entry was presented, so the ride stops being owed. */
  confirm: (activityId: string, title: string, body: string) => void | Promise<void>;
}

/**
 * A handler for `bodyStored` announcements. Resolves true when it posted an
 * entry. A ride already posted by this handler is not posted again with the
 * same title and body, and one whose post failed may be tried again. An entry
 * the engine rewrote since (a section found after the first was posted)
 * replaces the tray's entry for the ride.
 */
export function createPulledRidePoster(deps: PulledRideDeps) {
  const posted = new Map<string, string>();
  const inFlight = new Set<string>();

  return async (payload: unknown): Promise<boolean> => {
    const { kind, activityId } = (payload ?? {}) as { kind?: unknown; activityId?: unknown };
    if (kind !== RIDE_NOTIFICATION_KIND || typeof activityId !== 'string' || !activityId) {
      return false;
    }
    if (inFlight.has(activityId)) return false;

    inFlight.add(activityId);
    try {
      const entry = await deps.readEntry(activityId);
      if (!entry || !entry.title.trim()) return false;
      const wording = JSON.stringify([entry.title, entry.body]);
      if (posted.get(activityId) === wording) return false;
      await deps.present(activityId, entry.title, entry.body);
      posted.set(activityId, wording);
      try {
        await deps.confirm(activityId, entry.title, entry.body);
      } catch {
        // The entry is in the tray; an unconfirmed ride is offered again at the
        // next registration and this handler will not present it twice.
      }
      return true;
    } catch {
      return false;
    } finally {
      inFlight.delete(activityId);
    }
  };
}
