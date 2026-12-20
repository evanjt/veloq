import type { LngLatBounds } from './coordinates';
import type { MapCameraSpec } from './htmlBuilders/mapSurface';
import { visibleMapInset, type MapEdgeInset } from './activityCamera';
import { mapTopControlsBottom, popupBottom } from './filterSheet';

/** MapLibre's tile size, which the world measures in at zoom 0. */
const WORLD_TILE = 512;

interface PaddedCamera {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  padding: MapEdgeInset;
}

type SettleCameraAction =
  | { kind: 'none' }
  | { kind: 'refit'; padding: MapEdgeInset }
  | { kind: 'ease'; padding: MapEdgeInset; from: MapEdgeInset };

/**
 * The opening camera of a map that fits a track to the part of the page nothing covers: the inset
 * is the camera's padding, so its centre, tilt and rotate work around what the athlete sees.
 */
export function paddedFit(
  bounds: LngLatBounds,
  inset: MapEdgeInset,
  maxZoom?: number
): MapCameraSpec {
  return maxZoom === undefined
    ? { bounds, padding: inset, padCamera: true }
    : { bounds, padding: inset, padCamera: true, maxZoom };
}

/** The closest zoom an automatic fit reaches, so a very short activity keeps its streets. */
export const AUTOMATIC_FIT_MAX_ZOOM = 16;

/** What the map tab's fits leave clear: its sheet, the popup it opens and the top controls. */
interface MapTabFitInput {
  /** The map's size, in pixels. */
  width: number;
  height: number;
  /** The sheet's settled height, which covers the foot of the map. */
  sheetHeight: number;
  /** The popup's height, or 0 when no popup is open. */
  popupHeight: number;
  insetTop: number;
  insetBottom: number;
  /** The width the control column covers at the map's right edge, 0 when none is drawn. */
  coveredRight?: number;
}

/**
 * The padding a fit of the map tab takes. The bottom edge clears the popup, which stands on the
 * sheet's floor, and the top clears the map's top controls and the right edge clears their column. A fit that would leave less than a
 * third of the map visible shrinks both sides of the covered axis, as `visibleMapInset` does.
 */
export function mapTabFitInset({
  width,
  height,
  sheetHeight,
  popupHeight,
  insetTop,
  insetBottom,
  coveredRight = 0,
}: MapTabFitInput): MapEdgeInset {
  return visibleMapInset({
    width,
    height,
    coveredTop: mapTopControlsBottom(insetTop),
    coveredBottom: popupBottom(sheetHeight, insetBottom) + popupHeight,
    coveredRight,
  });
}

function sameInset(a: MapEdgeInset, b: MapEdgeInset): boolean {
  return a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
}

function mercator(lng: number, lat: number): [number, number] {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
}

/**
 * The most zoomed-in camera that still holds `bounds` inside the part of a `width` by `height` map
 * that `padding` leaves, at `bearing`. The bounds are turned with the map, so a turned camera needs
 * the room its rotated box takes.
 */
export function fitZoom(
  bounds: LngLatBounds,
  size: { width: number; height: number },
  padding: MapEdgeInset,
  bearing = 0
): number {
  const corners = [
    mercator(bounds.sw[0], bounds.sw[1]),
    mercator(bounds.ne[0], bounds.sw[1]),
    mercator(bounds.ne[0], bounds.ne[1]),
    mercator(bounds.sw[0], bounds.ne[1]),
  ];
  const angle = (bearing * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const xs = corners.map(([x, y]) => x * cos + y * sin);
  const ys = corners.map(([x, y]) => -x * sin + y * cos);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const room = {
    width: Math.max(1, size.width - padding.left - padding.right),
    height: Math.max(1, size.height - padding.top - padding.bottom),
  };
  const zoomX = spanX > 0 ? Math.log2(room.width / (spanX * WORLD_TILE)) : Infinity;
  const zoomY = spanY > 0 ? Math.log2(room.height / (spanY * WORLD_TILE)) : Infinity;
  return Math.min(zoomX, zoomY);
}

/**
 * The camera a map opens with. It keeps its bearing and pitch and carries the padding, so its centre
 * is the middle of what the athlete sees. `refit` is set when its zoom no longer holds the track in
 * that smaller frame, and the page then fits the track to the frame at that bearing.
 */
export function openingCamera(
  camera: Omit<PaddedCamera, 'padding'>,
  padding: MapEdgeInset,
  track: { bounds: LngLatBounds | null | undefined; width: number; height: number }
): { camera: PaddedCamera; refit: boolean } {
  const refit =
    !!track.bounds && camera.zoom > fitZoom(track.bounds, track, padding, camera.bearing) + 1e-6;
  return { camera: { ...camera, padding }, refit };
}

/**
 * The camera a surface opens with in 3D. A computed camera (the terrain heuristic's) always opens as
 * a fit of the track to the visible frame at its bearing and pitch, since its seed zoom ignores the
 * window, the inset and the pitch. A pinned camera is the athlete's: it keeps its centre and zoom
 * and carries the track as its subject, and is fitted instead only when its zoom no longer holds
 * the track in the visible frame.
 */
export function terrainOpeningCamera(
  saved: Omit<PaddedCamera, 'padding'>,
  padding: MapEdgeInset,
  track: { bounds: LngLatBounds; width: number; height: number },
  pinned: boolean
): MapCameraSpec {
  const fitted: MapCameraSpec = {
    bounds: track.bounds,
    bearing: saved.bearing,
    pitch: saved.pitch,
    padding,
    padCamera: true,
  };
  if (!pinned) return fitted;
  const { camera, refit } = openingCamera(saved, padding, track);
  if (refit) return fitted;
  return { ...camera, padCamera: true, subjectBounds: track.bounds };
}

/**
 * What a map does when the sheet settles and the inset changes. An unmoved map refits the track to
 * the new visible area. A map the athlete moved keeps the ground the old visible area showed: the
 * action names that old inset, and the page fits what it framed into the new one, zooming out when
 * the area shrinks and in when it grows, at the same bearing and pitch. An unchanged inset does nothing,
 * and that is every settle above Half, where the covered height stops growing.
 */
export function settleCameraAction(input: {
  previous: MapEdgeInset;
  next: MapEdgeInset;
  athleteMoved: boolean;
}): SettleCameraAction {
  if (sameInset(input.previous, input.next)) return { kind: 'none' };
  return input.athleteMoved
    ? { kind: 'ease', padding: input.next, from: input.previous }
    : { kind: 'refit', padding: input.next };
}

/**
 * The clear rectangle that draws `bounds` larger, the first of `options` on a tie. It depends only
 * on the bounds, the map and the rectangles, so a sheet stop always returns to the same camera.
 */
export function chooseFitInset(
  options: readonly [MapEdgeInset, ...MapEdgeInset[]],
  bounds: LngLatBounds,
  size: { width: number; height: number },
  bearing = 0
): MapEdgeInset {
  let best = options[0];
  let bestZoom = fitZoom(bounds, size, best, bearing);
  for (const option of options.slice(1)) {
    const zoom = fitZoom(bounds, size, option, bearing);
    if (zoom > bestZoom + 1e-9) {
      best = option;
      bestZoom = zoom;
    }
  }
  return best;
}
