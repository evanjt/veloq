/**
 * Inline JavaScript snippets shared between WebView HTML builders
 * (`buildMapSurfaceHtml`, `buildSnapshotWorkerHtml`). Keeping them here as
 * string exports lets each builder compose its template from the same
 * primitives without runtime overhead or duplication.
 */

import { dropRetiredTileCachesScript } from '@/features/maps/lib/tileCacheBudget';
import { jsNumber, jsPadding } from '@/features/maps/lib/webViewLiterals';
import type { MapPadding } from './mapSurface';
import { mapPageBaseUrl } from '@/features/maps/lib/tileTransport';
import {
  MAPLIBRE_GL_CSS_FILE,
  MAPLIBRE_GL_JS_FILE,
} from '@/features/maps/assets/maplibreRenderer.generated';

/**
 * Bridges calls to `window._rn_log(msg)` to React Native via postMessage.
 * Receivers should handle `{ type: 'console', message: string }` messages.
 * Optionally also carries `workerId` when building worker-style WebViews.
 */
export function consoleBridgeScript(options: { workerId?: string } = {}): string {
  const workerField = options.workerId ? `, workerId: ${options.workerId}` : '';
  return `
    window._rn_log = function(msg) {
      try {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'console',
            message: String(msg)${workerField}
          }));
        }
      } catch (e) {}
    };
  `;
}

/**
 * Drops the Cache API buckets earlier builds filled.
 *
 * Every tile, the sprite and the glyphs are asked for by URL and answered by
 * the platform interceptor, so the page keeps no cache of its own and
 * registers no protocol: the terrain DEM, the basemap, the heatmap and the
 * bundled assets all go through the intercept.
 */
export function tileProtocolsScript(): string {
  return `
${dropRetiredTileCachesScript()}
  `;
}

/**
 * Reports a page whose terrain has no elevation tiles.
 *
 * The renderer ships in the app but the DEM tiles do not, so an offline 3D
 * open draws a flat map that looks like broken 3D. Reported once, after the
 * page has settled, so the caller can drop terrain and say why.
 *
 * Deliveries and failures, not cache hits and misses: the DEM comes through
 * the intercept, so the page has no handler of its own on that path and reads
 * both off MapLibre's source events for the `terrain` source instead. A page
 * with failures and no deliveries has no terrain at all.
 *
 * Defines `window._veloqTerrainReport` with `reset()`, `watch(map)`,
 * `report()` and `reportOnceSettled(map)`, which reports a second after the
 * map next goes idle, and a second after any DEM tile that fails once it has,
 * since a failure can land after the idle and still leaves a flat map.
 */
export function terrainReportScript(): string {
  return `
    window._veloqTerrainReport = (function() {
      var delivered = 0, failed = 0, sent = false, settled = false, timer = null;
      function cancel() {
        if (timer !== null) clearTimeout(timer);
        timer = null;
      }
      function schedule() {
        cancel();
        timer = setTimeout(report, 1000);
      }
      function report() {
        timer = null;
        // A report that outlives the terrain would put a notice over the flat map.
        if (!window._veloq || !window._veloq.terrain) return;
        if (sent || delivered > 0 || failed === 0) return;
        sent = true;
        window._rn_log('sending terrainUnavailable - ' + failed + ' DEM tiles failed');
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'terrainUnavailable',
            reason: 'no terrain tiles: ' + failed + ' failed, none delivered'
          }));
        }
      }
      return {
        cancel: cancel,
        reset: function() { cancel(); delivered = 0; failed = 0; sent = false; settled = false; },
        watch: function(map) {
          map.on('sourcedata', function(e) {
            if (e.sourceId === 'terrain' && e.tile) delivered++;
          });
          map.on('error', function(e) {
            if (e.sourceId === 'terrain' && e.tile) {
              failed++;
              // A failure can land after the last render, and idle only fires
              // from a render, so without one the report never goes out.
              if (typeof map.triggerRepaint === 'function') map.triggerRepaint();
              if (settled) schedule();
            }
          });
        },
        report: report,
        reportOnceSettled: function(map) {
          map.once('idle', function() {
            settled = true;
            schedule();
          });
        },
      };
    })();
  `;
}

