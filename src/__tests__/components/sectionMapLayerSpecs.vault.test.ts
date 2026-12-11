import {
  buildSectionLayers,
  buildSectionSources,
} from '@/features/routes/components/sectionMapLayerSpecs';
import { deltaLineBands, type LineBand } from '@/features/maps/lib/deltaLineColor';
import { mapPalette } from '@/theme';
import { MAP_3D_SCALE } from '@/features/maps/lib/mapLineWidths';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const palette = mapPalette('light');

const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

const input = (deltaBands: LineBand[] | null, showExtensionAndSection = true) =>
  ({
    palette,
    shadowGeoJSON: empty,
    extensionGeoJSON: empty,
    sectionGeoJSON: empty,
    trimmedGeoJSON: empty,
    allTracesFeatureCollection: empty,
    highlightedLapGeoJSON: empty,
    highlightedTraceGeoJSON: empty,
    highlightedTraceFilter: undefined,
    hasAllTraces: false,
    endpoints: empty,
    sectionContext: false,
    trimRange: null,
    hasExtension: false,
    showExtensionAndSection,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    deltaBands,
    deltaGapsGeoJSON: empty,
  }) as unknown as Parameters<typeof buildSectionLayers>[0];

const sectionLine = (bands: LineBand[] | null) =>
  buildSectionLayers(input(bands)).find((l) => l.id === 'section-line')!;

const layers = buildSectionLayers({
  palette: mapPalette('light'),
  shadowGeoJSON: empty,
  extensionGeoJSON: empty,
  sectionGeoJSON: empty,
  trimmedGeoJSON: empty,
  allTracesFeatureCollection: empty,
  highlightedLapGeoJSON: empty,
  highlightedTraceGeoJSON: empty,
  highlightedTraceFilter: undefined,
  hasAllTraces: false,
  endpoints: empty,
  sectionContext: true,
  trimRange: null,
  hasExtension: false,
  showExtensionAndSection: true,
  trimCasingWidth: 5,
  trimLineWidth: 4,
  traceCasingWidth: 5,
  traceLineWidth: 4,
  deltaGapsGeoJSON: empty,
  shownDirection: null,
} as unknown as Parameters<typeof buildSectionLayers>[0]);

const indexOf = (id: string) => layers.findIndex((l) => l.id === id);

describe('section map delta line', () => {
  it('declares the section source with line metrics, and the gaps source, in every mode', () => {
    for (const bands of [null, deltaLineBands([1, NaN], 100, 200, 'forward')]) {
      const sources = buildSectionSources(input(bands));
      expect(sources.section).toMatchObject({ lineMetrics: true });
      expect(sources['delta-gaps']).toEqual({ kind: 'geojson', data: empty });
    }
  });

  it('steps the line over line-progress in the base ramp while it is banded', () => {
    const bands = deltaLineBands([7, 0.5], 100, 200, 'forward');
    const paint = sectionLine(bands).paint as Record<string, unknown>;
    expect(paint['line-gradient']).toEqual([
      'step',
      ['line-progress'],
      palette.div['warm-3'],
      0.5,
      palette.div.mid,
    ]);
    expect(paint['line-color']).toBeUndefined();
  });

  it('keeps the flat colour when nothing is banded', () => {
    const paint = sectionLine(null).paint as Record<string, unknown>;
    expect(paint['line-color']).toBe(palette.route);
    expect(paint['line-gradient']).toBeUndefined();
  });

  it('dashes the stretches with no data inline and on the fullscreen map', () => {
    for (const mode of [true, false]) {
      const gap = buildSectionLayers(input(null, mode)).find((l) => l.id === 'delta-gap-line')!;
      expect(gap.source).toBe('delta-gaps');
      expect(gap.paint).toMatchObject({ 'line-color': palette.muted, 'line-dasharray': [2, 2] });
    }
  });
});

describe('sectionMapLayerOrder', () => {
  /**
   * Scenario: an activity, a lap or a trace is laid over the section on its map.
   * Expected behaviour: the section's lines and its delta gaps are drawn above every activity
   * line, so the section stays visible beneath the activity's casing and ink.
   */

  describe('section map layer order', () => {
    const activityLayers = [
      'all-traces-casing',
      'all-traces-line',
      'highlighted-lap-casing',
      'highlighted-lap-line',
      'highlighted-trace-casing',
      'highlighted-trace-line',
    ];
    const sectionLayers = ['section-casing', 'section-line', 'section-direction'];

    it.each(sectionLayers)('draws %s above every activity layer', (sectionId) => {
      expect(indexOf(sectionId)).toBeGreaterThan(-1);
      for (const activityId of activityLayers) {
        expect(indexOf(activityId)).toBeGreaterThan(-1);
        expect(indexOf(sectionId)).toBeGreaterThan(indexOf(activityId));
      }
    });
  });

  describe('section map layers tilted over terrain', () => {
    const base = {
      palette: mapPalette('light'),
      shadowGeoJSON: empty,
      extensionGeoJSON: empty,
      sectionGeoJSON: empty,
      trimmedGeoJSON: empty,
      allTracesFeatureCollection: empty,
      highlightedLapGeoJSON: empty,
      highlightedTraceGeoJSON: empty,
      highlightedTraceFilter: undefined,
      hasAllTraces: false,
      endpoints: empty,
      sectionContext: false,
      trimRange: { start: 0, end: 3 },
      hasExtension: true,
      showExtensionAndSection: true,
      trimCasingWidth: 5,
      trimLineWidth: 4,
      traceCasingWidth: 5,
      traceLineWidth: 4,
      deltaGapsGeoJSON: empty,
      shownDirection: null,
    } as unknown as Parameters<typeof buildSectionLayers>[0];
    const flat = buildSectionLayers(base);
    const tilted = buildSectionLayers({ ...base, terrain: true });

    const width = (list: typeof flat, id: string) =>
      (list.find((l) => l.id === id)?.paint as Record<string, unknown>)['line-width'] as number;

    it.each([
      'section-line',
      'section-casing',
      'trimmed-line',
      'trimmed-casing',
      'highlighted-trace-line',
      'highlighted-lap-casing',
      'extension-line',
    ])('draws %s at the terrain scale', (id) => {
      expect(width(tilted, id)).toBeCloseTo(width(flat, id) * MAP_3D_SCALE);
    });

    it('keeps the same layers in the same order', () => {
      expect(tilted.map((l) => l.id)).toEqual(flat.map((l) => l.id));
    });
  });
});
