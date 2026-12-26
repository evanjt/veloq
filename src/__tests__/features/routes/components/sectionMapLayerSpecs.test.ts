import { buildSectionLayers } from '@/features/routes/components/sectionMapLayerSpecs';
import type { MapLayerSpec } from '@/features/maps/lib/htmlBuilders';
import { mapPalette } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

type Direction = 'forward' | 'reverse' | null;

const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;

const input = (
  shownDirection: Direction,
  overrides: Record<string, unknown> = {},
  base: 'light' | 'dark' | 'satellite' = 'light'
) =>
  ({
    palette: mapPalette(base),
    shadowGeoJSON: empty,
    afterGeoJSON: empty,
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
    showExtensionAndSection: true,
    trimCasingWidth: 5,
    trimLineWidth: 4,
    traceCasingWidth: 5,
    traceLineWidth: 4,
    deltaLineStops: null,
    shownDirection,
    ...overrides,
  }) as unknown as Parameters<typeof buildSectionLayers>[0];

const chevrons = (layers: MapLayerSpec[]) => {
  const found = layers.filter(
    (l) =>
      l.type === 'symbol' && (l.layout as Record<string, unknown>)?.['symbol-placement'] === 'line'
  );
  expect(found).toHaveLength(1);
  return found[0]!;
};

const layout = (l: MapLayerSpec) => l.layout as Record<string, unknown>;

const paint = (l: MapLayerSpec) => l.paint as Record<string, unknown>;

/**
 * Expected behaviour: a section ridden both ways shows the direction the
 * performance panel is on as chevrons along the section line, every 80 px. The
 * chevron is the inverse of the line: a casing glyph outlined in the route
 * colour, so the glyph holds against the line and the outline against the
 * ground its arms reach onto. The direction is a rotation of the one symbol
 * layer on the section's own source, never a second line or source.
 */

describe('section map direction chevrons', () => {
  it('flips the rotation with the shown direction', () => {
    const forward = layout(chevrons(buildSectionLayers(input('forward'))))['icon-rotate'];
    const reverse = layout(chevrons(buildSectionLayers(input('reverse'))))['icon-rotate'];
    expect(forward).toBe(0);
    expect(reverse).toBe(180);
  });

  it('keeps the layer but shows nothing for a section ridden one way', () => {
    expect(paint(chevrons(buildSectionLayers(input(null))))['icon-opacity']).toBe(0);
  });
});
