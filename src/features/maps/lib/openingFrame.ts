import type { ActivityBoundsItem } from '@/types';
import type { LatLngShort } from '@/shared/geo/distance';
import { densestClusterIndices } from './densestCluster';
import { openingClusterActivities } from './openingClusterActivities';

export interface OpeningFrame {
  targetBounds: { ne: [number, number]; sw: [number, number] };
  center: [number, number];
  /** True when the densest cluster's own bounds fit below zoom 3 */
  worldSpanning: boolean;
  /** The cluster's zoom, clamped to 5..9 (used when worldSpanning) */
  clusterZoom: number;
}

/**
 * Where the regional map opens: the bounds of the densest cluster of the library's outdoor
 * activities, rather than of everything, so activities spread over several regions do not
 * zoom the map out to the world. Null for an empty library.
 *
 * The cluster is found by binning the activity centres, not by comparing every pair: the
 * pairwise pass was 240k iterations at 490 activities.
 */
export function openingFrame(activities: ActivityBoundsItem[]): OpeningFrame | null {
  if (activities.length === 0) return null;

  const framed = openingClusterActivities(activities);
  const centers: LatLngShort[] = framed.map(({ bounds: b }) => ({
    lat: (b.minLat + b.maxLat) / 2,
    lng: (b.minLng + b.maxLng) / 2,
  }));

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const i of densestClusterIndices(centers)) {
    const activity = framed[i];
    if (!activity) continue;
    const b = activity.bounds;
    minLat = Math.min(minLat, b.minLat);
    maxLat = Math.max(maxLat, b.maxLat);
    minLng = Math.min(minLng, b.minLng);
    maxLng = Math.max(maxLng, b.maxLng);
  }

  const latZoom = Math.log2(180 / (maxLat - minLat || 1)) - 0.5;
  const lngZoom = Math.log2(360 / (maxLng - minLng || 1)) - 0.5;
  const zoomLevel = Math.max(1, Math.min(latZoom, lngZoom));

  return {
    targetBounds: { ne: [maxLng, maxLat], sw: [minLng, minLat] },
    center: [(minLng + maxLng) / 2, (minLat + maxLat) / 2],
    worldSpanning: zoomLevel < 3,
    clusterZoom: Math.max(5, Math.min(9, zoomLevel)),
  };
}
