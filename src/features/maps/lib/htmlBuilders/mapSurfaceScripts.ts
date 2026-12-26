import { GROWING_LINE_REDRAW_MS } from '@/features/maps/lib/mapBudgets';
import { SURFACE_HIT_TEST_RADIUS_PX } from '@/features/maps/lib/surfaceHitRadius';
import { cameraMove } from '@/theme';

import type { MapSurfaceHtmlConfig } from './mapSurface';
import { motionDurationExpression } from './shared';

export { SURFACE_HIT_TEST_RADIUS_PX };

/**
 * The reconciler, camera helpers and bridge plumbing. Shared verbatim between
 * the initial page and the scripts injected afterwards, because a style change
 * has to be able to rebuild everything from the cached spec.
 */
export function surfaceRuntimeScript(config: MapSurfaceHtmlConfig): string {
  return `
    window._veloq = window._veloq || {
      sources: {},
      sourceDefs: {},
      layers: [],
      layerSpecs: {},
      images: [],
      interactiveLayers: [],
      redraws: {},
      terrain: null,
      ready: false,
    };

    function _post(payload) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }
    window._veloq.post = _post;

    function _sourceDefinition(spec) {
      if (spec.kind === 'raster') {
        var raster = { type: 'raster', tiles: spec.tiles, tileSize: spec.tileSize };
        if (spec.minzoom !== undefined) raster.minzoom = spec.minzoom;
        if (spec.maxzoom !== undefined) raster.maxzoom = spec.maxzoom;
        return raster;
      }
      var geo = { type: 'geojson', data: spec.data };
      if (spec.cluster) {
        geo.cluster = true;
        if (spec.clusterRadius !== undefined) geo.clusterRadius = spec.clusterRadius;
        if (spec.clusterMaxZoom !== undefined) geo.clusterMaxZoom = spec.clusterMaxZoom;
        if (spec.clusterProperties) geo.clusterProperties = spec.clusterProperties;
      }
      if (spec.lineMetrics) geo.lineMetrics = true;
      if (spec.tolerance !== undefined) geo.tolerance = spec.tolerance;
      return geo;
    }

    // Cluster and lineMetrics options are baked in at addSource time, so a
    // change to any of them means tearing the source down and rebuilding it.
    // The raster tile list is not baked in: it is set on the live source, so a
    // new tile URL does not tear down the layers that draw it.
    function _sourceSignature(spec) {
      if (spec.kind === 'raster') {
        return 'raster:' + spec.tileSize;
      }
      return 'geojson:' + (spec.cluster ? '1' : '0') + ':' + (spec.clusterRadius || 0) +
        ':' + (spec.clusterMaxZoom || 0) + ':' + (spec.lineMetrics ? '1' : '0') +
        ':' + (spec.tolerance === undefined ? 'd' : spec.tolerance);
    }

    function _applySources(sources) {
      var map = window.map;
      var rebuilt = [];
      Object.keys(sources).forEach(function(id) {
        var spec = sources[id];
        _cancelRedraw(id);
        try {
          if (spec === null) {
            window._veloq.layers.forEach(function(layerId) {
              var layerSpec = window._veloq.layerSpecs[layerId];
              if (layerSpec && layerSpec.source === id && map.getLayer(layerId)) {
                map.removeLayer(layerId);
              }
            });
            if (map.getSource(id)) map.removeSource(id);
            delete window._veloq.sources[id];
            delete window._veloq.sourceDefs[id];
            return;
          }
          var previous = window._veloq.sources[id];
          window._veloq.sources[id] = spec;
          var signature = _sourceSignature(spec);
          var existing = map.getSource(id);
          if (existing && window._veloq.sourceDefs[id] !== signature) {
            window._veloq.layers.forEach(function(layerId) {
              var layerSpec = window._veloq.layerSpecs[layerId];
              if (layerSpec && layerSpec.source === id && map.getLayer(layerId)) {
                map.removeLayer(layerId);
              }
            });
            map.removeSource(id);
            existing = null;
            rebuilt.push(id);
          }
          if (!existing) {
            map.addSource(id, _sourceDefinition(spec));
            window._veloq.sourceDefs[id] = signature;
          } else if (spec.kind !== 'raster') {
            existing.setData(spec.data);
          } else if (previous.tiles.join(',') !== spec.tiles.join(',')) {
            existing.setTiles(spec.tiles);
          }
        } catch (e) {
          window._rn_log('source ' + id + ': ' + e.message);
        }
      });
      rebuilt.forEach(_restoreLayers);
    }

    // The layers a rebuilt source took down go back on, from their cached specs,
    // in the order the page holds them. Any other layer is left as it is.
    function _restoreLayers(sourceId) {
      var cached = window._veloq.layers.map(function(id) {
        return window._veloq.layerSpecs[id];
      }).filter(Boolean);
      for (var i = cached.length - 1; i >= 0; i--) {
        var spec = cached[i];
        if (spec.source !== sourceId || window.map.getLayer(spec.id)) continue;
        try {
          _addLayer(spec, _layerBefore(cached, i));
        } catch (e) {
          window._rn_log('layer ' + spec.id + ': ' + e.message);
        }
      }
    }

    // A line sent whole, or removed, makes any redraw still pending moot.
    function _cancelRedraw(id) {
      var redraws = window._veloq.redraws || {};
      var state = redraws[id];
      if (state && state.timer) clearTimeout(state.timer);
      delete redraws[id];
    }

    function _redrawLine(id) {
      var spec = window._veloq.sources[id];
      var source = window.map.getSource(id);
      if (!spec || !source) return;
      try {
        source.setData(spec.data);
      } catch (e) {
        window._rn_log('redraw ' + id + ': ' + e.message);
      }
    }

    // setData copies the whole line to MapLibre's worker, so a growing line
    // is redrawn at most once a window: at once after a quiet window, else
    // once at its end with everything that arrived meanwhile.
    function _scheduleRedraw(id) {
      window._veloq.redraws = window._veloq.redraws || {};
      var redraws = window._veloq.redraws;
      var state = redraws[id] || (redraws[id] = { last: -Infinity, timer: null });
      if (state.timer) return;
      var wait = state.last + ${GROWING_LINE_REDRAW_MS} - Date.now();
      if (wait <= 0) {
        state.last = Date.now();
        _redrawLine(id);
        return;
      }
      state.timer = setTimeout(function() {
        state.timer = null;
        state.last = Date.now();
        _redrawLine(id);
      }, wait);
    }

    // Points added to the end of a line the page already holds. The cached
    // spec is grown at once, so a style swap rehydrates the whole line and not
    // just the drawn part.
    function _applyAppends(appends) {
      var map = window.map;
      Object.keys(appends).forEach(function(id) {
        try {
          var spec = window._veloq.sources[id];
          var data = spec && spec.data;
          var feature = data && (data.type === 'FeatureCollection' ? data.features[0] : data);
          var line = feature && feature.geometry;
          if (!line || line.type !== 'LineString') {
            window._rn_log('append ' + id + ': no line to grow');
            return;
          }
          appends[id].forEach(function(point) { line.coordinates.push(point); });
          // A style swap removes the source until the rehydrate replays the
          // cached spec, which now carries these points; there is nothing to
          // redraw until then.
          if (map.getSource(id)) _scheduleRedraw(id);
        } catch (e) {
          window._rn_log('append ' + id + ': ' + e.message);
        }
      });
    }

    function _sameValue(a, b) {
      if (a === b) return true;
      return JSON.stringify(a) === JSON.stringify(b);
    }

    // Keys of either object, so a key the next spec drops is visited too.
    function _unionKeys(a, b) {
      var seen = {};
      Object.keys(a).concat(Object.keys(b)).forEach(function(key) { seen[key] = true; });
      return Object.keys(seen);
    }

    // A key the spec no longer carries reads as undefined, and is cleared:
    // paint with null, layout with undefined, which is how MapLibre resets each
    // to its default.
    function _updateLayer(spec) {
      var map = window.map;
      var previous = window._veloq.layerSpecs[spec.id] || {};
      var paint = spec.paint || {};
      var previousPaint = previous.paint || {};
      _unionKeys(paint, previousPaint).forEach(function(key) {
        if (!_sameValue(paint[key], previousPaint[key])) {
          map.setPaintProperty(spec.id, key, paint[key] === undefined ? null : paint[key]);
        }
      });
      var layout = spec.layout || {};
      var previousLayout = previous.layout || {};
      _unionKeys(layout, previousLayout).forEach(function(key) {
        if (!_sameValue(layout[key], previousLayout[key])) {
          map.setLayoutProperty(spec.id, key, layout[key]);
        }
      });
      var visibility = spec.visible === false ? 'none' : 'visible';
      if (previous.visible !== spec.visible) {
        map.setLayoutProperty(spec.id, 'visibility', visibility);
      }
      if (!_sameValue(spec.filter, previous.filter)) {
        map.setFilter(spec.id, spec.filter || null);
      }
      if (!_sameValue(spec.minzoom, previous.minzoom)) {
        map.setLayerZoomRange(spec.id, spec.minzoom === undefined ? 0 : spec.minzoom, 24);
      }
    }

    function _applyLayers(desired) {
      var map = window.map;
      var wanted = {};
      desired.forEach(function(spec) { wanted[spec.id] = true; });

      window._veloq.layers.forEach(function(id) {
        if (!wanted[id] && map.getLayer(id)) {
          try { map.removeLayer(id); } catch (e) { /* already gone with its style */ }
          delete window._veloq.layerSpecs[id];
        }
      });

      // Walk backwards so the layer we insert before already exists.
      for (var i = desired.length - 1; i >= 0; i--) {
        var spec = desired[i];
        try {
          if (map.getLayer(spec.id)) {
            _updateLayer(spec);
          } else {
            _addLayer(spec, _layerBefore(desired, i));
          }
          window._veloq.layerSpecs[spec.id] = spec;
        } catch (e) {
          window._rn_log('layer ' + spec.id + ': ' + e.message);
        }
      }
      window._veloq.layers = desired.map(function(spec) { return spec.id; });
    }

    function _addLayer(spec, before) {
      var definition = {
        id: spec.id,
        type: spec.type,
        source: spec.source,
        paint: spec.paint || {},
        layout: Object.assign(
          { visibility: spec.visible === false ? 'none' : 'visible' },
          spec.layout || {}
        ),
      };
      if (spec.filter) definition.filter = spec.filter;
      if (spec.minzoom !== undefined) definition.minzoom = spec.minzoom;
      window.map.addLayer(definition, before);
    }

    // The layer a new one at list[i] goes under: its own beforeId when that is
    // on the map, else the first later layer in the list that is.
    function _layerBefore(list, i) {
      var map = window.map;
      if (list[i].beforeId && map.getLayer(list[i].beforeId)) return list[i].beforeId;
      for (var j = i + 1; j < list.length; j++) {
        if (map.getLayer(list[j].id)) return list[j].id;
      }
      return undefined;
    }

    function _applyImages(images, done) {
      var pending = (images || []).filter(function(spec) {
        return !window.map.hasImage(spec.id);
      });
      if (pending.length === 0) { done(); return; }
      var remaining = pending.length;
      function settle() {
        remaining--;
        if (remaining === 0) done();
      }
      pending.forEach(function(spec) {
        if (spec.drawn) {
          try {
            var d = spec.drawn;
            var canvas = document.createElement('canvas');
            canvas.width = d.size;
            canvas.height = d.size;
            var ctx = canvas.getContext('2d');
            var scale = d.size / d.box;
            ctx.scale(scale, scale);
            var shape = new Path2D(d.path);
            // The metal, and with a progress the light crossing it: the band over the metal only,
            // then the stars at the rim.
            function paint(progress) {
              ctx.clearRect(0, 0, d.box, d.box);
              var gradient = ctx.createLinearGradient(0, d.box, 0, 0);
              gradient.addColorStop(0, d.bottom);
              gradient.addColorStop(1, d.top);
              ctx.fillStyle = gradient;
              ctx.fill(shape, 'evenodd');
              var s = d.shine;
              if (!s || progress === null) return;
              var travel = d.box + s.bandWidth;
              var band = ctx.createLinearGradient(
                -s.bandWidth + progress * travel, 0, progress * travel, s.bandDrop);
              band.addColorStop(0, s.glintClear);
              band.addColorStop(0.5, s.glint);
              band.addColorStop(1, s.glintClear);
              ctx.save();
              ctx.globalAlpha = s.bandOpacity;
              ctx.fillStyle = band;
              ctx.fill(shape, 'evenodd');
              ctx.restore();
              var sparkle = new Path2D(s.sparklePath);
              s.sparkles.forEach(function(star) {
                var local = Math.min(1, Math.max(0, (progress - star.start) / s.sparkleSpan));
                var level = Math.sin(Math.PI * local);
                if (level <= 0.001) return;
                ctx.save();
                ctx.translate(star.x, star.y);
                ctx.scale(level * star.radius, level * star.radius);
                ctx.globalAlpha = level;
                ctx.fillStyle = s.glint;
                ctx.fill(sparkle);
                ctx.restore();
              });
            }
            paint(null);
            if (!window.map.hasImage(spec.id)) {
              if (d.shine && !window._veloqReduceMotion) {
                // MapLibre calls render before each frame a drawn feature uses the image. It
                // counts from its first call, so the light plays once per page.
                var pixels = new Uint8Array(ctx.getImageData(0, 0, d.size, d.size).data);
                var startedAt = null;
                var finished = false;
                var shining = {
                  width: d.size,
                  height: d.size,
                  data: pixels,
                  render: function() {
                    if (finished) return false;
                    var now = performance.now();
                    if (startedAt === null) startedAt = now;
                    var elapsed = now - startedAt;
                    var over = elapsed >= d.shine.loopMs * d.shine.passes;
                    paint(over ? null : (elapsed % d.shine.loopMs) / d.shine.loopMs);
                    pixels.set(ctx.getImageData(0, 0, d.size, d.size).data);
                    if (over) finished = true; else window.map.triggerRepaint();
                    return true;
                  },
                };
                (window._veloqShining = window._veloqShining || {})[spec.id] = shining;
                window.map.addImage(spec.id, shining, { pixelRatio: d.pixelRatio, sdf: false });
              } else {
                window.map.addImage(spec.id, ctx.getImageData(0, 0, d.size, d.size), {
                  pixelRatio: d.pixelRatio,
                  sdf: false,
                });
              }
            }
          } catch (e) {
            window._rn_log('image ' + spec.id + ': ' + e.message);
          }
          settle();
          return;
        }
        var image = new Image();
        image.onload = function() {
          try {
            if (!window.map.hasImage(spec.id)) {
              window.map.addImage(spec.id, image, { sdf: !!spec.sdf });
            }
          } catch (e) {
            window._rn_log('image ' + spec.id + ': ' + e.message);
          }
          settle();
        };
        image.onerror = function() {
          window._rn_log('image ' + spec.id + ' failed to load');
          settle();
        };
        image.src = spec.uri;
      });
    }

    // The relief goes under the base's roads and buildings. A base with none
    // of them still keeps it under the caller's own layers.
    function _hillshadeBefore(map) {
      var styleLayers = map.getStyle().layers;
      var index = hillshadeInsertIndex(styleLayers, window._veloqHillshadeCandidates);
      if (index < styleLayers.length) return styleLayers[index].id;
      var own = window._veloq.layers.filter(function(id) { return !!map.getLayer(id); });
      return own.length > 0 ? own[0] : undefined;
    }

    // Adds the DEM, the terrain, the sky and the relief for the base on show,
    // each only if missing, so a replay after a swap and a new exaggeration
    // take the same path.
    function _addTerrain(spec) {
      var map = window.map;
      var look = window._veloqTerrainLook;
      if (!map.getSource('terrain')) map.addSource('terrain', window._veloqTerrainSource);
      map.setTerrain({ source: 'terrain', exaggeration: spec.exaggeration });
      try {
        map.setSky(look.sky);
      } catch (e) {
        window._rn_log('setSky unavailable: ' + e.message);
      }
      // Satellite imagery carries its own relief, so it has no paint.
      if (look.hillshade && !map.getLayer('hillshading')) {
        map.addLayer({
          id: 'hillshading',
          type: 'hillshade',
          source: 'terrain',
          layout: { visibility: 'visible' },
          paint: look.hillshade,
        }, _hillshadeBefore(map));
      }
    }

    function _removeTerrain() {
      var map = window.map;
      if (map.getTerrain()) map.setTerrain(null);
      try {
        map.setSky(undefined);
      } catch (e) {
        window._rn_log('setSky unavailable: ' + e.message);
      }
      if (map.getLayer('hillshading')) map.removeLayer('hillshading');
      if (map.getSource('terrain')) map.removeSource('terrain');
    }

    // Terrain takes tilt and turn, whatever the page opened with; flat, the
    // page goes back to the gestures it was built with.
    function _setTerrainGestures(on) {
      var map = window.map;
      if (on || ${config.interaction.pitch}) map.touchPitch.enable();
      else map.touchPitch.disable();
      if (on || ${config.interaction.rotate}) {
        map.dragRotate.enable();
        map.touchZoomRotate.enableRotation();
      } else {
        map.dragRotate.disable();
        map.touchZoomRotate.disableRotation();
      }
    }

    // The athlete's own gesture, as opposed to a camera move the page made.
    var _athleteMoved = window._veloqPinnedCamera === true;

    // Every vertex of the subject line: the points the spec carries, else the lines in its
    // geojson source's data, or null when the data is a URL the page has not read.
    function _subjectCoordinates(spec) {
      if (spec.subjectPoints && spec.subjectPoints.length > 1) return spec.subjectPoints;
      var source = window._veloq.sources[spec.subjectSource];
      var data = source && source.data;
      if (!data || typeof data === 'string') return null;
      var out = [];
      (function collect(node) {
        if (!node) return;
        if (node.type === 'FeatureCollection') node.features.forEach(collect);
        else if (node.type === 'Feature') collect(node.geometry);
        else if (node.type === 'LineString') out.push.apply(out, node.coordinates);
        else if (node.type === 'MultiLineString') node.coordinates.forEach(function(line) { out.push.apply(out, line); });
      })(data);
      return out;
    }

    // Fits the subject bounds again once the terrain has drawn and tilted the camera: the fit made
    // when the page opened was flat and ran before any terrain existed. A gesture, or a camera
    // the athlete restored, is left where it is.
    function _refitSubject(spec) {
      if (window._veloq.terrain !== spec) return;
      if (spec.cameraPinned || _athleteMoved || !window._routeBounds || !window._veloqFitInset) return;
      try {
        window._veloqFitInset(window._routeBounds, window._veloqInset, 0);
      } catch (e) {
        window._rn_log('subject refit failed: ' + e.message);
      }
    }

    // Once the terrain has drawn, turns the camera off a ridge that hides the
    // subject line, as the 3D page does for its route. Answers whether it turned.
    function _turnSubjectCamera(spec) {
      var map = window.map;
      if (!window._veloq.terrain || window._veloq.terrain !== spec) return false;
      if (spec.cameraPinned || spec.holdAngle || _athleteMoved || !window._pickUnhiddenCamera) return false;
      try {
        var coordinates = _subjectCoordinates(spec);
        if (!coordinates || coordinates.length < 2) return false;
        var west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
        coordinates.forEach(function(c) {
          west = Math.min(west, c[0]); east = Math.max(east, c[0]);
          south = Math.min(south, c[1]); north = Math.max(north, c[1]);
        });
        var c0 = map.getCenter();
        var opening = { center: [c0.lng, c0.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
        // A turn of 90 or 270 degrees swaps the frame's axes, so each candidate is fitted to the
        // inset frame before it is scored and the turned view is fitted again once it has landed.
        var inset = window._veloqInset;
        function fitCandidate(candidate) {
          var keep = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
          map.jumpTo({ center: candidate.center, zoom: candidate.zoom, bearing: candidate.bearing, pitch: candidate.pitch });
          window._veloqFitInset(coordinates, inset, 0);
          var fitted = { center: [map.getCenter().lng, map.getCenter().lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
          map.jumpTo(keep);
          return fitted;
        }
        var picked = window._pickUnhiddenCamera(
          map, opening, coordinates, [east - west, north - south],
          window._veloqFitInset ? fitCandidate : undefined
        );
        if (picked === opening) return false;
        window._rn_log('Terrain hides the subject, turning to bearing ' + picked.bearing + ' pitch ' + picked.pitch);
        var refit = function() {
          if (window._veloq.terrain === spec && window._veloqFitInset) window._veloqFitInset(coordinates, inset, 0);
        };
        if (window._veloqReduceMotion) { map.jumpTo(picked); refit(); }
        else {
          map.once('moveend', refit);
          map.easeTo({ center: picked.center, zoom: picked.zoom, bearing: picked.bearing, pitch: picked.pitch, freezeElevation: true, duration: ${motionDurationExpression(cameraMove.move)} });
        }
        return true;
      } catch (e) {
        window._rn_log('subject camera check failed: ' + e.message);
        return false;
      }
    }

    // What names a subject line, so a page handed another one checks it again.
    function _subjectKey(spec) {
      if (!spec || !spec.subjectSource) return '';
      var points = _subjectCoordinates(spec) || [];
      var last = points.length ? points[points.length - 1] : [];
      return [spec.subjectSource, points.length, points.length ? points[0].join() : '', last.join()].join('|');
    }

    function _applyTerrain(spec) {
      var map = window.map;
      var previous = window._veloq.terrain;
      window._veloq.terrain = spec;
      try {
        if (spec) {
          if (!previous) window._veloqTerrainReport.reset();
          _addTerrain(spec);
          window._veloqTerrainReport.reportOnceSettled(map);
        } else {
          window._veloqTerrainReport.cancel();
          _removeTerrain();
        }
        _setTerrainGestures(!!spec);
      } catch (e) {
        window._rn_log('terrain: ' + e.message);
      }
      // Only a change of tilt moves the camera, so a new exaggeration leaves
      // the pitch the athlete set alone.
      var pitch = spec ? spec.pitch : 0;
      // A camera already easing, or a pitch already there, owns the pitch: a second ease would
      // interrupt the first and drop its bearing.
      var pitchSettled = !map.isMoving() && Math.abs(map.getPitch() - pitch) > 0.5;
      if (pitchSettled && (!previous !== !spec || (spec && previous.pitch !== spec.pitch))) {
        map.easeTo({ pitch: pitch, freezeElevation: true, duration: ${motionDurationExpression(cameraMove.move)} });
      }
      var newSubject = !previous || (spec && spec.subjectSource && _subjectKey(previous) !== _subjectKey(spec));
      if (spec && newSubject) {
        // Another subject is another view: a gesture on the last one says nothing about it.
        if (previous) _athleteMoved = window._veloqPinnedCamera === true;
        map.once('idle', function() {
          if (spec.subjectSource && _turnSubjectCamera(spec)) return;
          _refitSubject(spec);
        });
      }
    }

    // Entry point React Native injects against. patch.sources carries only the
    // sources whose data changed. patch.layers is always the full list because
    // layer specs are small and their ordering has to be authoritative.
    window._veloq.apply = function(patch) {
      if (!window.map || !window._veloq.ready) {
        window._veloq.queued = window._veloq.queued || [];
        window._veloq.queued.push(patch);
        return;
      }
      if (patch.images) { window._veloq.images = patch.images; }
      _applyImages(patch.images || window._veloq.images, function() {
        if (patch.sources) _applySources(patch.sources);
        // After the sources, so a line sent whole this patch is not appended
        // to twice, and before the layers, which may filter on its length.
        if (patch.appends) _applyAppends(patch.appends);
        if (patch.layers) _applyLayers(patch.layers);
        if (patch.interactiveLayers) {
          window._veloq.interactiveLayers = patch.interactiveLayers;
        }
        // After the layers, so the relief can go under the caller's own.
        if (patch.terrain !== undefined) _applyTerrain(patch.terrain);
      });
    };

    function _drainQueue() {
      var queued = window._veloq.queued || [];
      window._veloq.queued = [];
      queued.forEach(function(patch) { window._veloq.apply(patch); });
    }
    window._veloq.drain = _drainQueue;

    // Replay the whole cached spec. Used after setStyle wipes the style, which
    // takes the terrain, its sky and its relief with it.
    window._veloq.rehydrate = function() {
      var sources = window._veloq.sources;
      var layers = window._veloq.layers.map(function(id) {
        return window._veloq.layerSpecs[id];
      }).filter(Boolean);
      window._veloq.sourceDefs = {};
      window._veloq.layerSpecs = {};
      var previousLayers = window._veloq.layers;
      window._veloq.layers = [];
      _applyImages(window._veloq.images, function() {
        _applySources(sources);
        _applyLayers(layers);
        window._veloq.layers = previousLayers;
        if (window._veloq.terrain) {
          try {
            _addTerrain(window._veloq.terrain);
            window._veloqTerrainReport.reportOnceSettled(window.map);
          } catch (e) {
            window._rn_log('terrain: ' + e.message);
          }
        }
      });
    };

    function _cameraState() {
      var map = window.map;
      var center = map.getCenter();
      var bounds = map.getBounds();
      return {
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        bounds: {
          sw: [bounds.getWest(), bounds.getSouth()],
          ne: [bounds.getEast(), bounds.getNorth()],
        },
      };
    }
    window._veloq.cameraState = _cameraState;

    window._veloq.attachEvents = function() {
      var map = window.map;
      var lastRegionPost = 0;
      var pendingRegion = null;

      function postRegionIsChanging(event) {
        var now = Date.now();
        if (now - lastRegionPost < ${config.regionChangeThrottleMs}) {
          if (pendingRegion === null) {
            pendingRegion = setTimeout(function() {
              pendingRegion = null;
              postRegionIsChanging(event);
            }, ${config.regionChangeThrottleMs});
          }
          return;
        }
        lastRegionPost = now;
        var state = _cameraState();
        state.type = 'regionIsChanging';
        state.isUserInteraction = !!(event && event.originalEvent);
        _post(state);
      }

      function postRegionDidChange(event) {
        var state = _cameraState();
        state.type = 'regionDidChange';
        state.isUserInteraction = !!(event && event.originalEvent);
        _post(state);
      }

      ['movestart', 'zoomstart', 'rotatestart', 'pitchstart'].forEach(function(name) {
        map.on(name, function(e) {
          if (!e || !e.originalEvent) return;
          _athleteMoved = true;
          if (window._veloqCancelRefit) window._veloqCancelRefit();
        });
      });
      map.on('move', postRegionIsChanging);
      map.on('rotate', function() {
        _post({ type: 'bearingChange', bearing: map.getBearing() });
      });
      map.on('moveend', postRegionDidChange);
      map.on('zoomend', postRegionDidChange);
      map.on('rotateend', postRegionDidChange);
      map.on('pitchend', postRegionDidChange);

      function hitTest(point) {
        var layers = (window._veloq.interactiveLayers || []).filter(function(id) {
          return !!map.getLayer(id);
        });
        if (layers.length === 0) return [];
        // A finger covers about 30 px and a section line is 4 px of dash at
        // its widest, a third of it gap, so a point query missed most taps and
        // ran the empty-space branch. Lines sit last in the precedence
        // below, so widening the query cannot take a tap off a marker.
        var x = point.x === undefined ? point[0] : point.x;
        var y = point.y === undefined ? point[1] : point.y;
        var r = ${SURFACE_HIT_TEST_RADIUS_PX};
        var box = [[x - r, y - r], [x + r, y + r]];
        var features;
        try {
          features = map.queryRenderedFeatures(box, { layers: layers });
        } catch (e) {
          return [];
        }
        if (!features || features.length === 0) return [];
        // Preserve the caller's precedence rather than paint order. Every hit
        // in the winning layer comes back, the winner first, so points stacked
        // under one finger can be told apart by the caller.
        for (var i = 0; i < layers.length; i++) {
          var won = features.filter(function(f) {
            return f.layer && f.layer.id === layers[i];
          });
          if (won.length > 0) return won;
        }
        return [features[0]];
      }

      function describe(feature) {
        if (!feature) return null;
        return {
          layerId: feature.layer ? feature.layer.id : null,
          id: feature.id !== undefined ? feature.id : null,
          properties: feature.properties || {},
          geometry: feature.geometry && feature.geometry.type === 'Point'
            ? feature.geometry
            : null,
        };
      }

      map.on('click', function(e) {
        var hits = hitTest(e.point);
        _post({
          type: 'mapClick',
          coordinate: [e.lngLat.lng, e.lngLat.lat],
          point: [e.point.x, e.point.y],
          feature: describe(hits[0]),
          features: hits.map(describe),
        });
      });
    };

    // Request/response helpers. React Native holds the promise and matches on
    // requestId, the same shape the heatmap tile protocol already uses.
    window._veloq.queryFeatures = function(requestId, point, layers, radius) {
      var map = window.map;
      var available = (layers || []).filter(function(id) { return !!map.getLayer(id); });
      var geometry = radius
        ? [[point[0] - radius, point[1] - radius], [point[0] + radius, point[1] + radius]]
        : point;
      var features = [];
      try {
        if (available.length > 0) {
          features = map.queryRenderedFeatures(geometry, { layers: available }) || [];
        }
      } catch (e) {
        features = [];
      }
      _post({
        type: 'queryResult',
        requestId: requestId,
        features: features.map(function(feature) {
          return {
            layerId: feature.layer ? feature.layer.id : null,
            id: feature.id !== undefined ? feature.id : null,
            properties: feature.properties || {},
            geometry: feature.geometry || null,
          };
        }),
      });
    };

    // Everything currently drawn in the named layers, with each point feature's
    // screen position, so a React overlay can sit exactly on top of it.
    window._veloq.queryViewportFeatures = function(requestId, layers) {
      var map = window.map;
      var available = (layers || []).filter(function(id) { return !!map.getLayer(id); });
      var features = [];
      try {
        if (available.length > 0) {
          features = map.queryRenderedFeatures({ layers: available }) || [];
        }
      } catch (e) {
        features = [];
      }
      _post({
        type: 'queryResult',
        requestId: requestId,
        features: features.map(function(feature) {
          var screen = null;
          if (feature.geometry && feature.geometry.type === 'Point') {
            var projected = map.project(feature.geometry.coordinates);
            screen = { x: projected.x, y: projected.y };
          }
          return {
            layerId: feature.layer ? feature.layer.id : null,
            id: feature.id !== undefined ? feature.id : null,
            properties: feature.properties || {},
            geometry: feature.geometry || null,
            screen: screen,
          };
        }),
      });
    };

    window._veloq.clusterLeaves = function(requestId, sourceId, clusterId, limit, offset) {
      var source = window.map.getSource(sourceId);
      if (!source || !source.getClusterLeaves) {
        _post({ type: 'clusterLeaves', requestId: requestId, features: [] });
        return;
      }
      // MapLibre 5 answers with a Promise and ignores a callback argument, and
      // a request with no post leaves its caller waiting.
      Promise.resolve()
        .then(function() { return source.getClusterLeaves(clusterId, limit, offset); })
        .then(function(features) {
          return (features || []).map(function(feature) {
            return { properties: feature.properties || {}, geometry: feature.geometry || null };
          });
        }, function() { return []; })
        .then(function(features) {
          _post({ type: 'clusterLeaves', requestId: requestId, features: features });
        });
    };

    window._veloq.clusterExpansionZoom = function(requestId, sourceId, clusterId) {
      var source = window.map.getSource(sourceId);
      if (!source || !source.getClusterExpansionZoom) {
        _post({ type: 'clusterExpansionZoom', requestId: requestId, zoom: null });
        return;
      }
      Promise.resolve()
        .then(function() { return source.getClusterExpansionZoom(clusterId); })
        .then(function(zoom) {
          return typeof zoom === 'number' ? zoom : null;
        }, function() { return null; })
        .then(function(zoom) {
          _post({ type: 'clusterExpansionZoom', requestId: requestId, zoom: zoom });
        });
    };

    // Screen positions for the React Native overlays that sit above the map.
    window._veloq.projectPoints = function(requestId, points) {
      var projected = (points || []).map(function(entry) {
        var screen = window.map.project(entry.coordinate);
        return { id: entry.id, x: screen.x, y: screen.y };
      });
      _post({ type: 'projected', requestId: requestId, points: projected });
    };
  `;
}
