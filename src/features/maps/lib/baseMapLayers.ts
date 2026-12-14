import type { MapPalette } from '@/theme';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';
import { subjectLineLayers } from '@/features/maps/lib/subjectLineLayers';

/**
 * Layers a surface hands the fullscreen map, built for the base that map draws
 * and for whether it is tilted over terrain, where widths are drawn smaller.
 */
export type MapLayersForBase = (palette: MapPalette, terrain: boolean) => MapLayerSpec[];

/** A `line-gradient` for the fullscreen route line, built for the base that map draws. */
export type MapGradientForBase = (palette: MapPalette) => unknown[] | null;

interface BaseMapLayerInput {
  /** The colours of the base map drawn under the layers. */
  palette: MapPalette;
  /** The route line's colour, the palette's route colour when left out. */
  routeColor?: string | undefined;
  /** The route is context under a selection, so it takes the palette's muted colour. */
  routeContext?: boolean | undefined;
  /** The route line's ramp along its length, which takes the place of its colour. */
  routeGradient?: unknown[] | null | undefined;
  /** Drawn first, so the route line sits over them. */
  underRouteLayers: MapLayerSpec[];
  /** Drawn over the route line. */
  overlayLayers: MapLayerSpec[];
  /** The user's location dot, always the topmost. */
  userLocationLayers: MapLayerSpec[];
}

/**
 * The fullscreen map's layers in draw order, first at the bottom. The surface
 * inserts each layer beneath the one after it, so the order of this list is the
 * only thing that decides what covers what.
 */
export function composeBaseMapLayers({
  palette,
  routeColor,
  routeContext = false,
  routeGradient,
  underRouteLayers,
  overlayLayers,
  userLocationLayers,
}: BaseMapLayerInput): MapLayerSpec[] {
  return [
    ...underRouteLayers,
    ...subjectLineLayers({
      idPrefix: 'route',
      source: 'route',
      palette,
      context: routeContext,
      gradient: routeGradient,
      color: routeColor,
    }),
    ...overlayLayers,
    ...userLocationLayers,
  ];
}
