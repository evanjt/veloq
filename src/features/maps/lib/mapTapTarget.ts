/**
 * What a tap on the activity map landed on: a section, by its marker or its line, or the matched
 * route, by its overlay line. The surface returns the hits of the one layer that won the tap, and
 * the layers are queried markers first, so the first hit with an id decides.
 */
import type { MapFeatureHit } from '../components/MapSurface';

export const SECTION_LINE_HIT_LAYER_ID = 'portion-line';
export const ROUTE_OVERLAY_HIT_LAYER_ID = 'overlay-line';
/** The fullscreen map draws the same lines under its own prefix. */
export const FULLSCREEN_SECTION_LINE_LAYER_ID = 'fullscreen-portion-line';
export const FULLSCREEN_ROUTE_OVERLAY_LAYER_ID = `fullscreen-${ROUTE_OVERLAY_HIT_LAYER_ID}`;

/** The subject a tap selects, in the shape a card's held selection takes. */
export interface MapTapTarget {
  kind: 'section' | 'route';
  id: string;
}

function targetOf(hit: MapFeatureHit): MapTapTarget | null {
  const { sectionId, id, routeId } = hit.properties;
  if (typeof sectionId === 'string') return { kind: 'section', id: sectionId };
  const onSectionLine =
    hit.layerId === SECTION_LINE_HIT_LAYER_ID || hit.layerId === FULLSCREEN_SECTION_LINE_LAYER_ID;
  const onRouteOverlay =
    hit.layerId === ROUTE_OVERLAY_HIT_LAYER_ID || hit.layerId === FULLSCREEN_ROUTE_OVERLAY_LAYER_ID;
  if (onSectionLine && typeof id === 'string') {
    return { kind: 'section', id };
  }
  if (onRouteOverlay && typeof routeId === 'string') {
    return { kind: 'route', id: routeId };
  }
  return null;
}

/** The section or route the hits stand for, null for an empty hit or one carrying no id. */
export function mapTapTarget(features: readonly MapFeatureHit[]): MapTapTarget | null {
  let line: MapTapTarget | null = null;
  for (const hit of features) {
    const target = targetOf(hit);
    if (!target) continue;
    if (typeof hit.properties.sectionId === 'string') return target;
    line ??= target;
  }
  return line;
}
