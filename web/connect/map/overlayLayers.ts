// The effort overlay on a section's or a route's map: one dot per drawn lap where the chart's
// cursor stands, in the lap's colour, and the stretch a brush on the chart covers, which the
// camera frames. Each is placed on the drawn line by its share of the line's length, which is how
// the engine's grid runs along it. Pure, so a test drives it without a renderer.

import type { MapSurfaceSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';

import { pointsOf } from '../preview';
import { compareColoursOn, type LngLat } from './activityLayers';
import { pagePalette, type PageBase } from './style';

/** What the page hands the map while the overlay is open. */
export type MapOverlay = {
  /** One dot per drawn lap at the chart's cursor: its compare class and its share of the line. */
  dots: readonly { colour: string; share: number }[];
  /** The shares of the line a brush on the chart covers, which the camera frames; null for none. */
  range: { from: number; to: number } | null;
};

/** The positions of the first line in GeoJSON text; empty when it holds none of two positions. */
export function lineOfGeoText(text: string): LngLat[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const features = (parsed as { features?: unknown })?.features;
  const list = Array.isArray(features) ? features : [parsed];
  for (const feature of list) {
    const geometry = (feature as { geometry?: { type?: string; coordinates?: unknown } })?.geometry;
    if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates)) {
      const positions = (geometry.coordinates as unknown[]).filter(
        (position): position is LngLat =>
          Array.isArray(position) && Number.isFinite(position[0]) && Number.isFinite(position[1])
      );
      if (positions.length >= 2) return positions;
    }
  }
  return [];
}

/** Metres between two positions, on a sphere of the earth's mean radius. */
function metresBetween(a: LngLat, b: LngLat): number {
  const radians = Math.PI / 180;
  const lat = ((a[1] + b[1]) / 2) * radians;
  const dx = (b[0] - a[0]) * radians * Math.cos(lat);
  const dy = (b[1] - a[1]) * radians;
  return Math.hypot(dx, dy) * 6_371_008.8;
}

/** The distance from the line's start to each of its positions. */
function runningLength(line: readonly LngLat[]): number[] {
  const along = [0];
  line.forEach((position, at) => {
    const before = line[at - 1];
    if (before) along.push((along[at - 1] ?? 0) + metresBetween(before, position));
  });
  return along;
}

/** The position at `share` of the line's length from its start, or null for a line of no length. */
export function positionAt(line: readonly LngLat[], share: number): LngLat | null {
  if (line.length < 2) return null;
  const along = runningLength(line);
  const total = along[along.length - 1] ?? 0;
  if (!(total > 0)) return null;
  const goal = Math.min(1, Math.max(0, share)) * total;
  let at = 1;
  while (at < line.length - 1 && (along[at] ?? 0) < goal) at += 1;
  const from = line[at - 1];
  const to = line[at];
  if (!from || !to) return null;
  const start = along[at - 1] ?? 0;
  const span = (along[at] ?? 0) - start;
  const part = span > 0 ? (goal - start) / span : 0;
  return [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
}

/** The positions of the stretch between two shares of the line, its ends included. */
export function stretchOf(line: readonly LngLat[], from: number, to: number): LngLat[] {
  const [low, high] = from <= to ? [from, to] : [to, from];
  const first = positionAt(line, low);
  const last = positionAt(line, high);
  if (!first || !last) return [];
  const along = runningLength(line);
  const total = along[along.length - 1] ?? 0;
  const inside = line.filter((_, at) => {
    const share = (along[at] ?? 0) / total;
    return share > low && share < high;
  });
  return [first, ...inside, last];
}

/** The `[west, south, east, north]` box of a stretch, or null for none. */
export function boundsOfStretch(stretch: readonly LngLat[]): maplibregl.Bounds | null {
  if (stretch.length === 0) return null;
  const lngs = stretch.map((position) => position[0]);
  const lats = stretch.map((position) => position[1]);
  return [Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)];
}

/** The overlay's dots as points carrying the colour each is drawn in. */
export function overlayDots(
  base: PageBase,
  line: readonly LngLat[],
  overlay: MapOverlay | null
): GeoJSON.FeatureCollection {
  const colours = compareColoursOn(base);
  const features: GeoJSON.Feature[] = [];
  for (const dot of overlay?.dots ?? []) {
    const at = positionAt(line, dot.share);
    if (!at) continue;
    features.push({
      type: 'Feature',
      properties: { colour: colours[dot.colour] ?? pagePalette(base).muted },
      geometry: { type: 'Point', coordinates: at },
    });
  }
  return { type: 'FeatureCollection', features };
}

/** The spec with the overlay's dots drawn above everything else. */
export function withOverlayDots(
  spec: MapSurfaceSpec,
  base: PageBase,
  dots: GeoJSON.FeatureCollection
): MapSurfaceSpec {
  return {
    ...spec,
    sources: { ...spec.sources, 'overlay-dots': { kind: 'geojson', data: dots } },
    layers: [
      ...spec.layers,
      {
        id: 'overlay-dots',
        type: 'circle',
        source: 'overlay-dots',
        paint: {
          'circle-radius': 6,
          'circle-color': ['get', 'colour'],
          'circle-stroke-color': pagePalette(base).casing,
          'circle-stroke-width': 2,
        },
      },
    ],
  };
}

/** A name's footprint as a GeoJSON line, longitude first; empty for none or under two positions. */
export function footprintLine(footprint: string | null): GeoJSON.FeatureCollection {
  const positions = footprint ? pointsOf(footprint).map(([lat, lng]): LngLat => [lng, lat]) : [];
  if (positions.length < 2) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: positions } },
    ],
  };
}

/** The `[west, south, east, north]` box of a name's footprint, or null for none. */
export function boundsOfFootprint(footprint: string | null): maplibregl.Bounds | null {
  const line = footprintLine(footprint).features[0]?.geometry as GeoJSON.LineString | undefined;
  return line ? boundsOfStretch(line.coordinates as LngLat[]) : null;
}

/** The spec with a name's footprint drawn above the lines; the spec itself while there is none. */
export function withFootprint(
  spec: MapSurfaceSpec,
  base: PageBase,
  footprint: GeoJSON.FeatureCollection
): MapSurfaceSpec {
  if (footprint.features.length === 0) return spec;
  return {
    ...spec,
    sources: { ...spec.sources, 'name-footprint': { kind: 'geojson', data: footprint } },
    layers: [
      ...spec.layers,
      {
        id: 'name-footprint',
        type: 'line',
        source: 'name-footprint',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': pagePalette(base).casing, 'line-width': 7 },
      },
      {
        id: 'name-footprint-core',
        type: 'line',
        source: 'name-footprint',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': pagePalette(base).route, 'line-width': 4 },
      },
    ],
  };
}