/**
 * The least time between two warms of one source. A warm inside the tile
 * client's idle window costs the request and nothing else.
 */
export const TILE_HOST_WARM_INTERVAL_MS = 5000;

/**
 * Asks the loopback listener to open the connection to each source's tile host
 * when a pan starts.
 *
 * After a pause longer than the tile client keeps its connection, a pan's first
 * misses wait on a new handshake. `movestart` comes a couple of hundred
 * milliseconds before the first tile ask, so a warm sent then has the
 * connection open when the misses arrive. One goes to
 * `<shard origin>/<token>/<source>/warm` per source whose tiles the listener
 * serves, at most once per `TILE_HOST_WARM_INTERVAL_MS`, and its answer is
 * ignored. A page whose tiles name no listener, which is every iOS page, sends
 * nothing.
 *
 * Defines `window._veloqTileWarm` with `watch(map)`.
 */
export function tileHostWarmScript(): string {
  return `
    window._veloqTileWarm = (function() {
      var LISTENER_TILE = /^(http:\\/\\/127\\.0\\.0\\.1:\\d+)\\/([^\\/]+)\\/([^\\/]+)\\//;
      var lastWarm = {};
      function warm(map) {
        var style;
        try { style = map.getStyle(); } catch (e) { return; }
        var sources = (style && style.sources) || {};
        var now = Date.now();
        Object.keys(sources).forEach(function(id) {
          var tiles = sources[id] && sources[id].tiles;
          var listener = tiles && tiles.length ? LISTENER_TILE.exec(tiles[0]) : null;
          if (!listener) return;
          var source = listener[3];
          if (now - (lastWarm[source] || 0) < ${TILE_HOST_WARM_INTERVAL_MS}) return;
          lastWarm[source] = now;
          try {
            fetch(listener[1] + '/' + listener[2] + '/' + source + '/warm', { cache: 'no-store' })
              .catch(function() {});
          } catch (e) {}
        });
      }
      return {
        watch: function(map) {
          map.on('movestart', function() { warm(map); });
        },
      };
    })();
  `;
}

/**
 * Chooses the camera a 3D render is drawn from so the terrain does not cover
 * the route.
 *
 * `window._veloqRouteSight(map, origin, coords)` holds the sight lines to up to
 * 200 route points. It places the eye for a camera (centre on the terrain, the
 * viewport's half height over tan(fov / 2) pixels back along the view) and
 * counts a point hidden when the rendered terrain along the ray from it to the
 * eye rises 3 m above the ray. The ray is read outward from the point at
 * distances growing with the square of the step, so the first read is a 256th
 * of the way to the eye: the ground beside the road, a valley side or a slope
 * the road runs behind, is what hides it most often, and the ray is low there,
 * while near the eye it is high enough that only a wide mountain reaches it.
 * `queryTerrainElevation` already includes the exaggeration, so heights are
 * compared as read. A point with no loaded DEM is clear. It answers null on a
 * map with no terrain query. `height(lng, lat)` is the terrain height it reads,
 * and `hidden(cam)` is the fraction of points hidden.
 * `inSight(cam, frame, allowMissed)` counts the points the camera both sees and
 * projects inside `frame`, a box in pixels, and stops as soon as more than
 * `allowMissed` are missed, since the count can then no longer win.
 *
 * `window._pickUnhiddenCamera(map, camera, coords, spans, fit)` keeps the
 * request camera at 5% hidden or less. Otherwise the least hidden of its turns
 * of 180, 90 and 270 degrees and the request bearing at pitch 40 is returned,
 * the first listed winning a tie. Every candidate keeps the request's centre.
 * A page that fits its frame passes `fit`, which returns a candidate camera
 * fitted to the frame; each candidate is fitted before it is scored, and the
 * fit recentres it.
 *
 * `window._pickClearestCamera(map, camera, coords, fit, inset)` returns the
 * camera from `window._veloqCameraGrid(camera)` that shows the most route
 * points unhidden and inside the frame `inset` leaves, each candidate after the
 * first fitted by `fit` before it is scored. The grid is the request bearing
 * and its turns in 30 degree steps, nearest first, at the request pitch, then
 * the same turns at each lower pitch of 45 and 35. A fit is the costly step,
 * so the grid is ranked on its sight lines as it stands, and the four that see
 * the most, if they see more than the request camera, are the ones fitted and
 * scored. The first listed wins a tie, so the same route over the same terrain
 * gives the same camera, and a camera that shows every point ends the search.
 */
