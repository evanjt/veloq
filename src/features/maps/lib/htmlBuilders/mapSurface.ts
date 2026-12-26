/**
 * HTML and injected scripts for `MapSurface`, the MapLibre GL JS page every
 * 2D map renders into.
 *
 * The page owns a small reconciler. React Native posts a declarative patch of
 * sources and layers, and the page adds, updates or removes to match.
 * Keeping the reconciler in the page means a style change only has to replay a
 * cached spec instead of round-tripping every polyline back over the bridge.
 *
 * Hit testing also lives in the page. `queryRenderedFeatures` runs against the
 * layers the caller declared interactive and only the resolved feature comes
 * out, so there is no platform-specific tap path on the React Native side.
 *
 * Terrain is part of the spec too, so a 3D view is this page tilted over the
 * DEM rather than a second page drawing its own copy of every layer.
 */
import {
  consoleBridgeScript,
  mapLibreHead,
  motionDurationExpression,
  newPageNonce,
  setReduceMotionStatement,
  setStyleStatement,
  terrainReportScript,
  terrainVisibilityScript,
  tileHostWarmScript,
  tileProtocolsScript,
  visibleInsetScript,
  MAX_MAP_PITCH,
} from './shared';
import { surfaceRuntimeScript } from './mapSurfaceScripts';
import { resolveStyleExpression } from './styleResolution';
import {
  HILLSHADE_INSERT_INDEX_SCRIPT,
  TERRAIN_3D_CONFIG,
  terrain3DSource,
  type MapStyleType,
} from '@/features/maps/components/mapStyles';
import { terrainHillshadePaint, terrainSky } from '@/features/maps/lib/terrain3DPaint';
import type { LngLat, LngLatBounds } from '@/features/maps/lib/coordinates';
import { MAP_SURFACE_READY_TIMEOUT_MS } from '@/features/maps/lib/mapBudgets';
import { jsNumber, jsPadding } from '@/features/maps/lib/webViewLiterals';
import { cameraMove, mapPalette } from '@/theme';

export { SURFACE_HIT_TEST_RADIUS_PX } from './mapSurfaceScripts';

/** Padding for `fitBounds`, in pixels. A number applies to all four edges. */
export type MapPadding = number | { top: number; right: number; bottom: number; left: number };

export interface MapCameraSpec {
  center?: LngLat | undefined;
  zoom?: number | undefined;
  bearing?: number | undefined;
  pitch?: number | undefined;
  /** Fit these bounds instead of using `center`/`zoom`. */
  bounds?: LngLatBounds | undefined;
  padding?: MapPadding | undefined;
  /**
   * `padding` is the part of the map nothing covers: the camera's centre is its middle, and a fit,
   * a pivot and a reported centre all work around it. Without it `padding` only margins a fit.
   */
  padCamera?: boolean | undefined;
  /** Clamp, so fitting a tiny bounding box cannot zoom past useful detail. */
  maxZoom?: number | undefined;
  /**
   * The subject's own points, within `bounds`. A padded fit on a tilted map refines against them,
   * since the bounds corners and the drawn line project to different places once the camera tilts.
   * More than two, so the page never reads them as a bounds pair.
   */
  fitPoints?: readonly LngLat[] | undefined;
  /**
   * The subject a sheet settle refits, held apart from the camera so a camera at a centre and zoom
   * still has it. Without it the page refits `bounds`.
   */
  subjectBounds?: LngLatBounds | undefined;
  /** The athlete's own camera: the page treats it as moved, so no relief turn takes it. */
  pinned?: boolean | undefined;
}

/**
 * What a GeoJSON source draws: the data itself, or a URL the page fetches it
 * from, such as `nativeGeoUrl`'s answer for a stored track. A URL keeps a large
 * line off the bridge, and moving it is what makes the page fetch again.
 */
export type MapGeoJSONData = GeoJSON.FeatureCollection | GeoJSON.Feature | string;

