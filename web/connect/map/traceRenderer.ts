// The small traces the page draws outside its full maps: an activity's preview and the rows of
// the routes and sections lists. Each is drawn once, on the base the page's maps use, by one map
// kept off screen for the life of the page, and kept as an image. A list of fifty rows asks
// fifty times and opens one map, as the phone's feed draws its cards through one snapshot view.

import { useEffect, useSyncExternalStore } from 'react';

import { pointsOf } from '../preview';
import type { PageBase } from './base';
import { MAX_FRAME_ZOOM } from './framing';
import { createMap } from './createMap';
import { loadRenderer } from './renderer';
import type { TraceSize } from './traceStyle';

export type { TraceSize } from './traceStyle';

/** The side of each size's square in CSS pixels, the size the stylesheet shows it at. */
export const TRACE_SIDE: Readonly<Record<TraceSize, number>> = { row: 24, pane: 192 };

/**
 * How long a draw waits for its tiles before the image is taken as it stands. A tile that never
 * comes leaves the base's ground under the line, as the full maps show offline.
 */
const TRACE_SETTLE_MS = 8_000;

/** The images kept. Past it the oldest that nothing on the page shows are dropped. */
const TRACE_KEEP = 400;

export interface TraceAsk {
  /** The engine's encoded line, as the previews and list rows carry it. */
  track: string;
  base: PageBase;
  size: TraceSize;
}

const keyOf = ({ track, base, size }: TraceAsk) => `${base}|${size}|${track}`;

/** Drawn images by ask; an ask that cannot be drawn holds null. */
const drawn = new Map<string, string | null>();
/** The asks a mounted trace holds, with how many hold each, in the order they were made. */
const wanted = new Map<string, { ask: TraceAsk; holders: number }>();
const listeners = new Set<() => void>();

/**
 * What a draw is given to the map: the basemap styles and the line and marks over them. It is
 * loaded with the first draw, so a page that shows no trace never loads the basemap styles.
 */
type Styles = typeof import('./traceStyle');

/**
 * Where the draw-time module comes from: the page's own chunk, fetched with the first draw. A test
 * runner that cannot load a chunk hands its own loader in here.
 */
export const traceDeferred: { styles: () => Promise<Styles> } = {
  styles: () => import('./traceStyle'),
};

type Surface = {
  styles: Styles;
  map: maplibregl.Map;
  element: HTMLElement;
  icons: Map<string, { picture: HTMLImageElement; sdf: boolean }>;
};

let surface: Promise<Surface> | null = null;
let unavailable = false;
let drawing = false;
let opened = 0;

/** How many maps the traces have opened on this page: one at most, however many traces it shows. */
export function traceMapsOpened(): number {
  return opened;
}

function notify() {
  listeners.forEach((listener) => listener());
}

function keep(key: string, image: string | null) {
  drawn.set(key, image);
  if (drawn.size <= TRACE_KEEP) return;
  for (const old of drawn.keys()) {
    if (drawn.size <= TRACE_KEEP) break;
    if (!wanted.has(old)) drawn.delete(old);
  }
}

/**
 * A mark's glyph, decoded by an image element: its data address is one the page's policy lets an
 * image load and does not let a fetch reach.
 */
function pictureOf(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const picture = new Image();
    picture.onload = () => resolve(picture);
    picture.onerror = () => reject(new Error('a mark glyph did not decode'));
    picture.src = uri;
  });
}

async function openSurface(): Promise<Surface> {
  const [styles] = await Promise.all([traceDeferred.styles(), loadRenderer()]);
  const element = document.createElement('div');
  element.className = 'trace-renderer';
  element.setAttribute('aria-hidden', 'true');
  element.style.position = 'fixed';
  element.style.left = '-10000px';
  element.style.top = '0';
  element.style.pointerEvents = 'none';
  element.style.width = `${TRACE_SIDE.pane}px`;
  element.style.height = `${TRACE_SIDE.pane}px`;
  document.body.appendChild(element);
  const map = createMap({
    container: element,
    style: styles.pageStyle('light'),
    attributionControl: false,
    fadeDuration: 0,
    interactive: false,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  if (!map) {
    element.remove();
    throw new Error('this browser cannot draw maps');
  }
  opened += 1;
  // The first trace's style replaces this one by difference, which needs it loaded.
  const loaded = settled(map, 'load');
  // A tile that fails leaves the ground under the line, which is what the image then shows.
  map.on('error', () => undefined);
  const icons: Surface['icons'] = new Map();
  map.on('styleimagemissing', ({ id }) => {
    const icon = icons.get(id);
    if (icon && !map.hasImage(id)) map.addImage(id, icon.picture, { sdf: icon.sdf });
  });
  await Promise.all(
    styles.TRACE_GLYPHS.map(async (image) => {
      try {
        icons.set(image.id, { picture: await pictureOf(image.uri), sdf: !!image.sdf });
      } catch {
        // The marks keep their discs without the glyph.
      }
    })
  );
  await loaded;
  return { styles, map, element, icons };
}

/** Resolves on the map's next `event`, or once the wait is over. */
function settled(map: maplibregl.Map, event: 'load' | 'idle'): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, TRACE_SETTLE_MS);
    map.once(event, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function draw(ask: TraceAsk): Promise<string | null> {
  const points = pointsOf(ask.track);
  if (points.length < 2) return null;
  surface ??= openSurface();
  const { styles, map, element } = await surface;
  const side = TRACE_SIDE[ask.size];
  element.style.width = `${side}px`;
  element.style.height = `${side}px`;
  map.resize();
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lat, lng] of points) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const done = settled(map, 'idle');
  map.setStyle(styles.traceStyle(ask.base, ask.size, points));
  map.fitBounds(
    [
      [west, south],
      [east, north],
    ],
    { padding: styles.traceInset(ask.size), duration: 0, maxZoom: MAX_FRAME_ZOOM }
  );
  await done;
  return map.getCanvas().toDataURL('image/png');
}

/** Draws the asks still wanted, one at a time on the one map, oldest first. */
async function pump() {
  if (drawing) return;
  drawing = true;
  try {
    for (;;) {
      const next = [...wanted.entries()].find(([key]) => !drawn.has(key));
      if (!next) return;
      const [key, { ask }] = next;
      let image: string | null = null;
      if (!unavailable) {
        try {
          image = await draw(ask);
        } catch {
          // No renderer, or no WebGL: every trace keeps its line on the bare ground.
          unavailable = true;
        }
      }
      keep(key, image);
      notify();
    }
  } finally {
    drawing = false;
  }
}

function hold(ask: TraceAsk): () => void {
  const key = keyOf(ask);
  const held = wanted.get(key);
  if (held) held.holders += 1;
  else wanted.set(key, { ask, holders: 1 });
  if (!drawn.has(key)) void pump();
  return () => {
    const entry = wanted.get(key);
    if (!entry) return;
    entry.holders -= 1;
    if (entry.holders <= 0) wanted.delete(key);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The image of a trace on its base, once the shared map has drawn it; null while it waits, and
 * for good when the page has no renderer, so the caller draws the bare line in its place.
 */
export function useTraceImage(ask: TraceAsk | null): string | null {
  const key = ask ? keyOf(ask) : null;
  const image = useSyncExternalStore(
    subscribe,
    () => (key === null ? null : (drawn.get(key) ?? null)),
    () => null
  );
  const track = ask?.track;
  const base = ask?.base;
  const size = ask?.size;
  useEffect(() => {
    if (track === undefined || base === undefined || size === undefined) return undefined;
    return hold({ track, base, size });
  }, [track, base, size]);
  return image;
}
