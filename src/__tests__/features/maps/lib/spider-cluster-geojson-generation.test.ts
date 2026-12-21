/**
 * Tests for buildSpiderGeoJSON - pure GeoJSON generator for cluster fan-out.
 * No React / MapLibre / native dependencies, so we test the math directly.
 */

import { buildSpiderGeoJSON } from '@/features/maps/lib/buildSpiderGeoJSON';

function leaf(id: string): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: { activityId: id, foo: 'bar' },
    geometry: { type: 'Point', coordinates: [0, 0] },
  };
}

describe('buildSpiderGeoJSON', () => {
  it('produces one point and one line per leaf', () => {
    const leaves = [leaf('a'), leaf('b'), leaf('c')];
    const result = buildSpiderGeoJSON({ center: [10, 45], leaves }, 14);
    expect(result.points.features).toHaveLength(3);
    expect(result.lines.features).toHaveLength(3);
  });

  it('preserves leaf properties and adds isSpider: true', () => {
    const leaves = [leaf('a')];
    const result = buildSpiderGeoJSON({ center: [10, 45], leaves }, 14);
    expect(result.points.features[0].properties).toEqual({
      activityId: 'a',
      foo: 'bar',
      isSpider: true,
    });
  });
});