/** A GeoJSON source, optionally clustered. */
export interface MapGeoJSONSourceSpec {
  kind: 'geojson';
  data: MapGeoJSONData;
  cluster?: boolean;
  clusterRadius?: number;
  clusterMaxZoom?: number;
  clusterProperties?: Record<string, unknown>;
  /** Needed by gradient lines, which address the line by `line-progress`. */
  lineMetrics?: boolean;
  tolerance?: number;
  /**
   * A single LineString that normally grows at its end, such as a recording
   * in progress. The surface then ships the new points alone instead of the
   * whole line. A line that changes any other way is still sent whole, and a
   * URL is never treated as growing.
   */
  growing?: boolean;
}

/** A raster tile source, used by the heatmap overlay. */
export interface MapRasterSourceSpec {
  kind: 'raster';
  tiles: string[];
  tileSize: number;
  minzoom?: number;
  maxzoom?: number;
}

export type MapSourceSpec = MapGeoJSONSourceSpec | MapRasterSourceSpec;

export interface MapLayerSpec {
  id: string;
  type: 'line' | 'circle' | 'symbol' | 'fill' | 'raster' | 'heatmap';
  source: string;
  paint?: Record<string, unknown> | undefined;
  layout?: Record<string, unknown> | undefined;
  filter?: unknown[] | undefined;
  /**
   * Lowest zoom the layer draws at. A layer whose features are only legible
   * when the view is tight says so here rather than painting a smear and
   * relying on opacity to hide it.
   */
  minzoom?: number | undefined;
  /** Insert below this layer when it exists in the base style. */
  beforeId?: string | undefined;
  /** Hidden layers stay mounted so a toggle is a visibility flip, not a churn. */
  visible?: boolean | undefined;
}

/** Images the page must register before symbol layers can reference them. */
export type MapImageSpec = MapUriImageSpec | MapDrawnImageSpec;

/** An image the page decodes from a `data:` URI. */
export interface MapUriImageSpec {
  id: string;
  /** `data:` URI. */
  uri: string;
  /** Register as an SDF so `icon-color` can tint it. */
  sdf?: boolean;
}

/** How a drawn image shines, in the image's `box` units. */
export interface MapShineSpec {
  /** The colour of the band and the stars, and the same colour fully clear. */
  glint: string;
  glintClear: string;
  /** The band's peak opacity, 0 to 1. */
  bandOpacity: number;
  bandWidth: number;
  bandDrop: number;
  sparkles: { x: number; y: number; radius: number; start: number }[];
  /** An SVG path of radius 1 about the origin. */
  sparklePath: string;
  /** How much of a pass one star takes, 0 to 1. */
  sparkleSpan: number;
  loopMs: number;
  passes: number;
}

/**
 * An image the page draws itself on a 2D canvas: one outline filled even-odd with a top-to-bottom
 * gradient. A signed-distance image carries one colour and a `data:` URI is fixed at the id, so a
 * metal that follows the theme is drawn here, under an id that names the theme.
 */
export interface MapDrawnImageSpec {
  id: string;
  drawn: {
    /** An SVG path in a `box` unit square. */
    path: string;
    box: number;
    /** The gradient's colour at the top and at the bottom of the box. */
    top: string;
    bottom: string;
    /** The canvas side in device pixels. */
    size: number;
    /** Device pixels per CSS pixel the image is drawn at, so `icon-size` 1 is `size / pixelRatio`. */
    pixelRatio: number;
    /**
     * Present: the image is rendered, not fixed. Each frame in which a drawn feature uses it the
     * page redraws the metal with a light band and stars at that frame's progress, for `passes`
     * passes of `loopMs`, then draws the still metal once and asks for no more frames. Never
     * plays under reduce motion.
     */
    shine?: MapShineSpec;
  };
}

/**
 * The map draped over the elevation model. On, the page adds the DEM, the
 * base's sky and relief shading, takes pitch and rotate gestures and eases to
 * `pitch`; off, it takes each away and eases back to flat.
 *
 * With `subjectSource`, the id of a geojson source whose line the camera must
 * keep in view, the page checks once per terrain-on whether relief hides that
 * line and turns the camera to a clearer one. `cameraPinned` skips the check
 * for a camera the athlete chose or one already shown, and so does a gesture
 * since the page opened. `holdAngle` skips the turn and keeps the refit, for a
 * map that opens on an angle chosen before it.
 */
