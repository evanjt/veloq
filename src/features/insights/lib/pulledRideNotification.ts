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

interface PulledRideEntry {
  title: string;
  body: string;
  /** The registry kind that names the entry's channel, absent for an entry from before the engine said. */
  kind?: string;
  /** An update of an entry the platform already confirmed, shown only while that entry is in the tray. */
  replace?: boolean;
}

interface PulledRideDeps {
  /** The title and body the engine recorded for the ride, or null when it recorded none. */
  readEntry: (activityId: string) => PulledRideEntry | null | Promise<PulledRideEntry | null>;
  present: (activityId: string, title: string, body: string, kind?: string) => Promise<void>;
  /** Whether the tray still holds the ride's entry. Absent where the platform cannot say. */
  inTray?: (activityId: string) => Promise<boolean>;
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
      // An update of an entry the platform confirmed changes that entry in the
      // tray and nothing else: one the athlete dismissed is not brought back,
      // and the update is settled as not shown.
      const shown =
        entry.replace && deps.inTray ? await deps.inTray(activityId) : true;
      if (shown) await deps.present(activityId, entry.title, entry.body, entry.kind);
      posted.set(activityId, wording);
      try {
        await deps.confirm(activityId, entry.title, entry.body);
      } catch {
        // The entry is in the tray; an unconfirmed ride is offered again at the
        // next registration and this handler will not present it twice.
      }
      return shown;
    } catch {
      return false;
    } finally {
      inFlight.delete(activityId);
    }
  };
}
