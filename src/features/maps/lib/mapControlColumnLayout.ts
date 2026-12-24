import { useCallback, useState } from 'react';

import { useHeroHeaderBottom } from '@/shared/ui';
import { layout } from '@/theme';
import { isNorthUpFlat } from './northUpFlat';
import {
  MAP_CONTROL_EDGE,
  MAP_CONTROL_GAP,
  MAP_CONTROL_SIZE,
} from '../components/MapControlButton';

/** A button a map's control column can draw. */
type MapControlName = 'jobs' | 'layers' | 'fullscreen' | 'locate' | 'compass';

/** The kind of map a column sits on. */
type MapControlKind = 'activity' | 'detail' | 'explore';

interface MapControlState {
  /** Camera bearing and pitch in degrees: the compass shows only while the camera is off north-up flat. */
  bearing?: number;
  pitch?: number;
  /** The compass decision already made from the camera, which wins over bearing and pitch. */
  compassShown?: boolean;
  /** Whether the layers button is drawn. Defaults to true: style and 3D are rows of its menu. */
  layers?: boolean;
  /** Whether the full-screen button is drawn. */
  fullscreen?: boolean;
  /** Whether the Map tab draws the jobs mark. Defaults to true: the tab has no title bar to hold it. */
  jobs?: boolean;
}

/**
 * The buttons a map's control column draws, top to bottom. Detail maps (activity, route, section)
 * draw layers and full screen. The Map tab, which has no title bar, draws the jobs mark first, then
 * locate and layers. The compass comes last and only while the camera is rotated or tilted, so its
 * arrival never moves another button.
 */
export function mapControlSet(kind: MapControlKind, state: MapControlState): MapControlName[] {
  const {
    bearing = 0,
    pitch = 0,
    compassShown,
    layers = true,
    fullscreen = false,
    jobs = true,
  } = state;
  const set: MapControlName[] = [];
  if (kind === 'explore' && jobs) set.push('jobs');
  if (kind === 'explore') set.push('locate');
  if (layers) set.push('layers');
  if (kind !== 'explore' && fullscreen) set.push('fullscreen');
  if (compassShown ?? !isNorthUpFlat(bearing, pitch)) set.push('compass');
  return set;
}

/** Whether the compass is drawn, from the camera the map reports. Updates state only when it flips. */
export function useCompassShown(): [boolean, (camera: { bearing: number; pitch: number }) => void] {
  const [shown, setShown] = useState(false);
  const report = useCallback(
    (camera: { bearing: number; pitch: number }) =>
      setShown(!isNorthUpFlat(camera.bearing, camera.pitch)),
    []
  );
  return [shown, report];
}

interface ActivityMapControlFlags {
  /** Whether the column is drawn at all. */
  shown: boolean;
  /** Whether the fullscreen button is drawn. */
  enableFullscreen: boolean;
  /** Whether the camera is off north-up flat, so the compass is drawn. */
  compassShown?: boolean;
}

/**
 * Buttons the activity map's control column draws. The column and the hero text beside it both
 * size from this, so the reserve is never wider than the buttons.
 */
export function activityMapControlCount({
  shown,
  enableFullscreen,
  compassShown = false,
}: ActivityMapControlFlags): number {
  if (!shown) return 0;
  return mapControlSet('activity', { compassShown, fullscreen: enableFullscreen }).length;
}

/**
 * The column an activity map's fit reads: laid out for the compass slot whether or not the compass
 * is drawn. The compass comes and goes with the camera, and a fit that counted it would move with
 * every turn, which a turn with the fingers down takes as a settle. The drawn column still sizes
 * from the buttons shown.
 */
export function activityFitColumn(
  flags: Omit<ActivityMapControlFlags, 'compassShown'>,
  mapHeight: number,
  top: number
): MapControlColumnLayout {
  return mapControlColumnLayout(
    activityMapControlCount({ ...flags, compassShown: true }),
    mapHeight,
    top
  );
}

interface MapControlColumnLayout {
  /** Columns the buttons wrap into. */
  columns: number;
  /** Height the column is bounded by, so no button leaves the map. */
  maxHeight: number;
  /** Width the column is drawn at. Layout sizes a wrapping column to its first column only, so the rest would land off the map. */
  width: number;
  /** Width from the map's right edge that the column occupies; text beside it stays clear of this. */
  footprint: number;
  /** Bottom edge of the lowest button, from the map's top edge; `top` when no button is drawn. */
  bottom: number;
}

/**
 * Lays `count` round map buttons down the right edge of a map `mapHeight` tall, starting `top` below its top edge. When they do
 * not fit one column they wrap into further columns to its left.
 */
export function mapControlColumnLayout(
  count: number,
  mapHeight: number,
  top: number
): MapControlColumnLayout {
  if (count <= 0) return { columns: 0, maxHeight: 0, width: 0, footprint: 0, bottom: top };
  const step = MAP_CONTROL_SIZE + MAP_CONTROL_GAP;
  const maxHeight = Math.max(step, mapHeight - top - layout.cardMargin);
  const perColumn = Math.max(1, Math.floor((maxHeight + MAP_CONTROL_GAP) / step));
  const columns = Math.ceil(count / perColumn);
  const rows = Math.ceil(count / columns);
  return {
    columns,
    maxHeight,
    width: columns * step - MAP_CONTROL_GAP,
    footprint: MAP_CONTROL_EDGE + columns * step,
    bottom: top + rows * step - MAP_CONTROL_GAP,
  };
}

interface MapControlColumn extends MapControlColumnLayout {
  /** Distance from the top of the map to the column. */
  top: number;
}

/**
 * The place of a column of `count` buttons in a hero map `mapHeight` tall. The map runs under the
 * status bar and the transparent header is drawn over it, taking the touches there, so the column
 * starts at the header's measured bottom edge.
 */
export function useMapControlColumn(mapHeight: number, count: number): MapControlColumn {
  const top = useHeroHeaderBottom();
  return { top, ...mapControlColumnLayout(count, mapHeight, top) };
}
