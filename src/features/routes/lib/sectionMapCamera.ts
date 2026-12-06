/**
 * Camera rules for the section detail map.
 *
 * A short section fits into a very small bounding box, and letting the camera
 * fit it exactly zooms past street level where the tiles turn grainy. The map
 * therefore fits the bounds but refuses to go beyond `SECTION_MAP_MAX_ZOOM`.
 */
import { paddedFit, type LngLatBounds, type MapCameraSpec, type MapPadding } from '@/features/maps';
import { spacing } from '@/theme';

/** Street level. Past this the basemap has no more detail to show. */
export const SECTION_MAP_MAX_ZOOM = 16;

/** Room between the fitted geometry and the part of the map nothing covers, in pixels. */
export const SECTION_MAP_FIT_PADDING = spacing.xxl + spacing.xl;

/** Fractional padding applied to the bounds themselves before fitting. */
export const SECTION_MAP_BOUNDS_SPAN_SHARE = 0.15;

export function sectionCameraSpec(
  bounds: LngLatBounds,
  padding: MapPadding = SECTION_MAP_FIT_PADDING
): MapCameraSpec {
  return typeof padding === 'number' ? { bounds, padding } : paddedFit(bounds, padding);
}
