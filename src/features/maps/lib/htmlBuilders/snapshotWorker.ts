/**
 * HTML builder for a single terrain snapshot worker WebView
 * (`TerrainSnapshotWebView` pool member).
 *
 * Produces the full `<!DOCTYPE html>` string loaded into each worker, with
 * the worker's ID baked in so messages posted back to React Native can be
 * routed to the correct handler. The generated HTML is byte-equivalent to the
 * inline `generateWorkerHtml(id)` template that used to live in
 * `TerrainSnapshotWebView.tsx`, modulo a `<title>` element introduced by the
 * shared `mapLibreHead(...)` helper (inert in WebViews).
 *
 * Kept as a pure function so callers can memoize it off the worker list.
 */
import {
  consoleBridgeScript,
  MAX_MAP_PITCH,
  mapLibreHead,
  newPageNonce,
  visibleInsetScript,
} from './shared';
import { dropRetiredTileCachesScript } from '@/features/maps/lib/tileCacheBudget';
import { regionalSatelliteSourceIds } from '@/features/maps/components/mapStyles';
import { snapshotRenderScript } from './terrainSnapshotScripts';
import { endpointImagesScript } from '@/features/maps/lib/terrain3DPaint';
import { CARD_HEIGHT } from '@/features/activity/light';

/**
 * Snapshot viewport height in CSS pixels. Mirrors the value in
 * `TerrainSnapshotWebView` - kept here so the builder stays self-contained
 * and can be called without the container's module state.
 */
const SNAPSHOT_HEIGHT = CARD_HEIGHT;

/**
 * The page's animation frame loop, and the rule for when it runs.
 *
 * MapLibre paints when something asks it to, so a capture needs a frame in
 * flight to capture. That is a reason to drive one while a request is being
 * rendered and no reason at all to drive one between requests: the pool stays
 * mounted for as long as the feed is focused, so an idle feed with every
 * preview cached held two GL contexts at display refresh for nothing.
 *
 * Every request ends by posting its result, so wrapping the bridge is what
 * stops the loop. That covers the hard timeout and the error paths without a
 * stop call at each of them. A request superseded by a newer one aborts
 * without posting, and the newer one's result stops the loop instead.
 */
export function heartbeatScript(): string {
  return `
    window._heartbeat = (function() {
      var running = false;
      function tick() {
        if (!running) return;
        requestAnimationFrame(tick);
      }
      return {
        start: function() {
          if (running) return;
          running = true;
          requestAnimationFrame(tick);
        },
        stop: function() { running = false; },
        isRunning: function() { return running; }
      };
    })();

    (function() {
      var bridge = window.ReactNativeWebView;
      if (!bridge) return;
      var post = bridge.postMessage.bind(bridge);
      bridge.postMessage = function(payload) {
        try {
          var type = JSON.parse(payload).type;
          if (type === 'snapshot' || type === 'snapshotError') window._heartbeat.stop();
        } catch (e) {
          // A payload that is not our JSON is not a result. Leave the loop be.
        }
        return post(payload);
      };
    })();
  `;
}

/**
 * Names the worker on the release Android's trim posts, which carries no id,
 * and abandons the render that release cut short, as `_releaseMap` does.
 */
function nativeReleaseScript(): string {
  return `
    (function() {
      var bridge = window.ReactNativeWebView;
      if (!bridge) return;
      var post = bridge.postMessage.bind(bridge);
      bridge.postMessage = function(payload) {
        var type = null;
        try {
          type = JSON.parse(payload).type;
        } catch (e) {
          // Not our JSON, so not the release.
        }
        if (type !== 'nativeMapReleased') return post(payload);
        window._releaseMap();
        return post(JSON.stringify({ type: 'nativeMapReleased', workerId: window._workerId }));
      };
    })();
  `;
}

