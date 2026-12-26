import { buildSectionMarkers } from '@/features/maps/lib/sectionMarkers';
import type { SectionOverlayGeoJSON } from '@/features/maps/hooks/useMapLayers';

const line = (id: string): GeoJSON.Feature => ({
  type: 'Feature',
  properties: { id },
  geometry: {
    type: 'LineString',
    coordinates: [
      [8.5, 47.3],
      [8.51, 47.31],
      [8.52, 47.32],
    ],
  },
});

const overlay = (id: string, isPR: boolean, isRecent?: boolean): SectionOverlayGeoJSON => ({
  id,
  sectionGeo: line(id),
  portionGeo: null,
  isPR,
  ...(isRecent === undefined ? {} : { isRecent }),
});

/**
 * Scenario: a PR marker shines only while the engine calls the record recent.
 *
 * Expected behaviour: a recent PR overlay gives a marker feature with the recent flag set, an
 * older one gives it clear, and the numbered markers never carry it.
 */
describe('section markers and the recent record', () => {
  it('carries the engine recent flag on a PR marker', () => {
    const { features } = buildSectionMarkers(
      [overlay('a', true, true), overlay('b', true, false), overlay('c', true)],
      new Map(),
      true
    );
    expect(features.map((f) => [f.properties?.sectionId, f.properties?.isRecent])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);
  });

  it('leaves a numbered marker unflagged', () => {
    const { features } = buildSectionMarkers(
      [overlay('a', true, true)],
      new Map([['a', '1']]),
      false
    );
    expect(features[0]?.properties?.isRecent).toBe(false);
  });
});