export function terrainVisibilityScript(): string {
  return `
    window._veloqRouteSight = function(map, origin, coords) {
      var CLEARANCE_M = 3, RAY_STEPS = 16, MAX_POINTS = 200, EDGE_PX = 1;
      if (!map || !map.queryTerrainElevation || !map.transform || !coords || coords.length < 2) return null;
      var rad = Math.PI / 180;
      var fov = (map.transform.fov || 36.87) * rad;
      var viewH = map.transform.height || 240;
      var mPerDegLat = 111320;
      var mPerDegLng = 111320 * Math.cos(origin[1] * rad);
      // The library's terrain query works out every tile covering the view, on every call, to
      // choose the zoom it reads the DEM at, and that is nearly all of its cost. The view is the
      // same for every read here, so the zoom is taken from one query and the rest read the DEM at
      // it directly, which gives the same heights. A renderer without that lookup is read through
      // the query.
      var readAtZoom = (function() {
        var terrain = map.terrain;
        var LngLat = window.maplibregl && window.maplibregl.LngLat;
        if (!terrain || !LngLat || typeof terrain.getElevationForLngLatZoom !== 'function') return null;
        var lookup = terrain.getElevationForLngLatZoom;
        var own = Object.prototype.hasOwnProperty.call(terrain, 'getElevationForLngLatZoom');
        var zoom = null;
        terrain.getElevationForLngLatZoom = function(at, z) { zoom = z; return lookup.call(terrain, at, z); };
        try {
          map.queryTerrainElevation(origin);
        } finally {
          if (own) terrain.getElevationForLngLatZoom = lookup;
          else delete terrain.getElevationForLngLatZoom;
        }
        if (typeof zoom !== 'number') return null;
        return function(lng, lat) { return lookup.call(terrain, new LngLat(lng, lat), zoom); };
      })();
      function height(lng, lat) {
        var e = readAtZoom ? readAtZoom(lng, lat) : map.queryTerrainElevation([lng, lat]);
        return typeof e === 'number' && isFinite(e) ? e : null;
      }
      var step = Math.max(1, Math.ceil(coords.length / MAX_POINTS));
      var pts = [];
      for (var i = 0; i < coords.length; i += step) {
        var ez = height(coords[i][0], coords[i][1]);
        pts.push({ lng: coords[i][0], lat: coords[i][1], z: ez === null ? 0 : ez });
      }
      function eyeOf(cam) {
        var mpp = 40075016.686 * Math.cos(cam.center[1] * rad) / (512 * Math.pow(2, cam.zoom));
        var dist = (viewH / 2) / Math.tan(fov / 2) * mpp;
        var pitch = cam.pitch * rad, bear = cam.bearing * rad;
        var cz = height(cam.center[0], cam.center[1]);
        var horiz = dist * Math.sin(pitch);
        // The page draws the centre in the middle of the part its padding leaves, so the eye,
        // which sits over the middle of the whole frame, is off the centre by the difference.
        var pad = cam.padding || (map.getPadding ? map.getPadding() : null) || {};
        var shiftX = ((pad.left || 0) - (pad.right || 0)) / 2 * mpp;
        var shiftY = ((pad.top || 0) - (pad.bottom || 0)) / 2 * mpp / Math.max(Math.cos(pitch), 0.2);
        var fwdE = Math.sin(bear), fwdN = Math.cos(bear);
        return {
          e: (cam.center[0] - origin[0]) * mPerDegLng - fwdE * horiz + fwdE * shiftY - fwdN * shiftX,
          n: (cam.center[1] - origin[1]) * mPerDegLat - fwdN * horiz + fwdN * shiftY + fwdE * shiftX,
          z: (cz === null ? 0 : cz) + dist * Math.cos(pitch)
        };
      }
      function blocked(eye, pt) {
        var pe = (pt.lng - origin[0]) * mPerDegLng, pn = (pt.lat - origin[1]) * mPerDegLat;
        for (var s = 1; s < RAY_STEPS; s++) {
          var t = 1 - (s / RAY_STEPS) * (s / RAY_STEPS);
          var te = eye.e + (pe - eye.e) * t, tn = eye.n + (pn - eye.n) * t;
          var terrain = height(origin[0] + te / mPerDegLng, origin[1] + tn / mPerDegLat);
          if (terrain !== null && terrain > eye.z + (pt.z - eye.z) * t + CLEARANCE_M) return true;
        }
        return false;
      }
      return {
        count: pts.length,
        height: height,
        hidden: function(cam) {
          var eye = eyeOf(cam);
          var count = 0;
          for (var p = 0; p < pts.length; p++) if (blocked(eye, pts[p])) count++;
          return count / pts.length;
        },
        seen: function(cam, allowMissed) {
          var eye = eyeOf(cam);
          var seen = 0, missed = 0;
          for (var p = 0; p < pts.length; p++) {
            if (!blocked(eye, pts[p])) seen++;
            else if (++missed > allowMissed) break;
          }
          return seen;
        },
        inSight: function(cam, frame, allowMissed) {
          var keep = map.getCenter();
          var before = {
            center: keep.lng === undefined ? [keep[0], keep[1]] : [keep.lng, keep.lat],
            zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(),
          };
          map.jumpTo({ center: cam.center, zoom: cam.zoom, bearing: cam.bearing, pitch: cam.pitch });
          var framed = [];
          try {
            for (var f = 0; f < pts.length; f++) {
              var at = map.project([pts[f].lng, pts[f].lat]);
              framed.push(isFinite(at.x) && isFinite(at.y)
                && at.x >= frame.left - EDGE_PX && at.x <= frame.right + EDGE_PX
                && at.y >= frame.top - EDGE_PX && at.y <= frame.bottom + EDGE_PX);
            }
          } finally {
            map.jumpTo(before);
          }
          var eye = eyeOf(cam);
          var seen = 0, missed = 0;
          for (var p = 0; p < pts.length; p++) {
            if (framed[p] && !blocked(eye, pts[p])) seen++;
            else if (++missed > allowMissed) break;
          }
          return seen;
        }
      };
    };

    window._pickUnhiddenCamera = function(map, camera, coords, spans, fit) {
      var KEEP_BELOW = 0.05;
      var sight = window._veloqRouteSight(map, camera.center, coords);
      if (!sight) return camera;
      var bestHidden = sight.hidden(camera);
      if (bestHidden <= KEEP_BELOW) return camera;
      var best = camera;
      var turns = [180, 90, 270];
      var candidates = [];
      for (var k = 0; k < turns.length; k++) {
        var bearing = (camera.bearing + turns[k]) % 360;
        candidates.push({
          center: camera.center,
          zoom: camera.zoom, bearing: bearing, pitch: camera.pitch
        });
      }
      candidates.push({ center: camera.center, zoom: camera.zoom, bearing: camera.bearing, pitch: 40 });
      if (fit) {
        for (var f = 0; f < candidates.length; f++) candidates[f] = fit(candidates[f]) || candidates[f];
      }
      for (var c = 0; c < candidates.length; c++) {
        var h = sight.hidden(candidates[c]);
        if (h < bestHidden) { bestHidden = h; best = candidates[c]; }
      }
      return best;
    };

    window._veloqCameraGrid = function(camera) {
      var TURNS = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180];
      var LOWER_PITCHES = [45, 35];
      var pitches = [camera.pitch];
      for (var lp = 0; lp < LOWER_PITCHES.length; lp++) {
        if (LOWER_PITCHES[lp] < camera.pitch) pitches.push(LOWER_PITCHES[lp]);
      }
      var grid = [];
      for (var p = 0; p < pitches.length; p++) {
        for (var k = 0; k < TURNS.length; k++) {
          grid.push({
            center: camera.center, zoom: camera.zoom,
            bearing: ((camera.bearing + TURNS[k]) % 360 + 360) % 360, pitch: pitches[p]
          });
        }
      }
      grid[0] = camera;
      return grid;
    };

    window._pickClearestCamera = function(map, camera, coords, fit, inset) {
      var sight = window._veloqRouteSight(map, camera.center, coords);
      if (!sight) return camera;
      var edges = typeof inset === 'number'
        ? { top: inset, right: inset, bottom: inset, left: inset }
        : inset || { top: 0, right: 0, bottom: 0, left: 0 };
      var box = map.getContainer ? map.getContainer() : null;
      var width = box ? box.clientWidth : map.transform.width;
      var tall = box ? box.clientHeight : map.transform.height;
      var frame = { left: edges.left, top: edges.top, right: width - edges.right, bottom: tall - edges.bottom };
      var FINALISTS = 4;
      var best = camera;
      var bestSeen = sight.inSight(camera, frame, sight.count);
      if (bestSeen === sight.count) return camera;
      // A fit costs far more than a set of sight lines, so every camera in the grid is first
      // scored as it stands, and only those that see more than the request camera, at most
      // FINALISTS of them, most seen first and then in grid order, are fitted and scored in full.
      var grid = window._veloqCameraGrid(camera);
      var rough = [];
      for (var c = 1; c < grid.length; c++) {
        var roughSeen = sight.seen(grid[c], sight.count - bestSeen - 1);
        if (roughSeen > bestSeen) rough.push({ at: c, seen: roughSeen });
      }
      rough.sort(function(a, b) { return b.seen - a.seen || a.at - b.at; });
      var finalists = rough.slice(0, FINALISTS).sort(function(a, b) { return a.at - b.at; });
      for (var n = 0; n < finalists.length && bestSeen < sight.count; n++) {
        var picked = grid[finalists[n].at];
        var candidate = fit ? fit(picked) || picked : picked;
        var seen = sight.inSight(candidate, frame, sight.count - bestSeen - 1);
        if (seen > bestSeen) { bestSeen = seen; best = candidate; }
      }
      return best;
    };
  `;
}

