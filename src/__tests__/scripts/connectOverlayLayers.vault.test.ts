/**
 * Scenario: the effort overlay places one dot per lap on the map line at the chart's cursor and
 * frames the stretch a brush covers, by each one's share of the line's length.
 *
 * Expected behaviour: the line is the first LineString of the engine's GeoJSON text; a share runs
 * along the line's own length, a vertex at half the length sitting at half; a stretch holds the
 * vertices inside it with its two ends; a dot takes its lap's compare colour; a line of fewer than
 * two positions places nothing; the chosen passes are drawn 3 px apart about the line, so the
 * passes of one stretch of ground do not hide each other.
 */

import { compareColoursOn } from '../../../web/connect/map/activityLayers';
import {
  passOffset,
  routeDetailSpec,
  sectionDetailSpec,
} from '../../../web/connect/map/routeLayers';
import {
  boundsOfStretch,
  lineOfGeoText,
  overlayDots,
  positionAt,
  stretchOf,
  footprintLine,
  withFootprint,
} from '../../../web/connect/map/overlayLayers';

const LINE: [number, number][] = [
  [6.6, 46.5],
  [6.61, 46.5],
  [6.62, 46.5],
];

const text = (coordinates: unknown) =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates } },
    ],
  });

describe('the overlay line', () => {
  it('reads the first line of the text, and nothing from text with none', () => {
    expect(lineOfGeoText(text(LINE))).toEqual(LINE);
    expect(lineOfGeoText(text([[6.6, 46.5]]))).toEqual([]);
    expect(lineOfGeoText('not json')).toEqual([]);
  });

  it('places a share along the line by its length', () => {
    expect(positionAt(LINE, 0)).toEqual(LINE[0]);
    expect(positionAt(LINE, 1)).toEqual(LINE[2]);
    const half = positionAt(LINE, 0.5)!;
    expect(half[0]).toBeCloseTo(6.61, 6);
    expect(half[1]).toBeCloseTo(46.5, 6);
    expect(positionAt(LINE, 1.5)).toEqual(LINE[2]);
    expect(positionAt([LINE[0]!], 0.5)).toBeNull();
  });

  it('holds the vertices inside a stretch with its ends, either way round', () => {
    const stretch = stretchOf(LINE, 0.75, 0.25);
    expect(stretch).toHaveLength(3);
    expect(stretch[1]).toEqual(LINE[1]);
    expect(stretch[0]![0]).toBeCloseTo(6.605, 6);
    expect(stretch[2]![0]).toBeCloseTo(6.615, 6);
    const box = boundsOfStretch(stretch)!;
    expect(box[0]).toBeCloseTo(6.605, 6);
    expect(box[2]).toBeCloseTo(6.615, 6);
    expect(boundsOfStretch([])).toBeNull();
  });

  it('draws one dot per lap in its compare colour, and none off a line', () => {
    const dots = overlayDots('light', LINE, {
      dots: [
        { colour: 'line-0', share: 0 },
        { colour: 'line-3', share: 1 },
      ],
      range: null,
    });
    expect(dots.features.map((feature) => feature.properties?.colour)).toEqual([
      compareColoursOn('light')['line-0'],
      compareColoursOn('light')['line-3'],
    ]);
    expect(
      overlayDots('light', [], { dots: [{ colour: 'line-0', share: 0 }], range: null }).features
    ).toEqual([]);
  });
});

describe('the chosen passes side by side', () => {
  it('spreads the chosen passes 3 px apart about the line, so none hides another', () => {
    expect([0, 1, 2].map((at) => passOffset(at, 3))).toEqual([-3, 0, 3]);
    expect([0, 1].map((at) => passOffset(at, 2))).toEqual([-1.5, 1.5]);
    expect(passOffset(0, 1)).toBe(0);
  });

  it("offsets each chosen pass of a section's map by its place", () => {
    const spec = sectionDetailSpec('light', 'section-1', null, ['ride-a', 'ride-b', 'ride-c']);
    const chosen = spec.layers.find((layer) => layer.id === 'section-selected');
    expect((chosen?.paint as Record<string, unknown>)['line-offset']).toEqual([
      'match',
      ['get', 'activityId'],
      'ride-a',
      -3,
      'ride-b',
      0,
      'ride-c',
      3,
      0,
    ]);
  });

  it("offsets each compared attempt's track on a route's map by its place", () => {
    const spec = routeDetailSpec('light', 'route-1', [], null, null, ['ride-a', 'ride-b']);
    const offsets = ['ride-a', 'ride-b'].map(
      (id) =>
        (spec.layers.find((layer) => layer.id === `track-${id}`)?.paint as Record<string, unknown>)[
          'line-offset'
        ]
    );
    expect(offsets).toEqual([-1.5, 1.5]);
  });
});

describe("a name's footprint on the sections map", () => {
  const dormant = sectionDetailSpec('light', 'section-1', null, []);
  const line: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: LINE } },
    ],
  };

  it('draws the footprint as a line of its own above every other layer', () => {
    const drawn = withFootprint(dormant, 'light', line);
    expect(drawn.layers[drawn.layers.length - 1]!.id).toBe('name-footprint-core');
    expect(drawn.sources['name-footprint']).toBeDefined();
    expect(Object.keys(dormant.sources)).not.toContain('name-footprint');
  });

  it('draws nothing for no footprint', () => {
    expect(withFootprint(dormant, 'light', footprintLine(null))).toBe(dormant);
  });
});
