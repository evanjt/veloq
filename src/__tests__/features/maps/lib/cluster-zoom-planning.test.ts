/**
 * Tests for clusterZoom - pure logic that decides how to zoom into a cluster.
 * No React / MapLibre dependencies, so we test the math directly.
 */

import { computeLeafBounds, planClusterZoom } from '@/features/maps/lib/clusterZoom';

function pointFeature(lng: number, lat: number, id: string): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: { id },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

describe('computeLeafBounds', () => {
  it('computes correct bounds for a single point', () => {
    const bounds = computeLeafBounds([pointFeature(10, 45, 'a')]);
    expect(bounds).toEqual({
      ne: [10, 45],
      sw: [10, 45],
      spanLng: 0,
      spanLat: 0,
    });
  });

  it('computes correct bounds for multiple points', () => {
    const features = [
      pointFeature(10, 45, 'a'),
      pointFeature(11, 46, 'b'),
      pointFeature(9, 44, 'c'),
    ];
    const bounds = computeLeafBounds(features);
    expect(bounds).toEqual({
      ne: [11, 46],
      sw: [9, 44],
      spanLng: 2,
      spanLat: 2,
    });
  });
});

describe('planClusterZoom', () => {
  const center: [number, number] = [10, 45];

  it('returns stacked plan when leaves are all at the same point', () => {
    const features = [
      pointFeature(10, 45, 'a'),
      pointFeature(10, 45, 'b'),
      pointFeature(10, 45, 'c'),
    ];
    const plan = planClusterZoom(features, center);
    expect(plan.kind).toBe('stacked');
    if (plan.kind === 'stacked') {
      expect(plan.center).toEqual(center);
      expect(plan.leafCount).toBe(3);
    }
  });

  it('returns stacked plan when leaves are within the stacked epsilon', () => {
    // Spread of 0.0001° in both axes is below STACKED_LEAF_SPAN_DEG (0.0002).
    const features = [pointFeature(10, 45, 'a'), pointFeature(10.0001, 45.0001, 'b')];
    const plan = planClusterZoom(features, center);
    expect(plan.kind).toBe('stacked');
  });

  it('returns fitBounds plan for spatially spread leaves', () => {
    const features = [
      pointFeature(10, 45, 'a'),
      pointFeature(10.5, 45.5, 'b'),
      pointFeature(9.8, 44.9, 'c'),
    ];
    const plan = planClusterZoom(features, center);
    expect(plan.kind).toBe('fitBounds');
    if (plan.kind === 'fitBounds') {
      expect(plan.bounds.ne).toEqual([10.5, 45.5]);
      expect(plan.bounds.sw).toEqual([9.8, 44.9]);
      expect(plan.leafCount).toBe(3);
    }
  });

  // Scenario: 500 points in the cluster, the first 100 returned all stacked.
  // Expected behaviour: the leaves are a partial view, so the plan asks the map
  // where the cluster splits rather than fanning out or framing part of it.
  it('returns an expand plan when fewer leaves came back than the cluster holds', () => {
    const stacked = Array.from({ length: 100 }, (_, i) => pointFeature(10, 45, `s${i}`));
    expect(planClusterZoom(stacked, center, 500).kind).toBe('expand');
    const spread = [pointFeature(10, 45, 'a'), pointFeature(10.1, 45.1, 'b')];
    expect(planClusterZoom(spread, center, 500).kind).toBe('expand');
  });

  it('plans from the leaves when they are the whole cluster', () => {
    const stacked = [pointFeature(10, 45, 'a'), pointFeature(10, 45, 'b')];
    expect(planClusterZoom(stacked, center, 2).kind).toBe('stacked');
  });
});
