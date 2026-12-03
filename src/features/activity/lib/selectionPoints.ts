import type { LatLng } from '@/shared/geo/polyline';
import type { MapSelection } from '@/shared/app/mapSelection';

/** The part of a section the activity crossed, as the map draws it. */
interface SelectedPortion {
  id: string;
  activityPortion?: readonly LatLng[] | undefined;
}

/**
 * The points of the activity's track a selection stands for: a section's crossing, an interval's
 * range of the track clamped to the points there are, or the whole track for a route. Empty when
 * the selection names nothing the track holds.
 */
export function selectionPoints(
  selection: MapSelection | null,
  track: readonly LatLng[],
  portions: readonly SelectedPortion[]
): readonly LatLng[] {
  if (!selection) return [];
  if (selection.kind === 'section') {
    return portions.filter((p) => p.id === selection.id).flatMap((p) => p.activityPortion ?? []);
  }
  if (selection.kind === 'interval') return intervalPoints(selection, track);
  return selection.kind === 'route' ? track : [];
}

function intervalPoints(selection: MapSelection, track: readonly LatLng[]): readonly LatLng[] {
  const { range } = selection;
  if (!range) return [];
  const first = Math.max(0, Math.min(range.start, range.end));
  const last = Math.min(track.length - 1, Math.max(range.start, range.end));
  return first > last ? [] : track.slice(first, last + 1);
}

/** The line the map draws over an interval's range of the track, null for any other selection. */
export function intervalLine(
  selection: MapSelection | null,
  track: readonly LatLng[]
): LatLng[] | null {
  if (selection?.kind !== 'interval') return null;
  const points = intervalPoints(selection, track);
  return points.length >= 2 ? [...points] : null;
}
