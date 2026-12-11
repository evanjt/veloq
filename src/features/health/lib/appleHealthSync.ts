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
import type { HealthEngine } from './healthConnectSync';

/** The source name the engine files these workouts under. */
export const APPLE_HEALTH_SOURCE = 'apple-health';

/** Workouts a page holds at most, so one page's join stays small. */
export const APPLE_HEALTH_PAGE_SIZE = 25;

/** One page of an anchored read: what changed since the anchor asked for. */
export interface AppleNativePage {
  /** Each session as JSON text, in the engine's session shape. */
  sessions: string[];
  /** The UUIDs of workouts deleted since the anchor. */
  deleted: string[];
  /** The anchor that follows this page. */
  anchor: string;
  /** More changes wait behind `anchor`. */
  more: boolean;
}

export interface AppleNativePlatform {
  readPage(query: { anchor: string | null; limit: number }): Promise<AppleNativePage>;
}

export interface AppleAnchorStore {
  load(): Promise<string | null>;
  save(anchor: string): Promise<void>;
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
      await engine.removeHealthSession(APPLE_HEALTH_SOURCE, uuid);
    }
    await store.save(page.anchor);
    anchor = page.anchor;
    if (!page.more) return;
  }
}
