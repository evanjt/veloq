/**
 * The terrain preview pool's scheduler: the queue, the retries, the throttle
 * and every timer, with no WebView in it.
 *
 * Two worker pages render previews in parallel. Each worker has its own
 * generation counter, so an answer from a render the pool has since abandoned
 * is told apart from the one it holds, handles one request at a time, and is
 * named by its id in every message it posts back. The host mounts the pages,
 * hands this pool what they say, and carries out what it asks: a script to
 * inject, a page to reload, a set of views to mount again.
 *
 * The clock and the timers are given, so the pool runs on a fake clock in a
 * test, and `dispose()` takes every timer it armed with it.
 */

import type { MapStyleType } from '@/features/maps/components/mapStyles';
import {
  hasTerrainPreview,
  saveTerrainPreview,
  isTerrainPreviewDowngraded,
} from '@/features/maps/lib/storage/terrainPreviewCache';
import { recordAppMetric } from '@/shared/debug/renderTimer';
import { pickSnapshotWorker } from '@/features/maps/lib/snapshotWorkerChoice';
import {
  MAX_FAILED_SIZE,
  MAX_SCROLL_HOLD_MS,
  type QueuedRequest,
  admitToQueue,
  allowUpgradeAttempt,
  cardWaitsOn,
  fallbackRequest,
  isCached,
  recordOwedDrape,
  rememberFailure,
  requestKey,
  retryRequests,
  sameRenderInputs,
  savesUnderDrape,
  snapshotQueueTier,
  upgradesUnlockedBy,
} from '@/features/maps/lib/snapshotQueue';
import {
  SNAPSHOT_BOOT,
  SNAPSHOT_SAVE,
  SNAPSHOT_WAIT,
  recordSnapshotPhases,
  recordSnapshotTiles,
  recordSnapshotTiming,
  snapshotPageMetric,
  snapshotRenderMetric,
} from '@/features/maps/lib/snapshotTiming';
import {
  emitSnapshotComplete,
  emitSnapshotFailed,
} from '@/features/maps/lib/terrainSnapshotEvents';
import {
  buildRecycleSnapshotMapScript,
  buildReleaseSnapshotMapScript,
} from '@/features/maps/lib/htmlBuilders';
import type { ReleasableSurface } from '@/features/maps/lib/mapSurfaceRegistry';
import {
  buildRenderSnapshotScript,
  type SnapshotRequest,
  type SnapshotStylesHeld,
} from '@/features/maps/lib/htmlBuilders/terrainSnapshotScripts';
import { debug } from '@/shared/debug/debug';
import {
  createRendererRecovery,
  type RendererRecovery,
  type RendererRestart,
} from '@/features/maps/lib/rendererRecovery';
import {
  createSnapshotQueueTrace,
  holdShouldReport,
  type SnapshotQueueEvent,
  type SnapshotQueueTrace,
} from '@/features/maps/lib/snapshotQueueTrace';

const log = debug.create('TerrainSnapshotWebView');

/** How many worker pages render at once. */
export const SNAPSHOT_POOL_SIZE = 2;

const SNAPSHOT_TIMEOUT_MS = 8000;
const MAX_QUEUE_SIZE = 30;
const MAX_SNAPSHOT_RETRIES = 1;
/** How long a retried or fallen-back render waits, to let the tile host recover. */
const RETRY_DELAY_MS = 2000;
/**
 * How long the whole pool waits after a tile server throttles it, doubling per
 * consecutive throttle up to the cap.
 *
 * A 429 or a 503 is an instruction to wait, and every worker is hitting the
 * same host, so the one request that saw it is not the thing to back off. The
 * wait is a floor the athlete cannot pull past either: a pull-to-refresh that
 * reset it would turn an impatient athlete into the load that caused it.
 */
const TILE_THROTTLE_BACKOFF_MS = 30000;
const MAX_TILE_THROTTLE_BACKOFF_MS = 300000;

/**
 * How long the pool sits idle before each worker that drew gets a fresh map.
 *
 * A worker map holds the GPU state of every style it has drawn until it is
 * removed, and the pool lives as long as the feed, so a scrolled feed kept
 * about 50 MB of GPU driver memory for the rest of the session. A rebuild costs
 * the next render its style load, so it waits out a scroll's burst of requests
 * rather than running between two of them.
 */
const RECYCLE_IDLE_MS = 10000;

/**
 * How long a rebuilt map has to report ready before its page is restarted. A
 * rebuild that never loads holds its worker for good, and inside the
 * watchdog's timeout so a restarted page can still take the queue.
 */
const REBUILD_READY_MS = 5000;

/**
 * While requests are owed a render, something must complete within this long.
 * An in-flight render is bounded by the per-worker timeout, so with none in
 * flight nothing can make progress (no worker ever became ready, say). Failing
 * the remaining requests gives each card the no-map mark, and pull-to-refresh
 * re-queues them, rather than leaving cards waiting on a preview that never
 * comes.
 */
const STALENESS_TIMEOUT_MS = 15000;

/** Undoes one `schedule`. */
type Cancel = () => void;

/** What the pool asks of the WebViews it does not hold. */
interface SnapshotPoolHost {
  inject: (workerId: number, script: string) => void;
  /** Reload the worker's page in the view it has. */
  reload: (workerId: number) => void;
  /** A worker's view moved to a new key or went for good: read `views()` again. */
  viewsChanged: () => void;
}

