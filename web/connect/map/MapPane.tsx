// One MapLibre map for the lifetime of the component. It is created once and
// never again on a prop change: a spec change is applied as the difference from
// the last one, a base change swaps the style and puts the spec back, and a
// camera change moves the camera.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type {
  MapDrawnImageSpec,
  MapLayerSpec,
  MapSourceSpec,
  MapSurfaceSpec,
} from '@/features/maps/lib/htmlBuilders/mapSurface';

import { NOT_CONNECTED } from '../connection';
import { hitBox, pickFeature, type PickedFeature } from './hit';
import {
  FIT_PADDING_PX,
  MAX_FRAME_ZOOM,
  RESIZE_SETTLE_MS,
  frameDuration,
  framePadding,
  frameToken,
  shouldFrame,
  shouldRefit,
  type Rect,
  type Size,
} from './framing';
import { Button, Icon } from '../ui';
import { boxFromCorners, isMetricSetting, type Box, type Viewport } from './view';
import type { QueryClient } from '../query';
import { installProtocol } from './protocol';
import { loadRenderer } from './renderer';
import { canDrawMaps, createMap } from './createMap';
import { highlightChange, reconcile } from './reconcile';
import { TERRAIN_PITCH, pageAttribution, pageStyle, type PageBase } from './style';

export interface MapCamera {
  center?: maplibregl.LngLat;
  zoom?: number;
  /** Fit these bounds instead of centring. */
  bounds?: maplibregl.Bounds;
  /** Changes for every request to frame: the same bounds again frames again, a refresh does not. */
  seq?: number;
  /** Uniform padding in pixels, in place of the padding computed from the overlays. */
  padding?: number;
}

/** A grip on the map that the pointer drags and the arrow keys step. */
export interface MapHandle {
  id: string;
  at: maplibregl.LngLat;
  /** What a screen reader and the tooltip call the grip. */
  label: string;
}

export interface MapPaneProps {
  /** The map's accessible name, translated. The pane is the only region the map draws. */
  label: string;
  base: PageBase;
  /** Drape the map over the elevation model and tilt it; flat when absent. */
  terrain?: boolean;
  spec: MapSurfaceSpec;
  /** Controlled: a new camera moves the map, and the map's own movement does not report. */
  camera: MapCamera;
  /** Ids lit through feature state, as `highlighted`. */
  highlightedIds?: readonly string[];
  minZoom?: number;
  /** Controls drawn over the map, inside its pane, so they share its corners with the credit. */
  children?: ReactNode;
  /** The layer the `veloq` sources reach the phone through. */
  queries: QueryClient;
  onHover?: (id: string | null) => void;
  /** Every pointer move over the map: what is under it and where, as `[lng, lat]`. */
  onMove?: (found: PickedFeature | null, at: [number, number]) => void;
  /** A click on a feature; `toggle` is true while ctrl or cmd is held. */
  onClick?: (feature: PickedFeature, toggle: boolean) => void;
  /**
   * A right-click on the map, with the feature under it or null. A feature takes the page's own
   * menu, so the browser's is held back; anywhere else it is left alone.
   */
  onContextMenu?: (feature: PickedFeature | null) => void;
  /** A double click on an interactive feature, which opens its page instead of zooming. */
  onOpen?: (feature: PickedFeature) => void;
  /** Enter pressed while the map has focus. */
  onEnter?: () => void;
  /** A click on the map where no interactive feature lies, as `[lng, lat]`. */
  onPoint?: (at: [number, number]) => void;
  /** A right click on the map: where it fell as `[lng, lat]`, or null when a feature lies there. */
  onAsk?: (at: [number, number] | null) => void;
  /** What the fit control frames, in place of the camera's bounds. */
  onFit?: () => void;
  /** The elements drawn over the map, which a fit keeps clear of. */
  overlays?: () => readonly Element[];
  /** The camera, after every move. */
  onCamera?: (view: Viewport) => void;
  /** The visible area, once the map has loaded and after every move. */
  onView?: (box: Box) => void;
  /** A box dragged with shift held. */
  onBox?: (box: Box) => void;
  /** Escape pressed while the map has focus. */
  onEscape?: () => void;
  /** Grips drawn at positions. The map never moves one itself: it reports where it was dragged. */
  handles?: readonly MapHandle[];
  /** A grip dragged to a position, on every move of the pointer and when it is let go. */
  onHandleMove?: (id: string, at: maplibregl.LngLat) => void;
  /** An arrow key pressed on a grip: -1 for left or down, 1 for right or up. */
  onHandleStep?: (id: string, delta: number) => void;
}

