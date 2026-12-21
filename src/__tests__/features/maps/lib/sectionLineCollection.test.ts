/**
 * Scenario: the map read hands the section overlay over stamped with the database state it
 * was read in, and every filter change or keystroke reads the map again.
 *
 * Expected behaviour: the overlay is decoded once per stamp. A read that comes back under
 * the same stamp, whether it left the lines out or carried fresh buffers, hands back the
 * identical overlay, so the surface patcher serialises nothing for the sections source. A
 * section whose line has fewer than two finite points is left out, because a LineString of
 * one point or a non-finite pair crashes the iOS renderer.
 */
import * as coords from 'veloqrs/src/coords';
import { sectionPaletteIndex } from '@/theme/colors';
import { createSectionLineCache } from '@/features/maps/lib/sectionLineCollection';

import { encodeTrack } from '@/__tests__/__shared__/trackBytes';

jest.mock('veloqrs/src/coords', () => {
  const actual = jest.requireActual('veloqrs/src/coords');
  return { ...actual, decodeCoordsFlat: jest.fn(actual.decodeCoordsFlat) };
});

const decodeCoordsFlat = coords.decodeCoordsFlat as jest.MockedFunction<
  typeof coords.decodeCoordsFlat
>;

const section = (id: string, pts: [number, number][]) => ({
  id,
  name: `Lane ${id}`,
  sportTypes: ['Ride'],
  visitCount: 3,
  distanceMeters: 1500,
  encodedPolyline: encodeTrack(pts.map(([latitude, longitude]) => ({ latitude, longitude }))),
});

const twoSections = () => [
  section('s1', [
    [46.5, 6.6],
    [46.51, 6.61],
  ]),
  section('s2', [
    [10, 20],
    [11, 21],
    [12, 22],
  ]),
];

beforeEach(() => decodeCoordsFlat.mockClear());

describe('section line collection', () => {
  it('draws each section as a LineString in lng, lat order with its fields and colour', () => {
    const overlay = createSectionLineCache().overlay({ stamp: 1, sections: twoSections() });

    expect(overlay.collection.features).toHaveLength(2);
    expect(overlay.collection.features[0]).toEqual({
      type: 'Feature',
      id: 's1',
      properties: {
        id: 's1',
        name: 'Lane s1',
        visitCount: 3,
        distanceMeters: 1500,
        colorIndex: sectionPaletteIndex('s1'),
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [6.6, 46.5],
          [6.61, 46.51],
        ],
      },
    });
    expect(overlay.sections.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(overlay.sections[0]).toEqual({
      id: 's1',
      name: 'Lane s1',
      visitCount: 3,
      distanceMeters: 1500,
    });
  });

  it('leaves out a section with fewer than two finite points, and drops only the bad pairs', () => {
    decodeCoordsFlat
      .mockReturnValueOnce(new Float64Array([46.5, 6.6]))
      .mockReturnValueOnce(new Float64Array([NaN, 6.6, 46.5, 6.6]))
      .mockReturnValueOnce(new Float64Array([Infinity, 6.6, 46.5, -Infinity, 46.6, 6.7]))
      .mockReturnValueOnce(new Float64Array([46.5, 6.6, NaN, NaN, 46.6, 6.7, 46.7, 6.8]));
    const overlay = createSectionLineCache().overlay({
      stamp: 1,
      sections: [section('one', []), section('nan', []), section('inf', []), section('ok', [])],
    });

    expect(overlay.collection.features.map((f) => f.id)).toEqual(['ok']);
    expect(overlay.collection.features[0]?.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [6.6, 46.5],
        [6.7, 46.6],
        [6.8, 46.7],
      ],
    });
    // A section the map cannot draw is still one the chooser can name.
    expect(overlay.sections.map((s) => s.id)).toEqual(['one', 'nan', 'inf', 'ok']);
  });
});