interface SnapshotPoolOptions {
  now: () => number;
  /** Runs `run` once after `ms`, and returns what cancels it. */
  schedule: (run: () => void, ms: number) => Cancel;
  host: SnapshotPoolHost;
  /** Whether the feed starts offscreen. */
  suspended?: boolean;
}

/** What a worker page posts back, as the bridge parsed it. */
type SnapshotPageMessage = Record<string, unknown>;

/** One worker's view, as the host mounts it. */
interface SnapshotPoolView {
  id: number;
  /** Moves when the page comes back in a new view. */
  key: string;
  /** Wired to both `onRenderProcessGone` and `onContentProcessDidTerminate`. */
  gone: () => void;
}

export interface SnapshotPool {
  requestSnapshot: (request: SnapshotRequest) => void;
  /** Pull-to-refresh: every failed and owed render gets asked for again. */
  retryFailed: () => void;
  /**
   * True while the feed is moving. No new render starts until it settles, so
   * a WebView drawing a map does not take the cores the scroll needs. A render
   * already in flight still finishes. Each true renews the hold.
   */
  holdForScroll: (held: boolean) => void;
  /**
   * The feed went offscreen or came back. Called on mount too, where only a
   * change of state goes into the trace.
   */
  setSuspended: (suspended: boolean) => void;
  mapReady: (workerId: number) => void;
  snapshot: (workerId: number, data: SnapshotPageMessage) => Promise<void>;
  snapshotError: (workerId: number, data: SnapshotPageMessage) => void;
  /** The live views, a lost worker having none. */
  views: () => SnapshotPoolView[];
  /** What the map surface registry releases and rebuilds, one per worker. */
  surfaces: readonly ReleasableSurface[];
  queueTrace: SnapshotQueueTrace;
  shape: () => { queued: number; inFlight: number };
  /**
   * Stops every timer, cancels each worker's waiting restart, and refuses work
   * from then on. A timer or a save that outlives the pool must not render, and
   * above all must not fail a card: failures are keyed by activity alone, so
   * they reach the cards of whichever pool is mounted next.
   */
  dispose: () => void;
  /** Takes work again after `dispose`, for a strict-mode remount of the same pool. */
  reopen: () => void;
}

interface Worker {
  id: number;
  processing: boolean;
  mapReady: boolean;
  generation: number;
  cancelTimeout: Cancel | null;
  currentRequest: QueuedRequest | null;
  /**
   * When the page was handed to the WebView, for `snapshot.boot`. Re-stamped on
   * a reload, since that boot is a boot of its own.
   */
  mountedAt: number;
  /**
   * What this worker was last asked to draw, so the pool can prefer it for a
   * render that would reuse the style it already holds. Mirrored from the
   * request rather than read back from the page, which cannot be asked.
   * Cleared whenever the page goes, since a fresh page holds nothing.
   */
  lastRender: { mapStyle: string; flat: boolean } | null;
  /**
   * The basemap styles the page holds, so a request for one of them carries
   * only the request. Emptied whenever the map comes up, since that is the
   * first thing a fresh page says, and whenever the page says it lost one.
   */
  stylesHeld: SnapshotStylesHeld;
  viewGeneration: number;
  /** The worker spent its renderer restarts, so it has no WebView and takes no work. */
  lost: boolean;
  /** The map is being rebuilt in its page and has not reported ready since. */
  rebuilding: boolean;
  cancelRebuildDeadline: Cancel | null;
  recovery: RendererRecovery;
  /** The background release took the map down, and it has not been rebuilt. */
  released: boolean;
  /** The rebuild was asked for while the feed was away, so the resume runs it. */
  rebuildOwed: boolean;
  surface: ReleasableSurface;
}