/**
 * Standard HTML head: MapLibre GL JS, inline CSS for full-bleed map.
 * `mapHeight` defaults to `100vh`; pass a pixel value for fixed-height workers.
 *
 * The renderer and its stylesheet ship in the app and are asked for on the
 * page's own origin, where the platform interceptor answers them out of the
 * bundle, so a device with no radio and a cold WebView HTTP cache still draws
 * a map, and no page string carries its own megabyte-sized copy. The script
 * is a plain blocking one, so every page script after it can use `maplibregl`.
 * This is the one place it happens, so all three page builders stay identical.
 */
/**
 * Takes the page out of the keyboard tab order. The renderer gives its canvas
 * a tab stop, and a stop inside the page raises the on-screen keyboard and
 * makes a screen reader announce it. The page answers no key, so nothing in it
 * is a control. Elements added later are caught as they arrive.
 */
const PAGE_FOCUS_LOCK_SCRIPT = `(function () {
    var lock = function (root) {
      var stops = root.querySelectorAll('[tabindex],canvas,a,button,input');
      for (var i = 0; i < stops.length; i++) stops[i].setAttribute('tabindex', '-1');
    };
    document.addEventListener('DOMContentLoaded', function () {
      document.body.setAttribute('tabindex', '-1');
      lock(document);
      new MutationObserver(function () { lock(document); })
        .observe(document.body, { childList: true, subtree: true });
    });
  })();`;

