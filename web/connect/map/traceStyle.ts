// What the shared trace map is given for one trace: the base's style with the line on its casing
// and, in the pane, the phone card's start and end marks. It reaches the app's basemap styles, so
// the renderer loads it with its first draw rather than with the page.

import {
  ENDPOINT_IMAGES,
  buildEndpointLayers,
  endpointCasingRadius,
} from '@/features/maps/lib/endpointLayers';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';
import {
  MAP_3D_SCALE,
  SUBJECT_CASING_WIDTH,
  SUBJECT_LINE_WIDTH,
} from '@/features/maps/lib/mapLineWidths';

import { pagePalette, type PageBase } from './base';
import { pageStyle } from './style';

export { pageStyle };

/** A row of a list, or the preview pane. */
export type TraceSize = 'row' | 'pane';

/** The glyphs the end marks carry, which the map is given as images. */
export const TRACE_GLYPHS = ENDPOINT_IMAGES;

/**
 * How each size scales the full map's line and marks. The pane takes the phone card's scale; a row
 * is an eighth of the pane's side, so its line is half as wide and it carries no marks.
 */
const TRACE_SCALE: Readonly<Record<TraceSize, number>> = {
  row: MAP_3D_SCALE / 2,
  pane: MAP_3D_SCALE,
};

/** The space left around the line, in CSS pixels, beyond the end marks the pane draws. */
const TRACE_INSET = 2;

function layerDefinition(spec: MapLayerSpec): maplibregl.LayerDefinition {
  return {
    id: spec.id,
    type: spec.type,
    source: spec.source,
    paint: spec.paint ?? {},
    layout: spec.layout ?? {},
  };
}

/** The base's style with the line on its casing and, in the pane, the start and end marks. */
export function traceStyle(
  base: PageBase,
  size: TraceSize,
  points: readonly [lat: number, lng: number][]
): object {
  const palette = pagePalette(base);
  const scale = TRACE_SCALE[size];
  const line = points.map(([lat, lng]) => [lng, lat]);
  const { sources, layers, ...rest } = pageStyle(base) as {
    sources: Record<string, unknown>;
    layers: object[];
  };
  const traceLayers: maplibregl.LayerDefinition[] = [
    {
      id: 'trace-casing',
      type: 'line',
      source: 'trace',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.casing, 'line-width': SUBJECT_CASING_WIDTH * scale },
    },
    {
      id: 'trace-line',
      type: 'line',
      source: 'trace',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.route, 'line-width': SUBJECT_LINE_WIDTH * scale },
    },
  ];
  if (size === 'pane') {
    traceLayers.push(
      ...buildEndpointLayers(palette, { source: 'trace-ends', idPrefix: 'trace-end', scale }).map(
        layerDefinition
      )
    );
  }
  const ends = [
    { position: 'start', at: line[0] },
    { position: 'end', at: line[line.length - 1] },
  ];
  return {
    ...rest,
    sources: {
      ...sources,
      trace: {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: line },
        },
      },
      'trace-ends': {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: ends.map(({ position, at }) => ({
            type: 'Feature',
            properties: { position },
            geometry: { type: 'Point', coordinates: at },
          })),
        },
      },
    },
    layers: [...layers, ...traceLayers],
  };
}

/** The padding that keeps the line and its marks inside the square. */
export function traceInset(size: TraceSize): number {
  const scale = TRACE_SCALE[size];
  const reach = size === 'pane' ? endpointCasingRadius(scale) : SUBJECT_CASING_WIDTH * scale;
  return Math.ceil(reach + TRACE_INSET);
}