export function createSnapshotPool({
  now,
  schedule,
  host,
  suspended: startSuspended = false,
}: SnapshotPoolOptions): SnapshotPool {
  const queue: QueuedRequest[] = [];
  let queueTotal = 0;
  let queueCompleted = 0;
  // Keyed by render identity, so a card that re-requests a failing preview
  // replaces its entry instead of stacking another copy of its coordinates.
  // Insertion order is the drop order once it is full.
  const failedRequests = new Map<string, SnapshotRequest>();
  // One silent idle retry per request, so a card whose render was dropped or
  // timed out does not wait for a pull-to-refresh it may never get.
  const idleRetried = new Set<string>();
  // Attempts spent asking again for a render this card already has a stand-in
  // for, keyed by render identity. Emptied by pull-to-refresh, like the idle
  // retry set: the athlete asking is the reset.
  const upgradeAttempts = new Map<string, number>();
  // Drapes that fell back to a flat stand-in, keyed by the drape's own render
  // identity. A drape rendering for any card is what brings these back.
  const downgraded = new Map<string, SnapshotRequest>();
  let cancelStaleness: Cancel | null = null;
  // What the queue did, kept in memory because every log below is stripped from
  // a release bundle and a stall on a real device has left nothing behind
  // twice. Dumped once when the watchdog has held long enough to be wedged.
  const queueTrace = createSnapshotQueueTrace();
  let consecutiveHolds = 0;
  // The whole pool's throttle floor, and the one timer that lifts it. Kept on
  // the pool rather than on a request because every worker shares the hosts.
  let throttledUntil = 0;
  let throttleBackoff = TILE_THROTTLE_BACKOFF_MS;
  let cancelThrottle: Cancel | null = null;
  // One timer for the earliest retry still waiting out its delay, and when.
  let cancelRetry: Cancel | null = null;
  let retryWakeAt = 0;
  let cancelRecycle: Cancel | null = null;
  let disposed = false;
  let suspended = startSuspended;
  let wasSuspended = startSuspended;
  // Set by the feed while it scrolls.
  let scrollHeld = false;
  let cancelScrollHold: Cancel | null = null;

  const workers: Worker[] = Array.from({ length: SNAPSHOT_POOL_SIZE }, (_, id) => {
    const worker: Worker = {
      id,
      processing: false,
      mapReady: false,
      generation: 0,
      cancelTimeout: null,
      currentRequest: null,
      mountedAt: now(),
      lastRender: null,
      stylesHeld: new Map(),
      viewGeneration: 0,
      lost: false,
      rebuilding: false,
      cancelRebuildDeadline: null,
      recovery: createRendererRecovery(`snapshot worker ${id}`, () => ({
        forget: () => forgetWorkerPage(worker),
        restart: (how) => restartWorker(worker, how),
        exhausted: () => loseWorker(worker),
      })),
      released: false,
      rebuildOwed: false,
      surface: {
        release: (source) => release(worker, source),
        rebuild: () => rebuild(worker),
        recycleDrawn: () => recycleDrawn(worker),
      },
    };
    return worker;
  });

  const inFlight = () => workers.filter((w) => w.processing).length;

  const trace = (event: Omit<SnapshotQueueEvent, 'at'>) => {
    queueTrace.record(event, now());
  };

  const stopStaleness = () => {
    cancelStaleness?.();
    cancelStaleness = null;
  };

  const stopRecycle = () => {
    cancelRecycle?.();
    cancelRecycle = null;
  };

  const stopTimeout = (worker: Worker) => {
    worker.cancelTimeout?.();
    worker.cancelTimeout = null;
  };

  /**
   * Stops waiting on a worker's rebuilt map, for a page that reported ready,
   * went away or is paused with the feed.
   */
  const stopRebuildDeadline = (worker: Worker) => {
    worker.cancelRebuildDeadline?.();
    worker.cancelRebuildDeadline = null;
  };

  /**
   * The watchdog reaching its timeout and choosing to keep waiting. Legitimate
   * once, and the field report's own shape when it never stops.
   */
  const held = (why: string) => {
    trace({ kind: 'watchdogHeld', detail: why });
    consecutiveHolds++;
    if (holdShouldReport(consecutiveHolds)) {
      // The one console call a release bundle keeps, per babel.config.js.
      console.error(queueTrace.report(now(), queue.length, inFlight(), 'stalled'));
    }
  };

  const armStalenessTimer = () => {
    stopStaleness();
    if (suspended || disposed) return;
    cancelStaleness = schedule(() => {
      cancelStaleness = null;
      if (workers.some((w) => w.processing)) {
        held('a worker is still rendering');
        armStalenessTimer();
        return;
      }
      // A pool waiting out a tile throttle is not a stuck pool. The backoff
      // outlasts this timeout on purpose, so keep watching rather than
      // failing every queued card for waiting as instructed.
      if (throttledUntil > now()) {
        held('waiting out a tile throttle');
        armStalenessTimer();
        return;
      }
      if (scrollHeld) {
        held('the feed is scrolling');
        armStalenessTimer();
        return;
      }
      consecutiveHolds = 0;
      trace({ kind: 'watchdogFired', detail: `${queue.length} failed` });
      const remaining = queue.splice(0);
      for (const req of remaining) {
        rememberFailure(failedRequests, req);
        emitSnapshotFailed(req.activityId);
      }
      queueTotal = 0;
      queueCompleted = 0;
    }, STALENESS_TIMEOUT_MS);
  };

  // The counts exist for the watchdog: it is armed while anything is owed a
  // render and taken off once everything counted has completed.
  const updateWatchdog = () => {
    // Anything completing means the pool is moving, so the run of holds that
    // would have dumped the trace starts again from nothing.
    consecutiveHolds = 0;
    if (queueTotal === 0 || queueCompleted >= queueTotal) {
      queueTotal = 0;
      queueCompleted = 0;
      stopStaleness();
    } else {
      armStalenessTimer();
    }
  };

  // Wakes the pool once, for the earliest retry still waiting out its delay.
  const armRetryWake = () => {
    if (disposed) return;
    const at = now();
    let earliest = Infinity;
    for (const r of queue) {
      if (r._notBefore !== undefined && r._notBefore > at) {
        earliest = Math.min(earliest, r._notBefore);
      }
    }
    if (earliest === Infinity) return;
    if (cancelRetry !== null) {
      if (retryWakeAt <= earliest) return;
      cancelRetry();
    }
    retryWakeAt = earliest;
    cancelRetry = schedule(() => {
      cancelRetry = null;
      processNext();
    }, earliest - at);
  };

  // Restarts the page of a worker whose rebuilt map has not reported ready in
  // time, through the same recovery as a page whose renderer died. Only counted
  // while the feed is on screen, since a page off screen may not draw at all.
  const armRebuildDeadline = (worker: Worker) => {
    stopRebuildDeadline(worker);
    if (disposed || suspended || !worker.rebuilding) return;
    worker.cancelRebuildDeadline = schedule(() => {
      worker.cancelRebuildDeadline = null;
      if (disposed || suspended || !worker.rebuilding) return;
      worker.recovery.stalled();
    }, REBUILD_READY_MS);
  };

  // Rebuilds one worker's map when it has drawn since the map was built and is
  // ready. Returns whether it started the rebuild.
  const recycleDrawnWorker = (worker: Worker): boolean => {
    if (!worker.lastRender || !worker.mapReady) return false;
    trace({ kind: 'recycle', workerId: worker.id });
    worker.mapReady = false;
    worker.lastRender = null;
    worker.mountedAt = now();
    worker.rebuilding = true;
    host.inject(worker.id, buildRecycleSnapshotMapScript());
    armRebuildDeadline(worker);
    return true;
  };

  // Rebuilds the map of every idle worker that has drawn since its map was
  // built. A worker is not ready again until its new map says so, so nothing is
  // assigned to a map mid-rebuild. A page off screen never finishes a rebuild,
  // so none starts while the feed is away.
  const recycleIdleWorkers = () => {
    cancelRecycle = null;
    if (disposed || suspended) return;
    if (queue.length > 0 || workers.some((w) => w.processing)) return;
    for (const worker of workers) recycleDrawnWorker(worker);
  };

  // Restarts the idle countdown whenever the pool settles with nothing to do,
  // and stops it whenever there is work.
  const armRecycle = () => {
    stopRecycle();
    if (disposed || suspended) return;
    if (queue.length > 0 || workers.some((w) => w.processing)) return;
    if (!workers.some((w) => w.lastRender)) return;
    cancelRecycle = schedule(recycleIdleWorkers, RECYCLE_IDLE_MS);
  };

  // A killed WebView renderer (Android reclaims background webview processes)
  // would otherwise leave the worker permanently dead: mapReady never re-fires,
  // queued requests wedge, and every card waiting on one waits for good. Reset
  // the worker and requeue its in-flight request. Its page then comes back
  // through the renderer recovery, and mapReady re-arms it.
  const forgetWorkerPage = (worker: Worker) => {
    trace({
      kind: 'workerGone',
      workerId: worker.id,
      activityId: worker.currentRequest?.activityId,
    });
    if (__DEV__) {
      console.warn(`[TerrainSnapshot:${worker.id}] WebView process gone`);
    }
    worker.mapReady = false;
    worker.processing = false;
    // The fresh page holds no style, so it is no longer worth preferring for one.
    worker.lastRender = null;
    stopTimeout(worker);
    // The page that comes back sends mapReady as it boots, rebuilt or not.
    worker.rebuilding = false;
    stopRebuildDeadline(worker);
    const current = worker.currentRequest;
    worker.currentRequest = null;
    if (current) queue.unshift(current);
  };

  const restartWorker = (worker: Worker, how: RendererRestart) => {
    // A restart is a boot of its own, so `snapshot.boot` times it from here
    // rather than from whenever the pool was first built.
    worker.mountedAt = now();
    if (how === 'reload') {
      host.reload(worker.id);
      return;
    }
    worker.viewGeneration++;
    host.viewsChanged();
  };

  // The other worker takes the requeued request, and with none left the
  // watchdog fails what is queued, as it does for a pool that never booted.
  const loseWorker = (worker: Worker) => {
    worker.lost = true;
    host.viewsChanged();
    processNext();
  };

  // A cache clear frees what a drawn page holds now rather than at the idle
  // countdown. A worker mid-render is left to finish, and one off screen never
  // completes a rebuild.
  const recycleDrawn = (worker: Worker): boolean => {
    if (disposed || suspended) return false;
    if (worker.lost || worker.released) return false;
    if (worker.processing) return false;
    return recycleDrawnWorker(worker);
  };

  // The map goes with its GL context and the page stays. A render it cut short
  // goes back to the front of the queue, as a pause puts it, and with no map
  // left in the pool the watchdog stops, since nothing can fail.
  const release = (worker: Worker, source: 'javascript' | 'native') => {
    if (worker.lost || worker.released) return;
    const current = worker.currentRequest;
    trace({ kind: 'release', workerId: worker.id, activityId: current?.activityId });
    if (source === 'javascript') {
      host.inject(worker.id, buildReleaseSnapshotMapScript());
    }
    worker.released = true;
    worker.mapReady = false;
    worker.lastRender = null;
    worker.processing = false;
    worker.rebuilding = false;
    stopRebuildDeadline(worker);
    stopTimeout(worker);
    worker.currentRequest = null;
    if (current) queue.unshift(current);
    if (workers.every((w) => w.released || w.lost)) stopStaleness();
  };

  // The map comes back in the same page, as a recycle builds it, and the worker
  // takes work again once it says it is ready. A page off screen never finishes
  // a rebuild, so one asked for while the feed is away waits for it.
  const rebuild = (worker: Worker) => {
    if (!worker.released || worker.lost) return;
    if (disposed || suspended) {
      worker.rebuildOwed = true;
      return;
    }
    worker.released = false;
    worker.rebuildOwed = false;
    trace({ kind: 'rebuild', workerId: worker.id });
    worker.mountedAt = now();
    worker.rebuilding = true;
    host.inject(worker.id, buildRecycleSnapshotMapScript());
    armRebuildDeadline(worker);
    updateWatchdog();
  };

  // Nothing left to render and nothing in flight: this is the moment to give
  // the failures one more go, before the pool goes quiet.
  const drainFailures = () => {
    const failed = [...failedRequests.values()];
    failedRequests.clear();
    for (const req of failed) {
      const key = requestKey(req);
      // A key this drain has already spent its one retry on stays in the
      // failed map. Dropping it here is what left a card with no route
      // preview and no way back: pull-to-refresh then found nothing to
      // retry, because the drain had thrown the request away.
      if (idleRetried.has(key)) {
        failedRequests.set(key, req);
        continue;
      }
      // A downgrade counts as present here on purpose. This drain is the one
      // silent retry of a *failure*, and a card serving a flat stand-in has
      // not failed: flat in the athlete's own style is a finished card.
      // Upgrading one is a separate trigger's job, not this drain's.
      if (isCached(req)) continue;
      idleRetried.add(key);
      trace({ kind: 'enqueue', activityId: req.activityId, detail: 'idle retry' });
      // Already at the ladder's last rung, so this is one more render and
      // not another round of in-flight retries.
      queue.push({ ...req, _retryAttempt: MAX_SNAPSHOT_RETRIES, _notBefore: undefined });
      queueTotal++;
    }
  };

  // The render timed out on its worker, which is free to take the next one.
  const timeOut = (worker: Worker, request: QueuedRequest, gen: number) => {
    if (!worker.processing) return;
    trace({
      kind: 'fail',
      workerId: worker.id,
      activityId: request.activityId,
      detail: `render timeout ${SNAPSHOT_TIMEOUT_MS}ms`,
    });
    if (__DEV__) {
      console.warn(
        `[TerrainSnapshot:${worker.id}] Timeout for ${request.activityId} gen=${gen} (${SNAPSHOT_TIMEOUT_MS}ms)`
      );
    }
    worker.processing = false;
    worker.currentRequest = null;
    if (!request._superseded) {
      rememberFailure(failedRequests, request);
      emitSnapshotFailed(request.activityId);
    }
    queueCompleted++;
    updateWatchdog();
    processNext();
  };

  const assign = (worker: Worker, request: QueuedRequest) => {
    trace({ kind: 'start', workerId: worker.id, activityId: request.activityId });
    worker.lastRender = { mapStyle: request.mapStyle, flat: request.flat === true };
    const assignedAt = now();
    recordSnapshotTiming(SNAPSHOT_WAIT, request._enqueuedAt ?? null, assignedAt);
    request._startedAt = assignedAt;
    worker.processing = true;
    worker.currentRequest = request;
    worker.generation++;
    const gen = worker.generation;

    if (__DEV__) {
      log.log(
        `[TerrainSnapshot:${worker.id}] Processing ${request.activityId} gen=${gen} (style: ${request.mapStyle})`
      );
    }

    // Builds the complete style with terrain, route and markers embedded, then
    // applies it in one setStyle() call.
    host.inject(worker.id, buildRenderSnapshotScript(request, worker.id, gen, worker.stylesHeld));
    worker.cancelTimeout = schedule(() => {
      worker.cancelTimeout = null;
      timeOut(worker, request, gen);
    }, SNAPSHOT_TIMEOUT_MS);
  };

  function processNext() {
    if (disposed || suspended || scrollHeld) return;

    // A tile host asked to be left alone. Nothing is assigned until the wait is
    // out, and one timer carries it for the whole pool.
    const throttledFor = throttledUntil - now();
    if (throttledFor > 0) {
      trace({ kind: 'throttled', detail: `${throttledFor}ms left` });
      if (cancelThrottle === null) {
        cancelThrottle = schedule(() => {
          cancelThrottle = null;
          processNext();
        }, throttledFor);
      }
      return;
    }
    if (queue.length === 0 && failedRequests.size > 0 && !workers.some((w) => w.processing)) {
      drainFailures();
    }

    for (;;) {
      queue.sort((a, b) => snapshotQueueTier(a) - snapshotQueueTier(b));
      const free = workers.filter((w) => !w.processing && w.mapReady);
      if (free.length === 0) break;

      // A retry waiting out its delay keeps its place and is passed over, so a
      // card mounting or another render finishing cannot start it early.
      const at = now();
      const ready = (r: QueuedRequest) => (r._notBefore ?? 0) <= at;
      // Drain already-cached items from the front of what is ready before
      // assigning. They count as completed - otherwise the total can never be
      // reached and the watchdog stays armed over work that is done.
      let drained = 0;
      let index = queue.findIndex(ready);
      let next = queue[index];
      while (
        next &&
        // An upgrade is queued knowing a stand-in is already cached, so the
        // cached check would drain it the moment it reached the front.
        !next.upgrade &&
        !next.backgroundUpgrade &&
        isCached(next)
      ) {
        queue.splice(index, 1);
        drained++;
        index = queue.findIndex(ready);
        next = queue[index];
      }
      // Chosen for the request at the front rather than taken in pool order,
      // so a render that could reuse the style a worker already holds goes to
      // that worker. Nothing is held back for a match: with none free that
      // fits, the first free worker takes it.
      const worker =
        (next
          ? pickSnapshotWorker(
              free.map((w) => ({ worker: w, lastRender: w.lastRender })),
              next
            )
          : null) ?? free[0];
      if (!worker) break;
      if (drained > 0) {
        trace({ kind: 'drain', workerId: worker.id, detail: `${drained} cached` });
        queueCompleted += drained;
        updateWatchdog();
      }
      if (!next) break;
      queue.splice(index, 1);
      assign(worker, next);
    }
    armRetryWake();
    armRecycle();
  }

  const requestSnapshot = (request: SnapshotRequest) => {
    if (disposed) return;
    // Upgrades replace a cached stand-in; other requests stop at the cache.
    if (!request.upgrade && !request.backgroundUpgrade && isCached(request)) return;
    const key = requestKey(request);
    // A held record of this render made from other inputs would be retried or
    // upgraded with them, so the newer request replaces it.
    const failedBefore = failedRequests.get(key);
    if (failedBefore && !sameRenderInputs(failedBefore, request)) {
      failedRequests.delete(key);
    }
    const owedBefore = downgraded.get(key);
    if (owedBefore && !sameRenderInputs(owedBefore, request)) {
      downgraded.delete(key);
    }
    const queuedAt = queue.findIndex((r) => requestKey(r) === key);
    if (queuedAt !== -1) {
      const queued = queue[queuedAt];
      if (queued && sameRenderInputs(queued, request)) return;
      queue.splice(queuedAt, 1);
      queueTotal--;
    }
    for (const w of workers) {
      const rendering = w.currentRequest;
      if (!w.processing || rendering === null || requestKey(rendering) !== key) continue;
      if (sameRenderInputs(rendering, request)) return;
      rendering._superseded = true;
    }

    const admission = admitToQueue(queue, request, MAX_QUEUE_SIZE);
    if (!admission.admit) {
      // The card still holds a stand-in, so the drape stays owed.
      if (!cardWaitsOn(request)) {
        recordOwedDrape(downgraded, request, MAX_FAILED_SIZE);
      }
      return;
    }
    if (!allowUpgradeAttempt(upgradeAttempts, request)) return;
    if (admission.evict !== null) {
      const [evicted] = queue.splice(admission.evict, 1);
      queueTotal--;
      trace({ kind: 'evict', activityId: evicted?.activityId, detail: 'queue full' });
      // Nothing else will ever answer this card, so it fails now and the idle
      // drain gives it its one more go.
      if (evicted && cardWaitsOn(evicted)) {
        rememberFailure(failedRequests, evicted);
        emitSnapshotFailed(evicted.activityId);
      } else if (evicted) {
        recordOwedDrape(downgraded, evicted, MAX_FAILED_SIZE);
      }
    }
    trace({
      kind: 'enqueue',
      activityId: request.activityId,
      detail: request.priority ? 'priority' : `queued ${queue.length}`,
    });
    request._enqueuedAt = now();
    if (request.priority) queue.unshift(request);
    else queue.push(request);
    queueTotal++;
    updateWatchdog();
    processNext();
  };

  /**
   * The worker still holds the render this message answers. A timeout, a pause
   * and a lost WebView all release the worker and either count the request or
   * put it back on the queue, and the generation only moves when a new request
   * is assigned, so a worker released with nothing to take next still matches
   * the abandoned render's generation. Counting it here counted it twice, which
   * carried `completed` past `total` and took the watchdog off while cards were
   * still queued.
   */
  const holdsRender = (worker: Worker, data: SnapshotPageMessage, what: string): boolean => {
    if (!worker.processing) {
      if (__DEV__) {
        console.warn(
          `[TerrainSnapshot:${worker.id}] Ignoring ${data.activityId}, the render was already abandoned`
        );
      }
      return false;
    }
    // An answer to a superseded request.
    if (typeof data.gen === 'number' && data.gen !== worker.generation) {
      if (__DEV__) {
        console.warn(
          `[TerrainSnapshot:${worker.id}] Discarding stale ${what} for ${data.activityId} (gen=${data.gen}, current=${worker.generation})`
        );
      }
      return false;
    }
    return true;
  };

  const mapReady = (workerId: number) => {
    const worker = workers[workerId];
    if (!worker) return;
    if (__DEV__) log.log(`[TerrainSnapshot:${workerId}] WebView map ready`);
    recordSnapshotTiming(SNAPSHOT_BOOT, worker.mountedAt, now());
    // A page that died or reloaded holds no style, and this message is the one
    // thing every fresh page sends before it takes work. A map rebuilt in the
    // same page still holds its styles, and giving them again costs one
    // injection per style.
    worker.stylesHeld.clear();
    worker.mapReady = true;
    worker.rebuilding = false;
    // A page that came back in a new view holds a map whether or not it was
    // released.
    worker.released = false;
    worker.rebuildOwed = false;
    stopRebuildDeadline(worker);
    processNext();
  };

  const snapshot = async (workerId: number, data: SnapshotPageMessage) => {
    const worker = workers[workerId];
    if (!worker) return;
    if (!data.activityId || !data.base64) return;
    if (!holdsRender(worker, data, 'snapshot')) return;

    stopTimeout(worker);
    const completed = worker.currentRequest;
    const style = (data.mapStyle as MapStyleType) ?? completed?.mapStyle ?? 'light';
    // The render is half the key, and only the request knows which one it
    // asked for: the page posts back the style, not the camera.
    const is3D = completed?.flat === false;
    // A stand-in is a flat image filed under the drape that was asked for, so
    // the card can tell a downgrade from a render the athlete chose.
    const standIn = completed?.standIn === true;
    trace({ kind: 'complete', workerId, activityId: data.activityId as string });
    const capturedAt = now();
    recordSnapshotTiming(
      snapshotRenderMetric({ flat: !is3D, standIn, firstPaint: completed?.firstPaint }),
      completed?._startedAt ?? null,
      capturedAt
    );
    if (typeof data.elapsed === 'number') {
      recordAppMetric(
        snapshotPageMetric(data.fastPath === true, { flat: !is3D, standIn }),
        data.elapsed
      );
    }
    recordSnapshotPhases(data.phases);
    recordSnapshotTiles(data.tileStats);
    worker.processing = false;
    worker.currentRequest = null;
    // A render got through, so the host is answering again and the next
    // throttle starts the ladder from its first wait.
    throttleBackoff = TILE_THROTTLE_BACKOFF_MS;
    queueCompleted++;
    updateWatchdog();
    processNext();

    // Drawn from inputs a newer request has replaced: nothing to save.
    if (completed?._superseded) return;
    const base64 = data.base64 as string;
    const activityId = data.activityId as string;
    // A stand-in and its drape can render side by side, and a stand-in that lands second would
    // put the flat image back over the drape the card is showing.
    if (
      standIn &&
      hasTerrainPreview(activityId, style, true) &&
      !isTerrainPreviewDowngraded(activityId, style, true)
    ) {
      return;
    }
    if (__DEV__) {
      log.log(
        `[TerrainSnapshot:${workerId}] Captured ${activityId} (${Math.round(base64.length / 1024)}KB base64${data.tileErrors ? `, ${data.tileErrors} tile errors` : ''})`
      );
    }
    // Saved while the next render runs; the card shows its loading state until
    // emitSnapshotComplete.
    try {
      // Only a drape has an angle worth keeping: a flat render is north-up.
      const pose =
        is3D && !standIn && Number.isFinite(data.bearing) && Number.isFinite(data.pitch)
          ? {
              bearing: data.bearing as number,
              pitch: data.pitch as number,
              windowClass: completed?.windowClass,
            }
          : undefined;
      const uri = standIn
        ? await saveTerrainPreview(activityId, style, true, base64, { downgradedTo: 'flat' })
        : await saveTerrainPreview(activityId, style, is3D, base64, pose ? { pose } : undefined);
      if (__DEV__) log.log(`[TerrainSnapshot:${workerId}] Saved ${activityId} → ${uri}`);
      emitSnapshotComplete(activityId, uri, { mapStyle: style, is3D: standIn || is3D });
      // After the emit, because the card waking is the end of the stage: the
      // JPEG on disk is no use to anyone until something reads it.
      recordSnapshotTiming(SNAPSHOT_SAVE, capturedAt, now());

      if (completed?.firstPaint && completed.standIn && !completed.awaitsPose) {
        requestSnapshot({
          ...completed,
          flat: false,
          standIn: false,
          firstPaint: false,
          backgroundUpgrade: true,
          priority: false,
          upgrade: false,
          _retryAttempt: 0,
        });
      }
      if (completed) {
        downgraded.delete(requestKey(completed));
        // Left in the record: requestSnapshot files a drape it cannot take,
        // and a drape that lands removes its own entry above.
        for (const request of upgradesUnlockedBy(downgraded, completed)) {
          requestSnapshot(request);
        }
      }
    } catch (saveErr) {
      if (__DEV__) {
        console.warn(`[TerrainSnapshot:${workerId}] Save failed for ${activityId}:`, saveErr);
      }
      // The render was counted as done before the save, so this is the only
      // place left that can answer the card.
      if (disposed) return;
      if (completed) rememberFailure(failedRequests, completed);
      emitSnapshotFailed(activityId);
      processNext();
    }
  };

  const snapshotError = (workerId: number, data: SnapshotPageMessage) => {
    const worker = workers[workerId];
    if (!worker) return;
    if (!holdsRender(worker, data, 'error')) return;

    recordSnapshotPhases(data.phases);
    recordSnapshotTiles(data.tileStats);
    stopTimeout(worker);
    worker.processing = false;
    // The page did not have the style, so the retry gives it again.
    if (data.styleMissing === true) worker.stylesHeld.clear();

    const currentRequest = worker.currentRequest;
    worker.currentRequest = null;
    const tileErrors = (data.tileErrors as number) ?? 0;
    const attempt = currentRequest?._retryAttempt ?? 0;
    if (currentRequest?._superseded) {
      queueCompleted++;
      updateWatchdog();
      processNext();
      return;
    }

    // A throttle is the server asking for time, so the whole pool takes it
    // rather than the one request that saw it. The floor only ever moves out
    // while throttles keep arriving, and it is not reset by a retry path, so
    // nothing the athlete does shortens it.
    if (((data.tileThrottles as number) ?? 0) > 0) {
      const at = now();
      if (at >= throttledUntil) {
        throttledUntil = at + throttleBackoff;
        throttleBackoff = Math.min(throttleBackoff * 2, MAX_TILE_THROTTLE_BACKOFF_MS);
      }
    }

    if (currentRequest && attempt < MAX_SNAPSHOT_RETRIES) {
      trace({
        kind: 'retry',
        workerId,
        activityId: data.activityId as string,
        detail: `attempt ${attempt + 1}, ${tileErrors} tile errors`,
      });
      if (__DEV__) {
        console.warn(
          `[TerrainSnapshot:${workerId}] Scheduling retry for ${data.activityId} (attempt ${attempt + 1}, error: ${data.error}, tile errors: ${tileErrors})`
        );
      }
      // Back to the front of the queue, one rung further up the ladder.
      queue.unshift({
        ...currentRequest,
        _retryAttempt: attempt + 1,
        _notBefore: now() + RETRY_DELAY_MS,
      });
      armRetryWake();
      return;
    }
    trace({
      kind: 'fail',
      workerId,
      activityId: data.activityId as string,
      detail: `retries exhausted, ${tileErrors} tile errors`,
    });
    if (__DEV__) {
      console.warn(
        `[TerrainSnapshot:${workerId}] Giving up on ${data.activityId} (error: ${data.error}, tile errors: ${tileErrors})`
      );
    }
    // The drape is out of retries but the flat basemap is still drawable, so
    // the card gets that rather than nothing. It is one more render and not
    // another round of retries, and the same delay applies: the tile host is
    // why this failed.
    const hasStandIn =
      currentRequest &&
      !currentRequest.flat &&
      isTerrainPreviewDowngraded(currentRequest.activityId, currentRequest.mapStyle, true);
    const fallback = currentRequest ? fallbackRequest(currentRequest, !!hasStandIn) : null;
    if ((fallback || hasStandIn) && currentRequest) {
      // Remembered so a later drape success can bring it back. Bounded like
      // the failed set: the oldest goes, and a card that drops out still
      // upgrades whenever it next mounts and asks for itself.
      recordOwedDrape(downgraded, currentRequest, MAX_FAILED_SIZE);
      if (fallback) {
        queue.unshift({ ...fallback, _notBefore: now() + RETRY_DELAY_MS });
        armRetryWake();
      } else {
        queueCompleted++;
        updateWatchdog();
        processNext();
      }
      return;
    }
    // Retries exhausted: kept for a later attempt.
    if (currentRequest) {
      rememberFailure(failedRequests, currentRequest);
      emitSnapshotFailed(currentRequest.activityId);
    }
    queueCompleted++;
    updateWatchdog();
    processNext();
  };

  // Pause the pool's work with the screen, and keep its pages. The WebViews stay
  // mounted while the feed is away, so their documents and styles survive and a
  // resume boots nothing. A worker that was mid-render may not finish drawing
  // while detached, so its request goes back to the front of the queue rather
  // than being counted as failed. A page Android reclaims meanwhile comes back
  // through the renderer recovery, and the watchdog armed on resume covers one
  // that never comes back.
  const setSuspended = (next: boolean) => {
    suspended = next;
    if (next !== wasSuspended) {
      wasSuspended = next;
      trace({ kind: next ? 'suspend' : 'resume' });
    }
    if (!next) {
      // Re-arms the staleness timer, which the suspend cleared and which
      // nothing else would call until the next enqueue. processNext restarts
      // the idle countdown, and a rebuild caught by the suspend gets its
      // deadline back. A released map asked back while the feed was away is
      // rebuilt now.
      for (const worker of workers) {
        if (worker.rebuildOwed) rebuild(worker);
      }
      for (const worker of workers) armRebuildDeadline(worker);
      updateWatchdog();
      processNext();
      return;
    }
    stopRecycle();
    for (const worker of workers) {
      stopRebuildDeadline(worker);
      worker.processing = false;
      stopTimeout(worker);
      const current = worker.currentRequest;
      worker.currentRequest = null;
      if (current) queue.unshift(current);
    }
    // A pause is neither progress nor failure, so the watchdog stops with it.
    // The counts stay, so resuming arms it again.
    stopStaleness();
  };

  const holdForScroll = (hold: boolean) => {
    cancelScrollHold?.();
    cancelScrollHold = null;
    if (hold) {
      scrollHeld = true;
      cancelScrollHold = schedule(() => {
        cancelScrollHold = null;
        scrollHeld = false;
        processNext();
      }, MAX_SCROLL_HOLD_MS);
      return;
    }
    if (!scrollHeld) return;
    scrollHeld = false;
    processNext();
  };

  const retryFailed = () => {
    const requests = retryRequests([...failedRequests.values()], downgraded);
    if (requests.length === 0) return;
    if (__DEV__) log.log(`[TerrainSnapshot] Retrying ${requests.length} snapshots`);
    failedRequests.clear();
    // The athlete asking again is the reset for the one silent retry per key,
    // and the only thing that ever empties this set. Without it, it grows a key
    // per activity and style the pool has failed on for the life of the screen.
    idleRetried.clear();
    upgradeAttempts.clear();
    for (const req of requests) {
      // A downgraded entry is served but is not what a drape asked for, so it
      // is re-queued rather than counted as present. Only a render that got
      // what it asked for is skipped.
      const cached = isCached(req);
      if (
        cached &&
        (req.standIn === true ||
          !isTerrainPreviewDowngraded(req.activityId, req.mapStyle, savesUnderDrape(req)))
      ) {
        continue;
      }
      requestSnapshot(cached ? { ...req, upgrade: true } : req);
    }
  };

  const dispose = () => {
    disposed = true;
    cancelThrottle?.();
    cancelThrottle = null;
    cancelRetry?.();
    cancelRetry = null;
    stopRecycle();
    for (const worker of workers) {
      worker.recovery.cancel();
      stopRebuildDeadline(worker);
      stopTimeout(worker);
    }
    stopStaleness();
    cancelScrollHold?.();
    cancelScrollHold = null;
  };

  return {
    requestSnapshot,
    retryFailed,
    holdForScroll,
    setSuspended,
    mapReady,
    snapshot,
    snapshotError,
    views: () =>
      workers
        .filter((w) => !w.lost)
        .map((w) => ({ id: w.id, key: `${w.id}:${w.viewGeneration}`, gone: w.recovery.gone })),
    surfaces: workers.map((w) => w.surface),
    queueTrace,
    shape: () => ({ queued: queue.length, inFlight: inFlight() }),
    dispose,
    reopen: () => {
      disposed = false;
    },
  };
}