export interface MapTerrainSpec {
  exaggeration: number;
  pitch: number;
  subjectSource?: string | undefined;
  /**
   * The subject line's vertices as `[lng, lat]`, for a source whose data is a URL
   * the page has not read. Without them such a subject is never checked.
   */
  subjectPoints?: [number, number][] | undefined;
  cameraPinned?: boolean | undefined;
  /** The bearing and pitch were chosen before the page opened, so it never turns them. */
  holdAngle?: boolean | undefined;
}

export interface MapSurfaceSpec {
  sources: Record<string, MapSourceSpec>;
  layers: MapLayerSpec[];
  images?: MapImageSpec[];
  /** Layers hit-tested on tap, most specific first. */
  interactiveLayers?: string[];
  /** Absent or null, the map is flat. */
  terrain?: MapTerrainSpec | null;
}

export interface MapSurfaceHtmlConfig {
  style: MapStyleType;
  camera: MapCameraSpec;
  /** Gestures the user may perform. A preview map turns them all off. */
  interaction: {
    scroll: boolean;
    zoom: boolean;
    rotate: boolean;
    pitch: boolean;
  };
  devicePixelRatio: number;
  /** Milliseconds between `regionIsChanging` posts while a gesture runs. */
  regionChangeThrottleMs: number;
  /** The system reduce-motion setting when the page is built. */
  reduceMotion: boolean;
}

/**
 * The sky and relief shading terrain is drawn with on a base, as a page
 * statement. The page reads it whenever it adds terrain, so a swap sets it
 * before the new base loads.
 */
function setTerrainLookStatement(style: MapStyleType): string {
  const palette = mapPalette(style);
  const look = { sky: terrainSky(palette), hillshade: terrainHillshadePaint(palette) };
  return `window._veloqTerrainLook = ${JSON.stringify(look)};`;
}

