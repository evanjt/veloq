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
 */
import { FfiSourceKind } from 'veloqrs';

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
}

export interface AppleAnchorStore {
  load(): Promise<string | null>;
  save(anchor: string): Promise<unknown>;
}

/**
 * Run one read to its end. Rejects, with the anchor at the last stored page,
 * when a session could not be stored.
 */
export async function syncAppleHealth(
  platform: AppleNativePlatform,
  engine: HealthConnectEngine,
  store: AppleAnchorStore
): Promise<void> {
  let anchor = await store.load();
  // The workouts this read's pages delivered, so none is read twice.
  const delivered = new Set<string>();
  for (;;) {
    const page = await platform.readPage({ anchor, limit: APPLE_HEALTH_PAGE_SIZE });
    for (const text of page.sessions) {
      await engine.storeHealthSession(APPLE_HEALTH_SOURCE, text);
      const { recordId } = JSON.parse(text) as { recordId?: string };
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
    anchor = page.anchor;
    if (!page.more) break;
  }
  await readRecent(platform, engine, delivered);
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
