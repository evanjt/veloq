// The detection lab's map. Sections: the live catalogue of the area, and once a preview has run,
// what it proposes over it, coloured by the engine's own status for each line, with the sections
// it would remove dashed and muted. Grouping: the routes as the routes page draws them, a route the
// setting would merge in the merge colour and one it leaves on its own faded. Every source stays
// declared, empty when it has nothing to draw, so a change of data is never a change of layers.

import type { MapSurfaceSpec } from '@/features/maps/lib/htmlBuilders/mapSurface';
import { routePaletteExpression } from '@/theme/colors';
import { colourIndexExpression } from '@/theme/palette';

import { unpackLine, type PreviewPayload, type PreviewSection } from '../detectionLab';
import { pagePalette, type PageBase } from './style';

const ROUND = { 'line-cap': 'round', 'line-join': 'round' } as const;
/** How far a line steps back while another is lit. */
const DIMMED_OPACITY = 0.3;
/** The opacity of a route the setting leaves in no group. */
const DROPPED_OPACITY = 0.3;

/** The lines a section preview draws, with the line the pointer or a table row lights. */
export type SectionsLabInput = {
  current: readonly PreviewSection[];
  preview: PreviewPayload | null;
  lit: string | null;
};

/** How each route is painted at the setting on trial, from the routes the phone holds. */
export type GroupingLabInput = {
  /** The routes of the chosen area: the only ones drawn. */
  shown: readonly string[];
  merging: readonly string[];
  dropped: readonly string[];
  lit: string | null;
};

type Feature = {
  type: 'Feature';
  id: string;
  properties: { id: string; status: string; colorIndex: number };
  geometry: { type: 'LineString'; coordinates: [number, number][] };
};

const collection = (features: Feature[]) => ({ type: 'FeatureCollection' as const, features });

function featuresOf(sections: readonly PreviewSection[]): Feature[] {
  return sections.flatMap((section, index) => {
    const coordinates = unpackLine(section.packedLine);
    if (coordinates.length < 2) return [];
    return [
      {
        type: 'Feature' as const,
        id: section.id,
        properties: { id: section.id, status: section.status, colorIndex: index },
        geometry: { type: 'LineString' as const, coordinates },
      },
    ];
  });
}

/** Every point the drawn sections pass through, for the camera to frame. */
export function sectionsBox(
  sections: readonly PreviewSection[]
): [[number, number], [number, number]] | null {
  let box: [[number, number], [number, number]] | null = null;
  for (const section of sections) {
    for (const [lng, lat] of unpackLine(section.packedLine)) {
      box = box
        ? [
            [Math.min(box[0][0], lng), Math.min(box[0][1], lat)],
            [Math.max(box[1][0], lng), Math.max(box[1][1], lat)],
          ]
        : [
            [lng, lat],
            [lng, lat],
          ];
    }
  }
  return box;
}

/** The box around the routes named, as `[west, south, east, north]`, or null when none has bounds. */
export function routesBox(
  routes: readonly {
    groupId: string;
    bounds?: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  }[],
  named: ReadonlySet<string>
): [number, number, number, number] | null {
  let box: [number, number, number, number] | null = null;
  for (const route of routes) {
    const b = route.bounds;
    if (!b || !named.has(route.groupId)) continue;
    box = box
      ? [
          Math.min(box[0], b.minLng),
          Math.min(box[1], b.minLat),
          Math.max(box[2], b.maxLng),
          Math.max(box[3], b.maxLat),
        ]
      : [b.minLng, b.minLat, b.maxLng, b.maxLat];
  }
  return box;
}

