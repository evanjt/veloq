/**
 * Scenario: a section is drawn in the palette slot its id names in the list.
 * Expected behaviour: selecting it in the activity map keeps that slot, and the
 * section map draws its line dashed and the picked attempt's line solid in the
 * same slot, so neither turns black over the other.
 */
import { buildActivityLayers } from '@/features/maps/components/activityMapLayerSpecs';
import { SECTION_LINE_HIT_LAYER_ID } from '@/features/maps/lib/mapTapTarget';
import { buildSectionLayers } from '@/features/routes/components/sectionMapLayerSpecs';
import { mapPalette } from '@/theme';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;
const paint = (layers: { id: string; paint?: unknown }[], id: string) =>
  layers.find((l) => l.id === id)!.paint as Record<string, unknown>;

describe('a section keeps its colour', () => {
  it.each(['light', 'dark'] as const)('in the activity map when selected (%s)', (base) => {
    const palette = mapPalette(base);
    const layers = buildActivityLayers({
      palette,
      highlightedSectionId: 's1',
      hasSectionOverlays: true,
    } as never);
    const colour = JSON.stringify(paint(layers, SECTION_LINE_HIT_LAYER_ID)['line-color']);
    expect(colour).toContain('colorIndex');
    expect(colour).toContain(palette.layer.sections[0]);
  });

  it.each(['light', 'dark'] as const)('in the section map (%s)', (base) => {
    const palette = mapPalette(base);
    const slot = palette.layer.sections[2]!;
    const layers = buildSectionLayers({
      palette,
      sectionColour: slot,
      shadowGeoJSON: empty,
      extensionGeoJSON: empty,
      sectionGeoJSON: empty,
      trimmedGeoJSON: empty,
      allTracesFeatureCollection: empty,
      highlightedLapGeoJSON: empty,
      highlightedTraceGeoJSON: empty,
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
    } as never);
    expect(paint(layers, 'section-line')['line-color']).toBe(slot);
    expect(paint(layers, 'section-line')['line-dasharray']).toBeDefined();
    expect(paint(layers, 'highlighted-trace-line')['line-color']).toBe(slot);
    expect(paint(layers, 'highlighted-lap-line')['line-color']).toBe(slot);
  });
});
