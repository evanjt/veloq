import { visibleMapInset, type MapEdgeInset } from './activityCamera';
import { paddedFit } from './cameraPadding';
import { boundsOfLngLat, type LngLat, type LngLatBounds } from './coordinates';
import type { MapCameraSpec } from './htmlBuilders/mapSurface';
import { MAP_SHEET_PEEK_STOP, mapSheetCoveredHeight } from '@/shared/app/mapSheetStop';
import type { MapSelection } from '@/shared/app/mapSelection';
import type { SheetWindow } from '@/shared/app/screenHeaders';

/**
 * The bounds a map fits for a selection, from the points of the subject the selection names. A
 * range picks the points from `start` to `end`, ends included, clamped to the points there are
 * and taken in order when it is given backwards. With no range it is every point. Null when no
 * point is in it.
 */
export function selectionFrame(
  selection: MapSelection,
  points: readonly LngLat[]
): LngLatBounds | null {
  const { range } = selection;
  if (!range) return boundsOfLngLat(points);
  const first = Math.max(0, Math.min(range.start, range.end));
  const last = Math.min(points.length - 1, Math.max(range.start, range.end));
  if (first > last) return null;
  return boundsOfLngLat(points.slice(first, last + 1));
}

/**
 * The inset a focus fit uses: the part of the map nothing covers with the sheet at Peek, which
 * is where `focusOnMap` leaves it, so the fit is right when the sheet settles and the camera need
 * not wait to read where it stopped.
 */
export function focusFitInset(
  os: string,
  osVersion: string | number,
  window: SheetWindow
): MapEdgeInset {
  return visibleMapInset({
    width: window.width,
    height: window.height,
    coveredBottom: mapSheetCoveredHeight(os, osVersion, window, MAP_SHEET_PEEK_STOP),
  });
}

/** The camera that fits a selection to `inset`, or null when there is nothing to frame. */
export function selectionCameraSpec(
  selection: MapSelection,
  points: readonly LngLat[],
  inset: MapEdgeInset
): MapCameraSpec | null {
  const bounds = selectionFrame(selection, points);
  return bounds ? paddedFit(bounds, inset) : null;
}
