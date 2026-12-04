import { visibleMapInset, type MapEdgeInset } from './activityCamera';
import { paddedFit } from './cameraPadding';
import { boundsOfLngLat, type LngLat, type LngLatBounds } from './coordinates';
import type { MapCameraSpec } from './htmlBuilders/mapSurface';
import { MAP_SHEET_PEEK_STOP, mapSheetCoveredHeight } from '@/shared/app/mapSheetStop';
import type { MapSelection } from '@/shared/app/mapSelection';
import type { SheetWindow } from '@/shared/app/screenHeaders';

/** The most points a focus fit sends the page, so a long subject stays a small script. */
const MAX_FIT_POINTS = 200;

/**
 * The points of the subject a selection names. A range picks the points from `start` to `end`,
 * ends included, clamped to the points there are and taken in order when it is given backwards.
 * With no range it is every point.
 */
function selectedPoints(selection: MapSelection, points: readonly LngLat[]): readonly LngLat[] {
  const { range } = selection;
  if (!range) return points;
  const first = Math.max(0, Math.min(range.start, range.end));
  const last = Math.min(points.length - 1, Math.max(range.start, range.end));
  return first > last ? [] : points.slice(first, last + 1);
}

/** The finite ones of `picked`, at most `MAX_FIT_POINTS` of them, evenly spaced, ends kept. */
function sampleFitPoints(picked: readonly LngLat[]): LngLat[] {
  const points = picked.filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));
  if (points.length <= MAX_FIT_POINTS) return [...points];
  return Array.from({ length: MAX_FIT_POINTS }, (_, i) =>
    points.at(Math.round((i * (points.length - 1)) / (MAX_FIT_POINTS - 1)))
  ).filter((point): point is LngLat => point !== undefined);
}

/** The bounds a map fits for a selection, from the points it picks. Null when it picks none. */
export function selectionFrame(
  selection: MapSelection,
  points: readonly LngLat[]
): LngLatBounds | null {
  return boundsOfLngLat(selectedPoints(selection, points));
}

/** What covers the map's top and sides: the key at the top, the control column and a side panel. */
export interface MapSideCover {
  top: number;
  left: number;
  right: number;
}

/**
 * The inset a focus fit uses: the part of the map nothing covers with the sheet at Peek, which
 * is where `focusOnMap` leaves it, so the fit is right when the sheet settles and the camera need
 * not wait to read where it stopped. `cover` is what the map draws over its own top and sides.
 */
export function focusFitInset(
  os: string,
  osVersion: string | number,
  window: SheetWindow,
  cover: MapSideCover
): MapEdgeInset {
  return visibleMapInset({
    width: window.width,
    height: window.height,
    coveredTop: cover.top,
    coveredBottom: mapSheetCoveredHeight(os, osVersion, window, MAP_SHEET_PEEK_STOP),
    coveredLeft: cover.left,
    coveredRight: cover.right,
  });
}

/**
 * The camera that fits a selection to `inset`, or null when there is nothing to frame. It carries
 * the picked points, so a tilted map frames the line itself and not its bounds corners.
 */
export function selectionCameraSpec(
  selection: MapSelection,
  points: readonly LngLat[],
  inset: MapEdgeInset
): MapCameraSpec | null {
  const picked = selectedPoints(selection, points);
  const bounds = boundsOfLngLat(picked);
  if (!bounds) return null;
  const camera = paddedFit(bounds, inset);
  const fitPoints = sampleFitPoints(picked);
  return fitPoints.length > 2 ? { ...camera, fitPoints } : camera;
}
