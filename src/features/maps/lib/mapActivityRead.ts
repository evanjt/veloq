import { maps } from 'veloqrs';
import type { MapActivityComplete } from 'veloqrs';
import type { ActivityBoundsItem } from '@/types';

/** An engine activity as the popup, the camera and the search list read it. */
export function toBoundsItem(a: MapActivityComplete): ActivityBoundsItem {
  return {
    id: a.activityId,
    bounds: a.bounds,
    type: a.sportType as ActivityBoundsItem['type'],
    name: a.name,
    isVirtual: a.isVirtual,
    // The engine's wall-clock seconds, passed through unread: a Date here would be an instant.
    date: a.date,
    distance: a.distance,
    duration: a.duration,
  };
}

/** One activity the map draws, from the engine by id. Undefined while it is unknown or has no track. */
export function readMapActivity(activityId: string): ActivityBoundsItem | undefined {
  const found = maps.getMapActivity(activityId);
  return found ? toBoundsItem(found) : undefined;
}