/** Build the page. Only style, camera and gesture settings force a rebuild. */
export function buildMapSurfaceHtml(config: MapSurfaceHtmlConfig): string {
  const styleJSON = resolveStyleExpression(config.style);
  const { camera, interaction } = config;

  const boundsJSON = camera.bounds ? JSON.stringify(camera.bounds) : 'null';
  const centerJSON = camera.center ? JSON.stringify(camera.center) : 'null';

  const nonce = newPageNonce();
  return `${mapLibreHead({ title: 'Map', nonce })}
<body>
  <div id="map"></div>
  <script nonce="${nonce}">
${consoleBridgeScript()}

    // Nothing below runs without the renderer, so the watchdog is armed
    // before the first line that touches maplibregl.
    var _mapReadySent = false;
    var _mapFailedSent = false;

    function _postToHost(message) {
      if (window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify(message));
      }
    }

    function _sendMapFailed(reason) {
      if (_mapReadySent || _mapFailedSent) return;
      _mapFailedSent = true;
      window._rn_log('sending mapFailed - ' + reason);
      _postToHost({ type: 'mapFailed', reason: String(reason) });
    }

    // A load that lands after the watchdog fired still counts, so a slow page
    // clears the unavailable state rather than staying stuck on it.
    function _sendMapReady() {
      if (_mapReadySent) return;
      _mapReadySent = true;
      _postToHost({ type: 'mapReady' });
    }

    if (window.addEventListener) {
      window.addEventListener('error', function(e) {
        _sendMapFailed('page error: ' + ((e && e.message) || 'unknown'));
      });
    }

    setTimeout(function() { _sendMapFailed('ready timeout'); }, ${MAP_SURFACE_READY_TIMEOUT_MS});

${tileProtocolsScript()}

${terrainReportScript()}
${terrainVisibilityScript()}
${tileHostWarmScript()}

    ${HILLSHADE_INSERT_INDEX_SCRIPT}
    window._veloqTerrainSource = ${JSON.stringify(terrain3DSource())};
    window._veloqHillshadeCandidates = ${JSON.stringify(TERRAIN_3D_CONFIG.hillshadeInsertBeforeCandidates)};
    ${setTerrainLookStatement(config.style)}

    var _bounds = ${boundsJSON};
    var _center = ${centerJSON};
    var _fitPadding = ${jsPadding(camera.padding, 40)};
    var _maxZoom = ${jsNumber(camera.maxZoom, null)};
    window._veloqMaxZoom = _maxZoom;
    window._veloqFitPadding = _fitPadding;
    ${visibleInsetScript()}
    window._veloqPadCamera = ${camera.padCamera === true};
    var _subject = ${JSON.stringify(camera.subjectBounds ?? null)} || _bounds;
    window._routeBounds = _subject ? [_subject.sw, _subject.ne] : null;
    window._veloqPinnedCamera = ${camera.pinned === true};
    ${setReduceMotionStatement(config.reduceMotion)}

    function _mapOptions(style) {
      var options = {
        container: 'map',
        style: style,
        attributionControl: false,
        antialias: true,
        pixelRatio: ${config.devicePixelRatio},
        bearing: ${jsNumber(camera.bearing, 0)},
        pitch: ${jsNumber(camera.pitch, 0)},
        maxPitch: ${MAX_MAP_PITCH},
        dragPan: ${interaction.scroll},
        scrollZoom: ${interaction.zoom},
        boxZoom: false,
        doubleClickZoom: ${interaction.zoom},
        touchZoomRotate: ${interaction.zoom},
        dragRotate: ${interaction.rotate},
        touchPitch: ${interaction.pitch},
        keyboard: false,
        reduceMotion: window._veloqReduceMotion,
      };
      if (_maxZoom !== null) options.maxZoom = _maxZoom;
      if (_bounds) {
        options.bounds = [_bounds.sw, _bounds.ne];
        options.fitBoundsOptions = { padding: _fitPadding, bearing: ${jsNumber(camera.bearing, 0)}, pitch: ${jsNumber(camera.pitch, 0)} };
      } else if (_center) {
        options.center = _center;
        options.zoom = ${jsNumber(camera.zoom, 12)};
      } else {
        options.center = [0, 0];
        options.zoom = 2;
      }
      return options;
    }

${surfaceRuntimeScript(config)}

    window._veloqReleasableMap = true;
    try {
      window.map = new maplibregl.Map(_mapOptions(${styleJSON}));

      if (${!interaction.rotate}) {
        window.map.touchZoomRotate.disableRotation();
      }

      if (window._veloqPadCamera) {
        if (_bounds) {
          window._veloqSetInset(_fitPadding, 0, _fitPadding);
        } else if (_center) {
          window._veloqInset = window._veloqNormaliseInset(_fitPadding);
          window.map.jumpTo({ padding: window._veloqInset, center: _center });
        }
      }

      // A page built before its WebView has a size cannot fit bounds into it, so the opening fit
      // waits for the container's first size.
      if (_bounds && !(window.map.getContainer().clientWidth > 0 && window.map.getContainer().clientHeight > 0)) {
        var _openFit = function() {
          var box = window.map.getContainer();
          if (!(box.clientWidth > 0 && box.clientHeight > 0)) return;
          window.map.off('resize', _openFit);
          var _bb = [_bounds.sw, _bounds.ne];
          if (window._veloqPadCamera) {
            window._veloqFitInset(_bb, _fitPadding, 0, _maxZoom === null ? {} : { maxZoom: _maxZoom });
          } else {
            window.map.fitBounds(_bb, { padding: _fitPadding, duration: 0 });
          }
        };
        window.map.on('resize', _openFit);
      }

      window._veloqTerrainReport.watch(window.map);
      window._veloqTileWarm.watch(window.map);

      window.map.on('error', function(e) {
        var message = e.error ? (e.error.message || String(e.error)) : (e.message || '');
        // Regional satellite sources 404 outside their coverage by design.
        if (message.indexOf('HTTP 4') === 0) return;
        window._rn_log('map error: ' + message);
      });

      window.map.on('load', function() {
        window.map.resize();
        window._veloq.ready = true;
        window._veloq.attachEvents();
        window._veloq.drain();
        _sendMapReady();

        // idle fires once every requested tile has drawn, so the transitions
        // are the only thing posted, not each tile.
        var _tilesLoading = false;
        window.map.on('dataloading', function(e) {
          if (_tilesLoading || e.dataType !== 'source' || !e.tile) return;
          _tilesLoading = true;
          window._veloq.post({ type: 'tilesLoading' });
        });
        window.map.on('idle', function() {
          if (!_tilesLoading) return;
          _tilesLoading = false;
          window._veloq.post({ type: 'tilesSettled' });
        });
      });
    } catch (e) {
      window._rn_log('SCRIPT ERROR: ' + e.message + ' at ' + (e.stack || ''));
      _sendMapFailed('script error: ' + e.message);
    }
  </script>
</body>
</html>`;
}