export function mapLibreHead(options: { title?: string; mapHeight?: string } = {}): string {
  const height = options.mapHeight ?? '100vh';
  const title = options.title ?? 'Map';
  const assets = `${mapPageBaseUrl()}veloq-asset/`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>${title}</title>
  <link rel="stylesheet" href="${assets}${MAPLIBRE_GL_CSS_FILE}">
  <script id="maplibre-gl" src="${assets}${MAPLIBRE_GL_JS_FILE}"></script>
  <style>
    body { margin: 0; padding: 0; overflow: hidden; }
    #map { width: 100vw; height: ${height}; }
  </style>
  <script id="maplibre-gl-focus-lock">${PAGE_FOCUS_LOCK_SCRIPT}</script>
</head>`;
}

/**
 * The one statement every page swaps its style with. `map` and `style` are
 * page expressions.
 *
 * Terrain is cleared first. A swap to a style with another sprite or glyph
 * set builds a new style, which has no projection until it loads, and the
 * renderer goes on drawing the old terrain's depth pass against it in the
 * meantime and throws from inside its frame. A style that names `terrain`
 * turns it back on as it loads.
 */
export function setStyleStatement(map: string, style: string): string {
  return `if (${map}.getTerrain()) ${map}.setTerrain(null); ${map}.setStyle(${style});`;
}

/**
 * Tears the page's map down in place. `map.remove()` releases the GL context
 * and every texture; the page is reloaded before anything asks for it again.
 */
export function buildReleaseMapScript(): string {
  return `
    (function() {
      if (window.map) {
        try { window.map.remove(); } catch (e) {}
        window.map = null;
      }
    })();
    true;
  `;
}

/**
 * The page's copy of the system reduce-motion setting.
 *
 * The WebView reads the setting once at process start, and MapLibre reads its
 * `reduceMotion` option once at construction, so neither follows a change made
 * while the app runs. The page builders set this before the map is made and the
 * host injects it again on every change, and every scripted camera move reads
 * it through `motionDurationExpression` when it runs.
 */
export function setReduceMotionStatement(enabled: boolean): string {
  return `window._veloqReduceMotion = ${enabled === true};`;
}

/** Injects a changed reduce-motion setting into a page that is already up. */
export function buildSetReduceMotionScript(enabled: boolean): string {
  return `${setReduceMotionStatement(enabled)} true;`;
}

/**
 * A page-side expression for a camera move's duration: none while reduce
 * motion is on, `durationMs` otherwise. Read when the script runs, so a script
 * built before a change still honours it. Never pair it with `essential: true`,
 * which makes MapLibre animate regardless.
 */
export function motionDurationExpression(durationMs: number): string {
  return `(window._veloqReduceMotion ? 0 : ${jsNumber(durationMs, 0)})`;
}

/**
 * The steepest tilt a page's map allows. Past this the top edge of the view reaches the horizon, so
 * a two-finger tilt carries the track into the sky and off the visible area.
 */
export const MAX_MAP_PITCH = 70;

/**
 * The camera padding of a page's map, kept as the part of the page nothing covers. With it set
 * the camera's centre is the middle of what the athlete sees, so tilt, rotate, the compass reset
 * and the centre a saved camera reports all work around that point.
 *
 * Each fit is worked out with the padding off and then applied, so the library's own padding
 * handling cannot count the same cover twice. `_veloqSetInset` keeps the point at the middle of
 * the old frame at the middle of the new one, `_veloqFitInset` fits bounds to the new frame.
 */
export function visibleInsetScript(): string {
  return `
    window._veloqInset = { top: 0, right: 0, bottom: 0, left: 0 };
    window._veloqNormaliseInset = function(inset) {
      if (typeof inset === 'number') return { top: inset, right: inset, bottom: inset, left: inset };
      return inset;
    };
    window._veloqFrameCentre = function(inset) {
      var box = window.map.getContainer();
      return [
        (inset.left + box.clientWidth - inset.right) / 2,
        (inset.top + box.clientHeight - inset.bottom) / 2,
      ];
    };
    // A tilted view stretches a screen row into more ground the further it is from the camera centre,
    // so a point read off the frame is only the frame's middle when the view is flat. Frame
    // arithmetic is therefore done at pitch 0 and the pitch put back.
    window._veloqFlat = function(read) {
      var map = window.map;
      var pitch = map.getPitch();
      if (!pitch) return read();
      map.jumpTo({ pitch: 0 });
      try {
        return read();
      } finally {
        map.jumpTo({ pitch: pitch });
      }
    };
    window._veloqMoveTo = function(options, duration) {
      // Over terrain an ease leaves the centre elevation at its last value unless it is told to
      // settle it, which draws the route off its place.
      options.freezeElevation = true;
      if (duration > 0) {
        options.duration = duration;
        window.map.easeTo(options);
      } else {
        window.map.jumpTo(options);
      }
    };
    // Pads the map by 'inset' and keeps what sits at the middle of the 'from' frame at the middle of
    // the new one. 'from' is the inset the view was last framed for, and defaults to the current one.
    window._veloqSetInset = function(inset, duration, from) {
      var map = window.map;
      if (!map) return;
      inset = window._veloqNormaliseInset(inset);
      var oldFrame = window._veloqFrameCentre(from ? window._veloqNormaliseInset(from) : window._veloqInset);
      var kept = window._veloqFlat(function() { return map.unproject(oldFrame); });
      window._veloqInset = inset;
      window._veloqMoveTo({ padding: inset, center: kept }, duration);
    };
    // Fits the ground the 'from' frame showed into the 'inset' frame, at the map's bearing and pitch,
    // so the same view is kept in a smaller or larger visible area.
    window._veloqKeepVisible = function(from, inset, duration) {
      var map = window.map;
      if (!map) return;
      from = window._veloqNormaliseInset(from);
      var box = map.getContainer();
      var corners = window._veloqFlat(function() {
        return [
          [from.left, from.top], [box.clientWidth - from.right, from.top],
          [box.clientWidth - from.right, box.clientHeight - from.bottom], [from.left, box.clientHeight - from.bottom],
        ].map(function(at) { var p = map.unproject(at); return [p.lng, p.lat]; });
      });
      window._veloqFitInset(corners, inset, duration);
    };
    // The points a fit works from: a pair is a bounds pair and stands for its four corners, a longer
    // list is the route itself, sampled to at most 200 points.
    window._veloqFitPoints = function(points) {
      if (points.length === 2) {
        var lo = points[0], hi = points[1];
        return [[lo[0], lo[1]], [hi[0], lo[1]], [hi[0], hi[1]], [lo[0], hi[1]]];
      }
      if (points.length <= 200) return points;
      var sampled = [];
      for (var i = 0; i < 200; i++) sampled.push(points[Math.round(i * (points.length - 1) / 199)]);
      return sampled;
    };
    window._veloqBoundsOf = function(points) {
      var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
      for (var i = 0; i < points.length; i++) {
        lo = [Math.min(lo[0], points[i][0]), Math.min(lo[1], points[i][1])];
        hi = [Math.max(hi[0], points[i][0]), Math.max(hi[1], points[i][1])];
      }
      return [lo, hi];
    };
    // At a pitch above 0 the library's fit leaves the route in part of the frame, since it works
    // the zoom out for a flat view. Starting from that camera, this moves the centre to the middle of
    // the route's projected box and scales the zoom by the tighter side of the room the inset leaves,
    // on the live transform so loaded terrain counts, until the scale is within 0.2% of 1 and the
    // box is centred, at most 12 rounds. The camera is then kept above the terrain under it.
    window._veloqRefineFit = function(points, inset, target, maxZoom) {
      var map = window.map;
      var box = map.getContainer();
      var room = [box.clientWidth - inset.left - inset.right, box.clientHeight - inset.top - inset.bottom];
      map.jumpTo({ padding: inset, center: target.center, zoom: target.zoom, bearing: target.bearing });
      var screenBox = function() {
        var lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
        for (var i = 0; i < points.length; i++) {
          var at = map.project(points[i]);
          if (!isFinite(at.x) || !isFinite(at.y)) return null;
          lo = [Math.min(lo[0], at.x), Math.min(lo[1], at.y)];
          hi = [Math.max(hi[0], at.x), Math.max(hi[1], at.y)];
        }
        return { lo: lo, hi: hi };
      };
      for (var round = 0; round < 12; round++) {
        var measured = screenBox();
        if (!measured) return null;
        map.jumpTo({ center: map.unproject([(measured.lo[0] + measured.hi[0]) / 2, (measured.lo[1] + measured.hi[1]) / 2]) });
        measured = screenBox();
        if (!measured) return null;
        var scale = Math.min(
          room[0] / Math.max(measured.hi[0] - measured.lo[0], 1e-6),
          room[1] / Math.max(measured.hi[1] - measured.lo[1], 1e-6)
        );
        var zoom = map.getZoom() + Math.log(scale) / Math.LN2;
        var capped = maxZoom !== undefined && maxZoom !== null && zoom > maxZoom;
        if (capped) zoom = maxZoom;
        map.jumpTo({ zoom: zoom });
        if (capped || Math.abs(scale - 1) < 0.002) break;
      }
      window._veloqClearTerrain();
      return { center: map.getCenter(), zoom: map.getZoom(), bearing: target.bearing, padding: inset };
    };
    // Zooming in lowers the camera, and over relief it can end under the ground behind the view. This
    // raises it by zooming out in quarter steps, at most 24, until the eye clears the terrain beneath
    // it by a quarter of its height over the centre. A map with no terrain query is left alone.
    window._veloqClearTerrain = function() {
      var map = window.map;
      if (!map.queryTerrainElevation || !map.getFreeCameraOptions) return;
      for (var step = 0; step < 24; step++) {
        var eye = map.getFreeCameraOptions().position;
        var below = map.queryTerrainElevation(map.getCenter());
        var ground = map.queryTerrainElevation(eye.toLngLat());
        var altitude = eye.toAltitude();
        if (typeof below !== 'number' || typeof ground !== 'number') return;
        if (altitude - ground >= 0.25 * (altitude - below)) return;
        map.jumpTo({ zoom: map.getZoom() - 0.25 });
      }
    };
    // Relief under the subject loads while and after the camera flies there, and a fit worked out
    // before it is off by what it lifts. When the map next goes idle the fit is worked out again
    // from where the camera came to rest, once, unless a later fit has taken over.
    window._veloqRefitOnIdle = function(points, inset, maxZoom) {
      var map = window.map;
      var token = window._veloqFitToken = (window._veloqFitToken || 0) + 1;
      map.once('idle', function() {
        if (window._veloqFitToken !== token) return;
        var rest = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), padding: window._veloqInset };
        var refined = window._veloqRefineFit(points, inset, rest, maxZoom);
        map.jumpTo(refined || rest);
      });
    };
    // Fits 'points' (a bounds pair, or the route) to the part of the map 'inset' leaves, at the map's
    // bearing unless one is given and at the map's own pitch.
    window._veloqFitInset = function(points, inset, duration, options) {
      var map = window.map;
      if (!map) return;
      options = options || {};
      inset = window._veloqNormaliseInset(inset);
      var zero = { top: 0, right: 0, bottom: 0, left: 0 };
      var before = {
        center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(),
        pitch: map.getPitch(), padding: window._veloqInset,
      };
      var bearing = options.bearing === undefined ? before.bearing : options.bearing;
      var fitPoints = window._veloqFitPoints(points);
      var bounds = points.length === 2 ? points : window._veloqBoundsOf(points);
      // An explicit undefined maxZoom makes the library's fit NaN, so the key is only set when given.
      var fitOptions = { padding: inset, bearing: bearing };
      if (options.maxZoom !== undefined && options.maxZoom !== null) fitOptions.maxZoom = options.maxZoom;
      var oldFrame = window._veloqFrameCentre(before.padding);
      var newFrame = window._veloqFrameCentre(inset);
      var target = window._veloqFlat(function() {
        map.jumpTo({ padding: zero, center: map.unproject(oldFrame) });
        var fit = map.cameraForBounds(bounds, fitOptions);
        if (!fit) {
          map.jumpTo({ padding: before.padding, center: before.center });
          return null;
        }
        map.jumpTo({ padding: zero, center: fit.center, zoom: fit.zoom, bearing: bearing });
        var framed = { center: map.unproject(newFrame), zoom: fit.zoom, bearing: bearing, padding: inset };
        map.jumpTo(before);
        return framed;
      });
      if (target && before.pitch) {
        var refined = window._veloqRefineFit(fitPoints, inset, target, options.maxZoom);
        map.jumpTo(before);
        if (refined) target = refined;
      }
      if (!target) return;
      window._veloqInset = inset;
      window._veloqMoveTo(target, duration);
      if (before.pitch) window._veloqRefitOnIdle(fitPoints, inset, options.maxZoom);
    };
  `;
}

/** The sheet settled and the inset changed: move a page that is already up to the new frame. */
export type SettleInsetAction =
  { kind: 'refit'; padding: MapPadding } | { kind: 'ease'; padding: MapPadding; from: MapPadding };

export function buildSettleInsetScript(action: SettleInsetAction, durationMs: number): string {
  const padding = jsPadding(action.padding, 0);
  const duration = motionDurationExpression(durationMs);
  if (action.kind === 'ease') {
    return `
    if (window.map && window._veloqKeepVisible) window._veloqKeepVisible(${jsPadding(action.from, 0)}, ${padding}, ${duration});
    true;
  `;
  }
  return `
    if (window.map && window._veloqFitInset && window._routeBounds) {
      window._veloqFitInset(window._routeBounds, ${padding}, ${duration});
    }
    true;
  `;
}
