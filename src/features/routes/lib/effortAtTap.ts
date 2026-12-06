import type { MapFeatureHit } from '@/features/maps';

/** The layer a tap on an effort's trace is hit-tested on, on a route's map. */
export const EFFORT_HIT_LAYER_ID = 'faded-traces-line';

/** The layer a tap on an effort's trace is hit-tested on, on a section's map. */
export const SECTION_EFFORT_HIT_LAYER_ID = 'effort-hit-line';

/**
 * The activity whose effort trace a tap landed on: the first hit on the effort layer that
 * carries an id. A hit on the subject's own line or on library context names none.
 */
export function effortAtTap(
  hits: readonly MapFeatureHit[],
  layerId: string = EFFORT_HIT_LAYER_ID
): string | null {
  for (const hit of hits) {
    if (hit.layerId !== layerId) continue;
    const id = hit.properties?.id;
    if (typeof id === 'string' && id.length > 0) return id;
  }
  return null;
}