/** The sections the lab draws: the live catalogue, then the preview over it. */
export function sectionsLabSpec(base: PageBase, input: SectionsLabInput): MapSurfaceSpec {
  const { layer, casing } = pagePalette(base);
  const ran = input.preview !== null;
  const proposed = input.preview?.sections.filter((section) => section.status !== 'gone') ?? [];
  const gone = input.preview?.sections.filter((section) => section.status === 'gone') ?? [];
  const every = [...input.current, ...(input.preview?.sections ?? [])];
  const lit = every.filter((section) => section.id === input.lit).slice(0, 1);
  const dim = input.lit === null ? 1 : DIMMED_OPACITY;
  return {
    sources: {
      'lab-current': { kind: 'geojson', data: collection(featuresOf(input.current)) },
      'lab-gone': { kind: 'geojson', data: collection(featuresOf(gone)) },
      'lab-proposed': { kind: 'geojson', data: collection(featuresOf(proposed)) },
      'lab-lit': { kind: 'geojson', data: collection(featuresOf(lit)) },
    },
    layers: [
      {
        id: 'lab-current-casing',
        type: 'line',
        source: 'lab-current',
        layout: { ...ROUND },
        paint: { 'line-color': casing, 'line-opacity': 0.85 * dim, 'line-width': 5 },
      },
      {
        // Before a run each section keeps the colour the section pages give it; once a run has
        // drawn its proposal over it, the live catalogue is the grey dashed baseline.
        id: 'lab-current-line',
        type: 'line',
        source: 'lab-current',
        layout: { ...ROUND },
        paint: {
          'line-color': ran
            ? layer.current
            : colourIndexExpression(layer.sections, ['get', 'colorIndex'], true),
          'line-opacity': dim,
          'line-width': 3,
          ...(ran ? { 'line-dasharray': [2, 2] } : {}),
        },
      },
      {
        id: 'lab-gone-line',
        type: 'line',
        source: 'lab-gone',
        layout: { ...ROUND },
        paint: {
          'line-color': layer.removed,
          'line-opacity': 0.6 * dim,
          'line-width': 3,
          'line-dasharray': [2, 2],
        },
      },
      {
        id: 'lab-proposed-line',
        type: 'line',
        source: 'lab-proposed',
        layout: { ...ROUND },
        paint: {
          'line-color': [
            'match',
            ['get', 'status'],
            'new',
            layer.added,
            'unchanged',
            layer.current,
            layer.proposed,
          ],
          'line-opacity': 0.9 * dim,
          'line-width': 4,
        },
      },
      {
        id: 'lab-lit-casing',
        type: 'line',
        source: 'lab-lit',
        layout: { ...ROUND },
        paint: { 'line-color': casing, 'line-width': 9 },
      },
      {
        id: 'lab-lit-line',
        type: 'line',
        source: 'lab-lit',
        layout: { ...ROUND },
        paint: {
          'line-color': [
            'match',
            ['get', 'status'],
            'new',
            layer.added,
            'gone',
            layer.removed,
            'unchanged',
            layer.current,
            layer.proposed,
          ],
          'line-width': 6,
        },
      },
    ],
    interactiveLayers: ['lab-proposed-line', 'lab-gone-line', 'lab-current-line'],
  };
}

/** The routes the lab draws for a grouping setting, over the routes page's own lines. */
export function groupingLabSpec(base: PageBase, input: GroupingLabInput): MapSurfaceSpec {
  const { layer } = pagePalette(base);
  const id = ['get', 'id'];
  const merging = input.merging.length > 0 ? ['in', id, ['literal', [...input.merging]]] : false;
  const dropped = input.dropped.length > 0 ? ['in', id, ['literal', [...input.dropped]]] : false;
  const lit = input.lit === null ? false : ['==', id, input.lit];
  return {
    sources: {
      'lab-routes': { kind: 'geojson', data: 'veloq://geo/route-lines/all?v=0' },
    },
    layers: [
      {
        id: 'lab-routes-line',
        type: 'line',
        source: 'lab-routes',
        filter: ['in', id, ['literal', [...input.shown]]],
        layout: { ...ROUND },
        paint: {
          'line-color': ['case', merging, layer.merging, routePaletteExpression()],
          'line-width': ['case', lit, 6, merging, 4, 3],
          'line-opacity': [
            'case',
            lit,
            1,
            dropped,
            DROPPED_OPACITY,
            input.lit === null ? 1 : DIMMED_OPACITY,
          ],
        },
      },
    ],
    interactiveLayers: ['lab-routes-line'],
  };
}
