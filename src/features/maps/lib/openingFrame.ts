import type { FfiMapOpeningFrame } from 'veloqrs';

/** Where the regional map opens, in the order the camera commands take. */
export interface OpeningFrame {
  targetBounds: { ne: [number, number]; sw: [number, number] };
  center: [number, number];
  /** True when the densest cluster's own bounds fit below zoom 3 */
  worldSpanning: boolean;
  /** The cluster's zoom, held to 5 through 9 (used when worldSpanning) */
  clusterZoom: number;
}

/**
 * The engine's opening frame as the camera takes it, `[lng, lat]`. The engine finds it over
 * the activities the map read keeps, so the front end walks none of them.
 */
export function fromEngineOpeningFrame(frame: FfiMapOpeningFrame): OpeningFrame {
  return {
    targetBounds: { ne: [frame.east, frame.north], sw: [frame.west, frame.south] },
    center: [frame.centreLng, frame.centreLat],
    worldSpanning: frame.worldSpanning,
    clusterZoom: frame.clusterZoom,
  };
}
