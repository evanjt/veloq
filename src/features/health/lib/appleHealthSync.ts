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
 */
import { FfiSourceKind } from 'veloqrs';

import type { AppleNativePage } from '@/shared/native/appleHealthTypes';

import type { HealthEngine } from './healthConnectSync';

export type { AppleNativePage };

/** The source the engine files these workouts under. */
export const APPLE_HEALTH_SOURCE = FfiSourceKind.AppleHealth;

/** Workouts a page holds at most, so one page's join stays small. */
export const APPLE_HEALTH_PAGE_SIZE = 25;

export interface AppleNativePlatform {
  readPage(query: { anchor: string | null; limit: number }): Promise<AppleNativePage>;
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
  engine: HealthEngine,
  store: AppleAnchorStore
): Promise<void> {
  let anchor = await store.load();
  for (;;) {
    const page = await platform.readPage({ anchor, limit: APPLE_HEALTH_PAGE_SIZE });
    for (const text of page.sessions) {
      await engine.storeHealthSession(APPLE_HEALTH_SOURCE, text);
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
    if (!page.more) return;
  }
}