/**
 * Build the complete HTML string for a terrain snapshot worker WebView.
 *
 * The `workerId` is embedded directly into the page so postMessage
 * payloads can be routed back to the matching `WorkerState` on the JS side.
 */
/**
 * What a worker's map is constructed with.
 *
 * Empty on purpose: a boot style is thrown away by the first `setStyle` and
 * every byte it fetches is one the first head card waits behind.
 */
const SNAPSHOT_BOOT_STYLE = { version: 8, sources: {}, layers: [] } as const;

export function buildSnapshotWorkerHtml(workerId: number): string {
  const nonce = newPageNonce();
  return `${mapLibreHead({ title: 'Snapshot Worker', mapHeight: `${SNAPSHOT_HEIGHT}px`, nonce })}
<body>
  <div id="map"></div>
  <script nonce="${nonce}">
    // Worker identity - used to route messages back to the correct handler
    window._workerId = ${workerId};

    // Bridge console to React Native
    ${consoleBridgeScript({ workerId: 'window._workerId' })}

    // The sources whose 404 is out of coverage rather than a missing tile.
    window._regionalSatelliteSources = ${JSON.stringify(regionalSatelliteSourceIds())};

    // Generation counter for race condition guard
    window._snapshotGen = 0;

    // Track current base style for reuse optimisation
    window._currentBaseStyle = null;

${dropRetiredTileCachesScript()}

${visibleInsetScript()}

    window._rn_log('Initialising MapLibre (worker ${workerId})...');

    // An empty style, so the boot fetches nothing. Every render calls setStyle
    // with the style it actually wants, and _currentBaseStyle is null above,
    // so the first request takes that path exactly as it did when this booted
    // on the remote Liberty style. What that cost was a style document, its
    // TileJSON, its sprite, its glyphs and a screen of Zurich tiles per worker
    // per focus, thrown away by the first render, and on a slow link the head
    // cards waited on Zurich. Offline it was worse: the boot never loaded, so
    // the pool never became ready and no card was ever told why. MapLibre
    // fires load for an empty style with no request at all, so mapReady now
    // arrives at parse time and offline alike.
    window._bootStyle = ${JSON.stringify(SNAPSHOT_BOOT_STYLE)};

    // Builds the worker's map on the empty style. Run at boot and again by
    // each recycle, so a rebuilt map carries the same options and handlers.
    window._bootMap = function() {
      window.map = new maplibregl.Map({
        container: 'map',
        style: window._bootStyle,
        // Overwritten by the first render's jumpTo, and it fetches nothing now
        // that no source is mounted under it.
        center: [8.5, 47.3],
        zoom: 10,
        pitch: 60,
        maxPitch: ${MAX_MAP_PITCH},
        attributionControl: false,
        antialias: true,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
        },
        pixelRatio: window.devicePixelRatio || 2,
        // The map lives as long as the feed, and every tile its cache evicts
        // leaves a GPU texture in a pool only removing the map frees. So it
        // keeps no tile beyond the preview in hand: a repeat comes back from
        // the device's tile store, not from GPU memory held for the session.
        maxTileCacheSize: 0,
      });
      ${endpointImagesScript('window.map')}

      window.map.on('load', function() {
        window._rn_log('Map loaded OK (worker ${workerId})');
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'mapReady',
            workerId: window._workerId,
          }));
        }
      });

      window._tileErrorCount = 0;
      // Counted apart from the errors above. A 429 or a 503 is the server asking
      // to be left alone, which is a different event from a decode failure and
      // the pool answers it by waiting rather than by retrying.
      window._tileThrottleCount = 0;

      window.map.on('error', function(e) {
        var msg = e.error ? e.error.message : JSON.stringify(e);
        var status = e.error && e.error.status;
        // MapLibre fires no error for a tile that answered 404: it marks the
        // tile errored and says nothing. Those are read from the source
        // caches by _tileFailures. A 404 with no source is a sprite or glyph.
        var is404 = status === 404 || /HTTP 404/.test(msg);
        if (is404 && !e.sourceId) return;
        window._rn_log('Map error: ' + msg);
        if (e.sourceId || (e.error && (status >= 400 || /tile|source|fetch|network|load/i.test(msg)))) {
          window._tileErrorCount++;
          if (status === 429 || status === 503 || /HTTP (429|503)/.test(msg)) {
            window._tileThrottleCount++;
          }
        }
      });

      // Track tile loading progress per source
      window._tileStats = {};

      window.map.on('data', function(e) {
        if (e.dataType === 'source' && e.sourceId && e.tile) {
          if (!window._tileStats[e.sourceId]) {
            window._tileStats[e.sourceId] = { loaded: 0, total: 0 };
          }
          window._tileStats[e.sourceId].loaded++;
          var s = window._tileStats[e.sourceId];
          if (s.loaded % 5 === 0 || s.loaded <= 2) {
            window._rn_log('Tiles [' + e.sourceId + ']: ' + s.loaded + ' loaded');
          }
        }
      });

      window.map.on('dataloading', function(e) {
        if (e.dataType === 'source' && e.sourceId) {
          if (!window._tileStats[e.sourceId]) {
            window._tileStats[e.sourceId] = { loaded: 0, total: 0 };
          }
          window._tileStats[e.sourceId].total++;
        }
      });
    };
    window._bootMap();

    // Tile failures of the render in hand: the error events counted, or the
    // in-view tiles MapLibre holds as errored (its tileManagers), whichever is larger. The
    // regional satellite source is left out, since a tile outside its
    // coverage is drawn by the global layer beneath.
    window._tileFailures = function() {
      var held = 0;
      try {
        var caches = window.map.style.tileManagers;
        if (!caches) {
          if (!window._tileManagersMissingLogged) {
            window._tileManagersMissingLogged = true;
            window._rn_log('Tile states unreadable: the style has no tileManagers');
          }
          caches = {};
        }
        Object.keys(caches).forEach(function(id) {
          if (window._regionalSatelliteSources.indexOf(id) !== -1) return;
          var cache = caches[id];
          cache.getIds().forEach(function(key) {
            var tile = cache.getTileByID(key);
            if (tile && tile.state === 'errored') held++;
          });
        });
      } catch (e) {
        // A style mid-swap has no caches to read.
      }
      return Math.max(window._tileErrorCount, held);
    };

    // The map keeps the GPU state of every style it has drawn for as long as
    // it lives, and this page lives as long as the feed. Removing it loses
    // its GL context, which is what hands that memory back to the driver.
    window._recycleMap = function() {
      try { window.map.remove(); } catch (e) {}
      window._currentBaseStyle = null;
      window._currentBaseMode = null;
      window._bootMap();
    };

    // The background release: the map goes with its GL context, and a render
    // in flight is abandoned, since the pool has put it back on its queue. The
    // page and the styles it holds stay, and a recycle brings the map back.
    window._releaseMap = function() {
      window._snapshotGen = -1;
      if (window._heartbeat) window._heartbeat.stop();
      try { if (window.map) window.map.remove(); } catch (e) {}
      window.map = null;
      window._currentBaseStyle = null;
      window._currentBaseMode = null;
    };
    // Android's trim reaches a page carrying this marker with its own release.
    window._veloqReleasableMap = true;

${heartbeatScript()}

${nativeReleaseScript()}

${snapshotRenderScript()}
  </script>
</body>
</html>`;
}

/** Takes a worker's map down for the background release. */
export function buildReleaseSnapshotMapScript(): string {
  return 'window._releaseMap && window._releaseMap(); true;';
}

/**
 * Rebuilds a worker's map, sent by the pool once it has been idle a while and
 * when a released map comes back.
 */
export function buildRecycleSnapshotMapScript(): string {
  return 'window._recycleMap && window._recycleMap(); true;';
}