/**
 * Apply a spec patch. Sources omitted from the patch keep their current data.
 *
 * `sourceJson` holds sources already serialised, by id, and is spliced in as
 * it stands, so a track the patcher stringified to diff is not stringified a
 * second time to send. The script is the same either way.
 */
export function buildApplyScript(
  patch: {
    sources?: Record<string, MapSourceSpec | null>;
    /** Points to add to the end of a growing line already on the page. */
    appends?: Record<string, GeoJSON.Position[]>;
    layers?: MapLayerSpec[];
    images?: MapImageSpec[];
    interactiveLayers?: string[];
    /** Null turns terrain off. */
    terrain?: MapTerrainSpec | null;
  },
  sourceJson: Record<string, string> = {}
): string {
  const fields: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key !== 'sources') {
      fields.push(`${JSON.stringify(key)}:${JSON.stringify(value)}`);
      continue;
    }
    const sources = Object.entries(value as Record<string, MapSourceSpec | null>).map(
      ([id, spec]) => `${JSON.stringify(id)}:${sourceJson[id] ?? JSON.stringify(spec)}`
    );
    fields.push(`"sources":{${sources.join(',')}}`);
  }
  return `window._veloq && window._veloq.apply({${fields.join(',')}}); true;`;
}

/**
 * Swap the base style, then replay the cached sources, layers and terrain over
 * it, the terrain in the new base's sky and relief.
 */
export function buildSetStyleScript(style: MapStyleType): string {
  const styleJSON = resolveStyleExpression(style);
  return `
    (function() {
      if (!window.map) return;
      function apply(next) {
        ${setTerrainLookStatement(style)}
        window.map.once('style.load', function() { window._veloq.rehydrate(); });
        ${setStyleStatement('window.map', 'next')}
      }
      apply(${styleJSON});
    })();
    true;
  `;
}

/**
 * Move the camera. `duration` of 0 jumps, and so does any move while the page
 * holds reduce motion on.
 */
export function buildSetCameraScript(camera: MapCameraSpec, duration = 0): string {
  if (camera.bounds) {
    const maxZoom = Number.isFinite(camera.maxZoom)
      ? `maxZoom: ${jsNumber(camera.maxZoom, null)},`
      : '';
    const fitPoints =
      camera.fitPoints && camera.fitPoints.length > 2
        ? camera.fitPoints
        : [camera.bounds.sw, camera.bounds.ne];
    const bearing = camera.bearing !== undefined && Number.isFinite(camera.bearing);
    const pitch = camera.pitch !== undefined && Number.isFinite(camera.pitch);
    const fitExtras = [
      bearing ? `bearing: ${camera.bearing},` : '',
      pitch ? `pitch: ${camera.pitch},` : '',
    ].join(' ');
    const setPitch = pitch ? `window.map.jumpTo({ pitch: ${camera.pitch} });` : '';
    return `
    if (window.map) {
      if (window._veloqCancelRefit) window._veloqCancelRefit();
      window._routeBounds = ${JSON.stringify(fitPoints)};
      if (window._veloqPadCamera) {
        ${setPitch}
        window._veloqFitInset(window._routeBounds, ${jsPadding(camera.padding, 40)}, ${motionDurationExpression(duration)}, { ${maxZoom} ${bearing ? `bearing: ${camera.bearing}` : ''} });
      } else {
        window.map.fitBounds(${JSON.stringify([camera.bounds.sw, camera.bounds.ne])}, {
          padding: ${jsPadding(camera.padding, 40)},
          ${maxZoom}
          ${fitExtras}
          duration: ${motionDurationExpression(duration)},
        });
      }
    }
    true;
  `;
  }
  const options: Record<string, unknown> = {};
  if (camera.center) options.center = camera.center;
  if (camera.zoom !== undefined) options.zoom = camera.zoom;
  if (camera.bearing !== undefined) options.bearing = camera.bearing;
  if (camera.pitch !== undefined) options.pitch = camera.pitch;
  const optionsJSON = JSON.stringify(options);
  const subject = camera.subjectBounds
    ? JSON.stringify([camera.subjectBounds.sw, camera.subjectBounds.ne])
    : 'null';
  if (!(duration > 0)) {
    return `
    if (window.map) {
      if (window._veloqCancelRefit) window._veloqCancelRefit();
      window._routeBounds = ${subject};
      window.map.jumpTo(${optionsJSON});
    }
    true;
  `;
  }
  return `
    (function() {
      if (!window.map) return;
      if (window._veloqCancelRefit) window._veloqCancelRefit();
      window._routeBounds = ${subject};
      var options = ${optionsJSON};
      var duration = ${motionDurationExpression(duration)};
      options.freezeElevation = true;
      if (duration > 0) {
        options.duration = duration;
        window.map.easeTo(options);
      } else {
        window.map.jumpTo(options);
      }
    })();
    true;
  `;
}

