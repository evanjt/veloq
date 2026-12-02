import type { SelectedActivity } from '../components/regional/ActivityPopup';
import type { ActivityBoundsItem } from '@/types';

/**
 * The one thing the regional map has selected, and so the one popup it shows.
 * An activity carries its popup state, a section and a route carry their id.
 */
export type MapSelection =
  | { kind: 'activity'; selected: SelectedActivity }
  | { kind: 'section'; sectionId: string }
  | { kind: 'route'; routeId: string };

export type MapSelectionKind = MapSelection['kind'];

/** What a tap landed on, as the map resolves it. */
export type MapTap =
  | { kind: 'activity'; activity: ActivityBoundsItem }
  | { kind: 'section'; sectionId: string }
  | { kind: 'route'; routeId: string }
  | { kind: 'empty' };

/**
 * The selection after a tap. A tap on a new thing replaces the held one, whatever it was,
 * and bare ground clears it. The held selection does not change the result, so it is not read.
 */
export function nextMapSelection(_current: MapSelection | null, tap: MapTap): MapSelection | null {
  if (tap.kind === 'activity') {
    return {
      kind: 'activity',
      selected: {
        activity: tap.activity,
        mapData: {
          bounds: tap.activity.bounds,
          latlngs: null,
          route: null,
          weather: null,
        },
        isLoading: false,
      },
    };
  }
  if (tap.kind === 'section') return { kind: 'section', sectionId: tap.sectionId };
  if (tap.kind === 'route') return { kind: 'route', routeId: tap.routeId };
  return null;
}

/** The selection with a layer hidden: a held selection of that kind clears, any other stays. */
export function withoutKind(
  current: MapSelection | null,
  kind: MapSelectionKind
): MapSelection | null {
  return current?.kind === kind ? null : current;
}
