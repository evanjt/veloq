/**
 * The queue policy of the terrain snapshot pool: which request runs next, which
 * is refused or displaced when the queue is full, what a failed or downgraded
 * render leaves owed, and what a pull-to-refresh asks for again.
 *
 * Pure functions over requests and maps. Nothing here touches a WebView or the
 * message protocol, so the pool component keeps the message handling and calls
 * into these for every decision.
 */

import { hasTerrainPreview } from '@/features/maps/lib/storage/terrainPreviewCache';
import type { SnapshotRequest } from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';

/** Failed renders held for a drain. The queue's cap, for the same reason. */
export const MAX_FAILED_SIZE = 30;

/**
 * The drape, its flat stand-in and the selected flat basemap have separate
 * cameras or cache destinations. Each needs its own request even while
 * another mode for the same activity is queued or in flight.
 */
export const requestKey = (r: SnapshotRequest) =>
  `${r.activityId}_${r.mapStyle}_${r.standIn ? 's' : r.flat ? 'f' : 'd'}`;

/**
 * Whether two requests for one render key draw the same picture: the same
 * track, camera, fit and pin. A changed track or camera under an unchanged key
 * is a different render.
 */
export function sameRenderInputs(a: SnapshotRequest, b: SnapshotRequest): boolean {
  if (a.coordinates.length !== b.coordinates.length) return false;
  for (let i = 0; i < a.coordinates.length; i++) {
    const pa = a.coordinates[i];
    const pb = b.coordinates[i];
    if (!pa || !pb || pa[0] !== pb[0] || pa[1] !== pb[1]) return false;
  }
  return (
    (a.cameraPinned ?? false) === (b.cameraPinned ?? false) &&
    JSON.stringify(a.camera) === JSON.stringify(b.camera) &&
    JSON.stringify(a.fitInset ?? null) === JSON.stringify(b.fitInset ?? null)
  );
}

/**
 * A queued request, with the earliest epoch millisecond it may start. Only a
 * retry and a fallback carry one, and it is on the request rather than on a
 * timer so that nothing else which runs the pool can start it early.
 */
export type QueuedRequest = SnapshotRequest & { _notBefore?: number | undefined };

/**
 * Whether a request's image is filed under the drape key. A stand-in is a flat
 * image saved under the drape it stands in for, so a plain flat preview for the
 * same activity says nothing about it.
 */
export const savesUnderDrape = (r: SnapshotRequest) => !r.flat || r.standIn === true;

/** Whether the cache already holds something in the slot this request fills. */
export const isCached = (r: SnapshotRequest) =>
  hasTerrainPreview(r.activityId, r.mapStyle, savesUnderDrape(r));

export const snapshotQueueTier = (request: SnapshotRequest): number =>
  request.priority ? 0 : request.backgroundUpgrade || request.upgrade ? 2 : 1;

/**
 * How many times a card may ask again for a render it already has a stand-in
 * for. Three is enough for a connection that comes back and few enough that a
 * host which is throttling is left alone.
 */
export const MAX_UPGRADE_ATTEMPTS = 3;

/**
 * The longest the feed's scroll may hold the pool without renewing it. A fling
 * settles well inside this, so it only bounds a scroll whose end event never
 * arrived, which would otherwise leave every card on its spinner.
 */
export const MAX_SCROLL_HOLD_MS = 4000;

/**
 * Whether a request that only wants to replace a downgraded preview may be
 * queued, spending one of its attempts if so. A card holding a flat stand-in
 * asks again every time it mounts, so without a cap a feed that cannot draw
 * terrain re-queues every card on every scroll, firing straight back at a host
 * that is most likely throttling already. An ordinary request is never capped
 * and never counted: this gate exists only for the upgrade path.
 */
export function allowUpgradeAttempt(
  attempts: Map<string, number>,
  request: SnapshotRequest
): boolean {
  if (!request.upgrade) return true;
  const key = requestKey(request);
  const spent = attempts.get(key) ?? 0;
  if (spent >= MAX_UPGRADE_ATTEMPTS) return false;
  attempts.set(key, spent + 1);
  return true;
}

