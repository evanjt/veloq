/**
 * Reads workouts from Apple Health and hands each to the engine, which
 * decides whether the library already holds the ride.
 *
 * The native module returns a page as it joined it: each session as JSON text
 * the engine parses, the ids of deleted workouts, the anchor that follows and
 * whether more wait. The platform is a port, so the read logic holds no native
 * import. A read asks for one page of changes after the stored anchor (none on
 * a first read), stores every session of the page as it is, applies the page's
 * deletions, and only then keeps the page's anchor. A page that fails to store
 * leaves the anchor where the last good page put it, so the next read starts
 * at the failure. A session the engine already holds is a repeat it absorbs.
 *
 * A route or series written after its workout was read is no change to the
 * workout, so the anchored query never returns it again. After the last page
 * is stored and its anchor kept, the engine names the workouts it first stored
 * in the last two days and each one this read's pages did not deliver is read
 * whole again by its id. A workout the store no longer holds is absent from
 * the answer, as its deletion arrives as a change. A failure rejects the read
 * with the anchor kept, and the next read repeats the list.
 *
 * The store reports history the athlete allows after the first read (a longer
 * window in the Health app), and an anchored query never returns what is older
 * than the anchor. So each read asks for the oldest workout the store holds,
 * and when it is older than the oldest this library has read, the anchor is
 * dropped and the read starts from the whole history.
 */
import { FfiSourceKind } from 'veloqrs';

import { safeJsonParse } from '@/shared/validation/validation';
import type { AppleNativePage } from '@/shared/native/appleHealthTypes';

import type { HealthConnectEngine } from './healthConnectSync';

export type { AppleNativePage };

/** The source the engine files these workouts under. */
export const APPLE_HEALTH_SOURCE = FfiSourceKind.AppleHealth;

/** Workouts a page holds at most, so one page's join stays small. */
export const APPLE_HEALTH_PAGE_SIZE = 25;

export interface AppleNativePlatform {
  readPage(query: { anchor: string | null; limit: number }): Promise<AppleNativePage>;
  /** The workouts with these UUIDs, each as JSON text; one the store no longer holds is absent. */
  readWorkouts(uuids: string[]): Promise<string[]>;
  /** The start, in unix seconds, of the oldest workout the store lets us read; null when it holds none. */
  oldestWorkoutUnix?(): Promise<number | null>;
  /**
   * Whether the read would query a type the athlete was never asked about, as after the phone
   * moves to a system whose workouts carry more series. Absent where the platform cannot say.
   */
  accessNeeded?(): Promise<boolean>;
}

export interface AppleAnchorStore {
  load(): Promise<string | null>;
  save(anchor: string): Promise<unknown>;
  /** The oldest workout start the reads have covered; null before any was recorded. */
  loadOldest?(): Promise<number | null>;
  saveOldest?(unix: number): Promise<unknown>;
}

/**
 * Run one read to its end, and say whether it was the first, whole read and found no
 * workout. Rejects, with the anchor at the last stored page,
 * when a session could not be stored.
 */
export async function syncAppleHealth(
  platform: AppleNativePlatform,
  engine: HealthConnectEngine,
  store: AppleAnchorStore
): Promise<boolean> {
  let anchor = await store.load();
  const neverRead = anchor === null;
  const oldest =
    platform.oldestWorkoutUnix && store.loadOldest && store.saveOldest
      ? await platform.oldestWorkoutUnix()
      : null;
  const kept = oldest !== null && store.loadOldest ? await store.loadOldest() : null;
  const widened = oldest !== null && (kept === null || oldest < kept);
  // History allowed since the anchor was kept lies behind it, so it is read whole.
  if (widened) anchor = null;
  // A read that began with no anchor is the first, whole read, not a change report.
  const reported = anchor !== null;
  // The workouts this read's pages delivered, so none is read twice.
  const delivered = new Set<string>();
  let first = true;
  let found = 0;
  for (;;) {
    const page = await platform.readPage({ anchor, limit: APPLE_HEALTH_PAGE_SIZE });
    // A page after a stored anchor is the platform's change report, so each
    // workout carries the ids deleted in it. A first read reports no change.
    // A session that is not JSON is skipped, so one bad text never keeps the anchor back.
    const readable = page.sessions.filter((text) => {
      if (safeJsonParse<object | null>(text, null) !== null) return true;
      console.warn('[AppleHealth] Session skipped, its text is not JSON');
      return false;
    });
    const sessions = reported ? readable.map((text) => withChanged(text, page.deleted)) : readable;
    await engine.storeHealthSessions(APPLE_HEALTH_SOURCE, sessions);
    found += readable.length;
    for (const text of readable) {
      const { recordId } = safeJsonParse<{ recordId?: string }>(text, {});
      if (recordId !== undefined) delivered.add(recordId);
    }
    for (const uuid of page.deleted) {
      // A refused deletion is stepped past: the anchor has to move on, or the
      // same page repeats on every read and stops the workouts behind it.
      try {
        await engine.removeHealthSession(APPLE_HEALTH_SOURCE, uuid);
      } catch (error) {
        console.warn('[AppleHealth] Deletion not applied:', error);
      }
    }
    await store.save(page.anchor);
    // Kept with the first page, so a read that fails after it resumes at its anchor.
    if (widened && first && oldest !== null) await store.saveOldest?.(oldest);
    first = false;
    anchor = page.anchor;
    if (!page.more) break;
  }
  await readRecent(platform, engine, delivered);
  return neverRead && found === 0;
}

function withChanged(text: string, changed: string[]): string {
  return JSON.stringify({ ...safeJsonParse<object>(text, {}), changed });
}

async function readRecent(
  platform: AppleNativePlatform,
  engine: HealthConnectEngine,
  delivered: ReadonlySet<string>
): Promise<void> {
  const now = Math.floor(Date.now() / 1000); // true-instant: the engine compares it with when a workout was first stored
  const owed = (await engine.recentHealthSessions(APPLE_HEALTH_SOURCE, now)).filter(
    (id) => !delivered.has(id)
  );
  if (owed.length === 0) return;
  for (const text of await platform.readWorkouts(owed)) {
    await engine.storeHealthSession(APPLE_HEALTH_SOURCE, text);
  }
}