function sourceDefinition(spec: MapSourceSpec): object {
  if (spec.kind === 'raster') {
    const raster: Record<string, unknown> = {
      type: 'raster',
      tiles: spec.tiles,
      tileSize: spec.tileSize,
    };
    if (spec.minzoom !== undefined) raster.minzoom = spec.minzoom;
    if (spec.maxzoom !== undefined) raster.maxzoom = spec.maxzoom;
    return raster;
  }
  const geo: Record<string, unknown> = {
    type: 'geojson',
    data: spec.data,
    promoteId: 'id',
  };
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

function layerDefinition(spec: MapLayerSpec): maplibregl.LayerDefinition {
  const definition: maplibregl.LayerDefinition = {
    id: spec.id,
    type: spec.type,
    source: spec.source,
    paint: spec.paint ?? {},
    layout: {
      visibility: spec.visible === false ? 'none' : 'visible',
      ...spec.layout,
    },
  };
  if (spec.filter) definition.filter = spec.filter;
  if (spec.minzoom !== undefined) definition.minzoom = spec.minzoom;
  return definition;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A key the next spec drops reads as undefined and is cleared: paint with null, layout with undefined. */
function updateLayer(map: maplibregl.Map, spec: MapLayerSpec, previous: MapLayerSpec) {
  const paint = spec.paint ?? {};
  const oldPaint = previous.paint ?? {};
  for (const key of new Set([...Object.keys(paint), ...Object.keys(oldPaint)])) {
    if (!same(paint[key], oldPaint[key])) map.setPaintProperty(spec.id, key, paint[key] ?? null);
  }
  const layout = spec.layout ?? {};
  const oldLayout = previous.layout ?? {};
  for (const key of new Set([...Object.keys(layout), ...Object.keys(oldLayout)])) {
    if (!same(layout[key], oldLayout[key])) map.setLayoutProperty(spec.id, key, layout[key]);
  }
  if (spec.visible !== previous.visible) {
    map.setLayoutProperty(spec.id, 'visibility', spec.visible === false ? 'none' : 'visible');
  }
  if (!same(spec.filter, previous.filter)) map.setFilter(spec.id, spec.filter ?? null);
  if (spec.minzoom !== previous.minzoom) map.setLayerZoomRange(spec.id, spec.minzoom ?? 0, 24);
}

/** Maps taken down: a picture that finishes loading after its map is gone has nothing to join. */
const removedMaps = new WeakSet<maplibregl.Map>();

function apply(map: maplibregl.Map, previous: MapSurfaceSpec | null, next: MapSurfaceSpec) {
  for (const step of reconcile(previous, next)) {
    try {
      switch (step.do) {
        case 'removeLayer':
          if (map.getLayer(step.id)) map.removeLayer(step.id);
          break;
        case 'removeSource':
          if (map.getSource(step.id)) map.removeSource(step.id);
          break;
        case 'addSource':
          map.addSource(step.id, sourceDefinition(step.spec));
          break;
        case 'setData':
          map.getSource(step.id)?.setData(step.data);
          break;
        case 'setTiles':
          map.getSource(step.id)?.setTiles(step.tiles);
          break;
        case 'addLayer':
          map.addLayer(layerDefinition(step.spec), step.before);
          break;
        case 'updateLayer':
          updateLayer(map, step.spec, step.previous);
          break;
      }
    } catch (error) {
      console.warn(`map: ${step.do} ${'id' in step ? step.id : step.spec.id}: ${String(error)}`);
    }
  }
  for (const image of next.images ?? []) {
    if (map.hasImage(image.id)) continue;
    if ('drawn' in image) {
      try {
        map.addImage(image.id, drawnImage(image.drawn), {
          pixelRatio: image.drawn.pixelRatio,
          sdf: false,
        });
      } catch (error) {
        console.warn(`map: image ${image.id}: ${String(error)}`);
      }
      continue;
    }
    const picture = new Image();
    picture.onload = () => {
      if (removedMaps.has(map)) return;
      if (!map.hasImage(image.id)) map.addImage(image.id, picture, { sdf: !!image.sdf });
    };
    picture.src = image.uri;
  }
}

// The outline filled even-odd with a top-to-bottom gradient, the way the phone's map page draws it.
function drawnImage(drawn: MapDrawnImageSpec['drawn']): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = drawn.size;
  canvas.height = drawn.size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('no 2D canvas');
  const scale = drawn.size / drawn.box;
  context.scale(scale, scale);
  const gradient = context.createLinearGradient(0, drawn.box, 0, 0);
  gradient.addColorStop(0, drawn.bottom);
  gradient.addColorStop(1, drawn.top);
  context.fillStyle = gradient;
  context.fill(new Path2D(drawn.path), 'evenodd');
  return context.getImageData(0, 0, drawn.size, drawn.size);
}

const geojsonSources = (spec: MapSurfaceSpec) =>
  Object.entries(spec.sources)
    .filter(([, source]) => source.kind === 'geojson')
    .map(([id]) => id);

const toBounds = ([west, south, east, north]: maplibregl.Bounds): [
  [number, number],
  [number, number],
] => [
  [west, south],
  [east, north],
];

/**
 * Shift-drag on the map draws a rectangle and reports it as a box of degrees
 * when the button comes up. A drag of under a few pixels is a click and
 * reports nothing. Returns the function that removes the listeners.
 */
function trackBox(element: HTMLElement, map: maplibregl.Map, report: (box: Box) => void) {
  const MIN_DRAG_PX = 6;
  let start: { x: number; y: number } | null = null;
  let frame: HTMLDivElement | null = null;
  const local = (event: MouseEvent) => {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const finish = () => {
    frame?.remove();
    frame = null;
    start = null;
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  function move(event: MouseEvent) {
    if (!start || !frame) return;
    const at = local(event);
    frame.style.left = `${Math.min(start.x, at.x)}px`;
    frame.style.top = `${Math.min(start.y, at.y)}px`;
    frame.style.width = `${Math.abs(at.x - start.x)}px`;
    frame.style.height = `${Math.abs(at.y - start.y)}px`;
  }
  function up(event: MouseEvent) {
    const from = start;
    const to = local(event);
    finish();
    if (!from || Math.hypot(to.x - from.x, to.y - from.y) < MIN_DRAG_PX) return;
    const a = map.unproject([from.x, from.y]);
    const b = map.unproject([to.x, to.y]);
    report(boxFromCorners([a.lng, a.lat], [b.lng, b.lat]));
  }
  const down = (event: MouseEvent) => {
    if (!event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    start = local(event);
    frame = document.createElement('div');
    frame.className = 'map-box';
    element.appendChild(frame);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  element.addEventListener('mousedown', down, true);
  return () => {
    element.removeEventListener('mousedown', down, true);
    finish();
  };
}

/** One grip: a focusable element the renderer drags, kept in step with the positions it is given. */
function makeGrip(
  map: maplibregl.Map,
  handle: MapHandle,
  report: {
    move: (id: string, at: maplibregl.LngLat) => void;
    step: (id: string, d: number) => void;
    end: () => void;
  }
) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'map-handle';
  element.dataset.handle = handle.id;
  element.setAttribute('aria-label', handle.label);
  element.title = handle.label;
  element.addEventListener('keydown', (event) => {
    const delta =
      event.key === 'ArrowLeft' || event.key === 'ArrowDown'
        ? -1
        : event.key === 'ArrowRight' || event.key === 'ArrowUp'
          ? 1
          : 0;
    if (delta === 0) return;
    event.preventDefault();
    event.stopPropagation();
    report.step(handle.id, delta);
  });
  const marker = new maplibregl.Marker({ element, draggable: true })
    .setLngLat(handle.at)
    .addTo(map);
  const dragged = () => {
    const at = marker.getLngLat();
    report.move(handle.id, [at.lng, at.lat]);
  };
  marker.on('drag', dragged);
  marker.on('dragend', () => {
    dragged();
    report.end();
  });
  return marker;
}

/**
 * A read the phone does not list. MapLibre carries an error from its worker as a plain Error, so
 * the class is gone and the name and the kind are what is left to read.
 */
function isUnsupportedRead(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'ReadError' &&
    (error as Error & { kind?: unknown }).kind === 'unsupported'
  );
}

const SCALE_WIDTH_PX = 96;

type CornerControl = 'zoom-in' | 'zoom-out' | 'fit' | 'reset-north';

/**
 * The map, once the renderer is loaded. Until then the pane is drawn empty at the size the map
 * will have, since the pane's own style gives it that size.
 */
export function MapPane(props: MapPaneProps) {
  const [loaded, setLoaded] = useState(typeof maplibregl !== 'undefined');
  useEffect(() => {
    if (loaded) return undefined;
    let current = true;
    loadRenderer().then(
      () => current && setLoaded(true),
      () => undefined
    );
    return () => {
      current = false;
    };
  }, [loaded]);
  if (loaded) return <LoadedMapPane {...props} />;
  return (
    <div className="map-pane" role="region" aria-label={props.label} aria-busy="true">
      <div className="map-canvas" />
      {props.children}
    </div>
  );
}

function LoadedMapPane(props: MapPaneProps) {
  const { t } = useTranslation();
  const pane = useRef<HTMLDivElement>(null);
  const scaleHost = useRef<HTMLDivElement>(null);
  const [metric, setMetric] = useState(true);
  const [drawable, setDrawable] = useState(canDrawMaps);
  const container = useRef<HTMLDivElement>(null);
  const live = useRef<{
    map: maplibregl.Map;
    ready: boolean;
    /** The frame request last applied; panning and data refreshes leave it as it was. */
    framed: string | null;
    /** The container's size when that request was applied. */
    framedSize: Size | null;
    applied: MapSurfaceSpec | null;
    lit: ReadonlySet<string>;
    base: PageBase;
    terrain: boolean;
  } | null>(null);
  // What the handlers below read, so the map is made once and they never go stale.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  function fit(ease = true) {
    const { camera } = latest.current;
    const state = live.current;
    if (!state || !camera.bounds) return;
    state.framed = frameToken(camera);
    const element = container.current;
    state.framedSize = element
      ? { width: element.clientWidth, height: element.clientHeight }
      : null;
    const box = (each: Element | DOMRect): Rect => {
      const { left, top, right, bottom } =
        each instanceof Element ? each.getBoundingClientRect() : each;
      return { left, top, right, bottom };
    };
    const padding =
      camera.padding ??
      (element
        ? framePadding(box(element), (latest.current.overlays?.() ?? []).map(box))
        : FIT_PADDING_PX);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    state.map.fitBounds(toBounds(camera.bounds), {
      padding,
      maxZoom: MAX_FRAME_ZOOM,
      duration: ease ? frameDuration(reduced) : 0,
    });
  }

  function press(control: CornerControl) {
    if (control === 'fit') {
      if (latest.current.onFit) latest.current.onFit();
      else fit();
      return;
    }
    const map = live.current?.map;
    if (!map) return;
    if (control === 'zoom-in') map.zoomIn();
    else if (control === 'zoom-out') map.zoomOut();
    else map.resetNorthPitch();
  }

  // The scale is drawn in the unit system the phone resolved, metric when it does not say.
  useEffect(() => {
    let current = true;
    const { queries } = latest.current;
    queries
      .fetch('settings.profile', {})
      .then((answer) => {
        if (current)
          setMetric(isMetricSetting((answer as { unitSystem?: string | null } | null)?.unitSystem));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  function light(spec: MapSurfaceSpec, ids: ReadonlySet<string>) {
    const state = live.current;
    if (!state?.ready) return;
    const { light: on, out } = highlightChange(state.lit, ids);
    for (const source of geojsonSources(spec)) {
      // The whole state of the id is cleared, not its one key: the renderer throws when asked to
      // delete a key from a feature that holds no state, as after its source was replaced.
      for (const id of out) state.map.removeFeatureState({ source, id });
      for (const id of on) state.map.setFeatureState({ source, id }, { highlighted: true });
    }
    state.lit = ids;
  }

  useEffect(() => {
    const element = container.current;
    if (!element) return undefined;
    const { camera, base, minZoom } = latest.current;
    const terrain = latest.current.terrain ?? false;
    const release = installProtocol(maplibregl, (method, params) =>
      latest.current.queries.ask(method, params)
    );
    const options: maplibregl.MapOptions & { container: HTMLElement } = {
      container: element,
      style: pageStyle(base, terrain),
      ...(terrain && { pitch: TERRAIN_PITCH }),
      // A camera that names its box starts on it, so the world is never drawn first.
      ...(camera.bounds
        ? {
            bounds: toBounds(camera.bounds),
            fitBoundsOptions: {
              padding: camera.padding ?? FIT_PADDING_PX,
              maxZoom: MAX_FRAME_ZOOM,
            },
          }
        : { center: camera.center ?? [0, 0], zoom: camera.zoom ?? 1 }),
      attributionControl: false,
      fadeDuration: 0,
    };
    if (minZoom !== undefined) options.minZoom = minZoom;
    const made = createMap(options);
    if (!made) {
      setDrawable(false);
      release();
      return undefined;
    }
    // Typed as a map, which the handlers below keep.
    const map: maplibregl.Map = made;
    // MapLibre gives its canvas the role region and the name Map, a second landmark beside the
    // pane's own. The pane is the landmark, so the canvas is left unnamed.
    const canvas = map.getCanvas();
    canvas.removeAttribute('role');
    canvas.removeAttribute('aria-label');
    // A request in flight when the link drops fails as not connected. The map keeps what it has
    // and asks again once the view moves, so that failure is not logged as an error. A layer the
    // phone does not list is an unsupported read, which is shown as a notice where that read is
    // drawn, so it is not logged here either.
    map.on('error', (event) => {
      if (event.error instanceof Error && event.error.message === NOT_CONNECTED) return;
      if (isUnsupportedRead(event.error)) return;
      console.error(event.error);
    });
    const state = {
      map,
      ready: false,
      framed: null as string | null,
      framedSize: null as Size | null,
      applied: null as MapSurfaceSpec | null,
      lit: new Set<string>() as ReadonlySet<string>,
      base,
      terrain,
    };
    live.current = state;

    function interactive() {
      return latest.current.spec.interactiveLayers ?? [];
    }
    function pick(point: { x: number; y: number }): PickedFeature | null {
      const layers = interactive().filter((id) => map.getLayer(id));
      if (layers.length === 0) return null;
      try {
        return pickFeature(map.queryRenderedFeatures(hitBox(point.x, point.y), { layers }), layers);
      } catch {
        return null;
      }
    }

    // The zoom is published on the pane so a reader outside the canvas can see the map move.
    const reportZoom = () => {
      if (pane.current) pane.current.dataset.zoom = map.getZoom().toFixed(2);
    };
    map.on('zoom', reportZoom);

    function show() {
      reportZoom();
      state.ready = true;
      state.applied = null;
      apply(map, null, latest.current.spec);
      state.applied = latest.current.spec;
      light(latest.current.spec, new Set(latest.current.highlightedIds ?? []));
      // The first paint is placed rather than eased into from the world view.
      if (latest.current.camera.bounds) fit(false);
    }
    // The page's layers and the frame wait for the style, not for every tile: a source or tile
    // that never answers holds back `load`, and the track has already arrived.
    map.once('style.load', show);

    let hovered: string | null = null;
    const move = (event: maplibregl.PointerEvent) => {
      const found = pick(event.point);
      map.getCanvas().style.cursor = found ? 'pointer' : '';
      const id = found?.id ?? null;
      latest.current.onMove?.(found, [event.lngLat.lng, event.lngLat.lat]);
      if (id !== hovered) {
        hovered = id;
        latest.current.onHover?.(id);
      }
    };
    const click = (event: maplibregl.PointerEvent) => {
      const found = pick(event.point);
      if (found) {
        const held = (event as unknown as { originalEvent?: MouseEvent }).originalEvent;
        latest.current.onClick?.(found, Boolean(held?.ctrlKey || held?.metaKey));
      } else latest.current.onPoint?.([event.lngLat.lng, event.lngLat.lat]);
    };
    const ask = (event: maplibregl.PointerEvent) => {
      latest.current.onAsk?.(pick(event.point) ? null : [event.lngLat.lng, event.lngLat.lat]);
    };
    const menu = (event: maplibregl.PointerEvent) => {
      const found = pick(event.point);
      latest.current.onContextMenu?.(found);
    };
    const open = (event: maplibregl.PointerEvent) => {
      const found = pick(event.point);
      if (!found) return;
      event.preventDefault();
      latest.current.onOpen?.(found);
    };
    const leave = () => {
      if (hovered !== null) {
        hovered = null;
        latest.current.onHover?.(null);
      }
    };
    // Shift-drag draws a box for the page's list, so the renderer's own
    // box zoom, which takes the same gesture, is off.
    map.boxZoom.disable();
    const reportView = () => {
      const [[west, south], [east, north]] = map.getBounds().toArray();
      latest.current.onView?.([west, south, east, north]);
    };
    const reportCamera = () => {
      const center = map.getCenter();
      latest.current.onCamera?.({
        center: [center.lng, center.lat],
        zoom: map.getZoom(),
      });
    };
    map.on('moveend', reportView);
    map.on('moveend', reportCamera);
    map.once('load', reportView);
    const drag = trackBox(element, map, (box) => latest.current.onBox?.(box));
    map.on('mousemove', move);
    map.on('click', click);
    map.on('contextmenu', ask);
    map.on('dblclick', open);
    map.on('contextmenu', menu);
    map.getCanvas().addEventListener('mouseleave', leave);
    // The renderer follows every size at once. The request in force is framed again for a size
    // once it has held still, or what was fitted to the old size is cut off in the new one.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const resize = new ResizeObserver(() => {
      map.resize();
      clearTimeout(settle);
      settle = setTimeout(() => {
        const now = {
          width: element.clientWidth,
          height: element.clientHeight,
        };
        // A style that never finishes loading never frames, and a map built in a box that had
        // no size yet would sit on the world, so the box is framed here once it has one.
        if (!state.ready) {
          if (latest.current.camera.bounds && shouldRefit(state.framedSize, now)) fit(false);
        } else if (shouldRefit(state.framedSize, now)) fit();
      }, RESIZE_SETTLE_MS);
    });
    resize.observe(element);

    return () => {
      drag();
      clearTimeout(settle);
      resize.disconnect();
      release();
      removedMaps.add(map);
      map.remove();
      live.current = null;
    };
  }, []);

  const { spec, base, camera, highlightedIds } = props;
  const terrain = props.terrain ?? false;

  useEffect(() => {
    const state = live.current;
    if (!state?.ready) return;
    if (state.base !== base || state.terrain !== terrain) {
      const tilt = state.terrain !== terrain;
      state.base = base;
      state.terrain = terrain;
      state.ready = false;
      state.map.once('style.load', () => {
        state.ready = true;
        state.lit = new Set();
        apply(state.map, null, latest.current.spec);
        state.applied = latest.current.spec;
        light(latest.current.spec, new Set(latest.current.highlightedIds ?? []));
        if (tilt) state.map.easeTo({ pitch: terrain ? TERRAIN_PITCH : 0 });
      });
      // A swap to a style with other sources builds a new style that has no projection until it
      // loads, and the renderer would draw the old terrain against it meanwhile.
      if (state.map.getTerrain()) state.map.setTerrain(null);
      state.map.setStyle(pageStyle(base, terrain));
      return;
    }
    apply(state.map, state.applied, spec);
    state.applied = spec;
  }, [spec, base, terrain]);

  useEffect(() => {
    const map = live.current?.map;
    const host = scaleHost.current;
    if (!map || !host) return undefined;
    const control = new maplibregl.ScaleControl({
      maxWidth: SCALE_WIDTH_PX,
      unit: metric ? 'metric' : 'imperial',
    });
    const element = control.onAdd(map);
    element.classList.add('map-scale');
    host.appendChild(element);
    return () => {
      element.remove();
      control.onRemove();
    };
  }, [metric]);

  // The grips follow the positions the page holds: one is made when it first appears, moved when
  // its position changes and removed when it is gone. A grip being dragged is put where the page
  // says once the pointer is up, which snaps it to the vertex the page chose.
  const grips = useRef(new Map<string, maplibregl.Marker>());
  const [letGo, setLetGo] = useState(0);
  useEffect(() => {
    const map = live.current?.map;
    const held = grips.current;
    if (!map) return;
    const wanted = props.handles ?? [];
    for (const [id, marker] of held) {
      if (!wanted.some((h) => h.id === id)) {
        marker.remove();
        held.delete(id);
      }
    }
    for (const handle of wanted) {
      const marker = held.get(handle.id);
      if (marker) marker.setLngLat(handle.at);
      else {
        held.set(
          handle.id,
          makeGrip(map, handle, {
            move: (id, at) => latest.current.onHandleMove?.(id, at),
            step: (id, delta) => latest.current.onHandleStep?.(id, delta),
            end: () => setLetGo((n) => n + 1),
          })
        );
      }
    }
  }, [props.handles, letGo]);
  useEffect(
    () => () => {
      for (const marker of grips.current.values()) marker.remove();
      grips.current.clear();
    },
    []
  );

  const cameraKey = JSON.stringify(camera);
  const firstCamera = useRef(true);
  useEffect(() => {
    if (firstCamera.current) {
      firstCamera.current = false;
      return;
    }
    const state = live.current;
    const map = state?.map;
    if (!state || !map) return;
    const { bounds, center, zoom } = latest.current.camera;
    // A map still loading frames the latest request once it has loaded.
    if (bounds) {
      if (state.ready && shouldFrame(state.framed, frameToken(latest.current.camera))) fit();
    } else
      map.jumpTo({
        ...(center && { center }),
        ...(zoom !== undefined && { zoom }),
      });
  }, [cameraKey]);

  const lit = (highlightedIds ?? []).join('\n');
  useEffect(() => {
    light(latest.current.spec, new Set(latest.current.highlightedIds ?? []));
  }, [lit, spec]);

  return (
    <div
      ref={pane}
      className="map-pane"
      role="region"
      aria-label={props.label}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          if (latest.current.onEscape) {
            event.preventDefault();
            latest.current.onEscape();
          }
          return;
        }
        if (event.key === 'Enter') {
          // Enter on a control inside the pane is that control's own: only the pane, or the
          // canvas it holds, takes the Enter that opens the selection.
          if (event.target === event.currentTarget || event.target === container.current) {
            latest.current.onEnter?.();
          }
          return;
        }
        if (event.key === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          press('fit');
        }
      }}
    >
      <div ref={container} className="map-canvas" />
      {drawable ? null : (
        <p className="map-undrawable" role="status">
          {t('connectPage.map.noWebgl')}
        </p>
      )}
      {props.children}
      {drawable ? (
        <div className="map-corner">
          <div className="map-corner-row">
            <div ref={scaleHost} className="map-scale-host" />
            <div className="map-cluster" role="group" aria-label={t('maps.mapControls')}>
              {(
                [
                  ['zoom-in', 'zoom-in', t('connectPage.chart.zoomIn')],
                  ['zoom-out', 'zoom-out', t('connectPage.chart.zoomOut')],
                  ['fit', 'fit', `${t('maps.fitView')} (F)`],
                  ['reset-north', 'north', t('maps.resetOrientation')],
                ] as const
              ).map(([control, icon, label]) => (
                <Button
                  key={control}
                  size="sm"
                  variant="ghost"
                  aria-label={label}
                  title={label}
                  data-action={control}
                  data-icon={icon}
                  onClick={() => press(control)}
                >
                  <Icon name={icon} />
                </Button>
              ))}
            </div>
          </div>
          <p className="map-attribution">{pageAttribution(base, terrain)}</p>
        </div>
      ) : null}
    </div>
  );
}