/**
 * What to do with a render that has run out of retries. A drape can still be
 * drawn as a flat basemap, which is a finished card in the athlete's own style,
 * so it falls back once instead of being filed as a failure. A flat render that
 * fails has nowhere left to go, and neither does a stand-in that has already
 * fallen back: one rung, taken once.
 */
export function fallbackRequest(
  request: SnapshotRequest,
  hasStandIn = false
): SnapshotRequest | null {
  if (request.flat || request.standIn || hasStandIn) return null;
  return {
    ...request,
    flat: true,
    standIn: true,
    firstPaint: false,
    backgroundUpgrade: false,
    upgrade: false,
    _retryAttempt: 0,
  };
}

/**
 * The downgraded renders a drape that just succeeded is evidence for. A drape
 * proves the tile host is answering for that style, and it is the only free
 * proof there is: nothing may probe the host, since a host that is throttling
 * is the likely reason these fell back in the first place. A flat render, and
 * a stand-in, say nothing about terrain and unlock nothing.
 *
 * Each card comes back at the top of the retry ladder and marked as an upgrade,
 * and goes through the same gates as a card asking for itself, so the
 * per-render cap is what bounds how often this can happen.
 */
export function upgradesUnlockedBy(
  downgraded: Map<string, SnapshotRequest>,
  completed: SnapshotRequest
): SnapshotRequest[] {
  if (completed.flat || completed.standIn) return [];
  return [...downgraded.values()]
    .filter((request) => request.mapStyle === completed.mapStyle)
    .map((request) => ({ ...request, upgrade: true, _retryAttempt: 0 }));
}

/**
 * Whether the card has nothing to show until this render lands. An upgrade
 * replaces a stand-in the card is already serving, so losing one leaves the
 * card finished rather than waiting.
 */
export const cardWaitsOn = (r: SnapshotRequest) => !r.upgrade && !r.backgroundUpgrade;

/**
 * Whether a request may join a full queue and which entry it displaces. A
 * background request never displaces anything but another background one, and
 * is refused when the queue holds none. The decision is made before an upgrade
 * spends one of its attempts, so a refusal costs the card nothing.
 */
export function admitToQueue(
  queue: readonly SnapshotRequest[],
  request: SnapshotRequest,
  max: number
): { admit: boolean; evict: number | null } {
  if (queue.length < max) return { admit: true, evict: null };
  const background = queue.findIndex((r) => snapshotQueueTier(r) === 2);
  if (background === -1 && snapshotQueueTier(request) === 2) return { admit: false, evict: null };
  const oldest = background === -1 ? queue.findIndex((r) => !r.priority) : background;
  return { admit: true, evict: oldest === -1 ? 0 : oldest };
}

/**
 * Files a drape a card is owed, the one record of them. The newest entry is
 * last and the oldest goes once the bound is passed; a card that drops out
 * still asks for itself whenever it next mounts.
 */
export function recordOwedDrape(
  owed: Map<string, SnapshotRequest>,
  request: SnapshotRequest,
  max: number
): void {
  const key = requestKey(request);
  owed.delete(key);
  owed.set(key, request);
  const oldest = owed.keys().next();
  if (owed.size > max && !oldest.done) owed.delete(oldest.value);
}

/**
 * What a pull-to-refresh asks the pool for: every failed render, then every
 * owed drape whose key is not already among them, each once. An owed drape is
 * an upgrade at the top of the retry ladder.
 */
export function retryRequests(
  failed: readonly SnapshotRequest[],
  owed: ReadonlyMap<string, SnapshotRequest>
): SnapshotRequest[] {
  const out = new Map<string, QueuedRequest>();
  for (const req of failed) out.set(requestKey(req), { ...req, _notBefore: undefined });
  for (const [key, req] of owed) {
    if (!out.has(key)) out.set(key, { ...req, upgrade: true, _retryAttempt: 0 });
  }
  return [...out.values()];
}

export const rememberFailure = (failed: Map<string, SnapshotRequest>, req: SnapshotRequest) => {
  const key = requestKey(req);
  failed.delete(key);
  failed.set(key, { ...req, _retryAttempt: 0 });
  const oldest = failed.keys().next();
  if (failed.size > MAX_FAILED_SIZE && !oldest.done) failed.delete(oldest.value);
};