export function buildFitBoundsScript(
  bounds: LngLatBounds,
  padding: MapPadding = 40,
  duration = 0
): string {
  return `
    if (window.map) {
      if (window._veloqCancelRefit) window._veloqCancelRefit();
      if (window._veloqPadCamera) {
        window._routeBounds = ${JSON.stringify([bounds.sw, bounds.ne])};
        window._veloqFitInset(${JSON.stringify([bounds.sw, bounds.ne])}, ${jsPadding(padding, 40)}, ${motionDurationExpression(duration)});
      } else {
        window.map.fitBounds(${JSON.stringify([bounds.sw, bounds.ne])}, {
          padding: ${jsPadding(padding, 40)},
          duration: ${motionDurationExpression(duration)},
        });
      }
    }
    true;
  `;
}

export function buildResetOrientationScript(duration: number = cameraMove.move): string {
  return `
    if (window.map) {
      if (window._veloqCancelRefit) window._veloqCancelRefit();
      window.map.easeTo({ bearing: 0, pitch: 0, freezeElevation: true, duration: ${motionDurationExpression(duration)} });
    }
    true;
  `;
}

export function buildQueryFeaturesScript(
  requestId: string,
  point: [number, number],
  layers: string[],
  radius = 0
): string {
  return `
    window._veloq && window._veloq.queryFeatures(${JSON.stringify(requestId)}, ${JSON.stringify(
      point
    )}, ${JSON.stringify(layers)}, ${radius});
    true;
  `;
}

export function buildQueryViewportFeaturesScript(requestId: string, layers: string[]): string {
  return `
    window._veloq && window._veloq.queryViewportFeatures(${JSON.stringify(
      requestId
    )}, ${JSON.stringify(layers)});
    true;
  `;
}

export function buildClusterLeavesScript(
  requestId: string,
  sourceId: string,
  clusterId: number,
  limit: number,
  offset: number
): string {
  return `
    window._veloq && window._veloq.clusterLeaves(${JSON.stringify(requestId)}, ${JSON.stringify(
      sourceId
    )}, ${clusterId}, ${limit}, ${offset});
    true;
  `;
}

export function buildClusterExpansionZoomScript(
  requestId: string,
  sourceId: string,
  clusterId: number
): string {
  return `
    window._veloq && window._veloq.clusterExpansionZoom(${JSON.stringify(
      requestId
    )}, ${JSON.stringify(sourceId)}, ${clusterId});
    true;
  `;
}

export function buildProjectPointsScript(
  requestId: string,
  points: { id: string; coordinate: LngLat }[]
): string {
  return `
    window._veloq && window._veloq.projectPoints(${JSON.stringify(requestId)}, ${JSON.stringify(
      points
    )});
    true;
  `;
}
