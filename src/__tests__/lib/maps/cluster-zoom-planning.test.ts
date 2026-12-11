/**
 * Tests for clusterZoom - pure logic that decides how to zoom into a cluster.
 * No React / MapLibre dependencies, so we test the math directly.
 */

import {
  computeLeafBounds,
  planClusterZoom,
  CLUSTER_ZOOM_CONSTANTS,
} from '@/features/maps/lib/clusterZoom';

function pointFeature(lng: number, lat: number, id: string): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: { id },
    geometry: { type: 'Point', coordinates: [lng, lat] },
  };
}

describe('computeLeafBounds', () => {
  vaultIt('returns null for empty feature list', () => {
    expect(computeLeafBounds([])).toBeNull();
  });

  vaultIt('returns null when no point features are present', () => {
    const features: GeoJSON.Feature[] = [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
    ];
    expect(computeLeafBounds(features)).toBeNull();
  });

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

  vaultIt('ignores non-finite coordinates', () => {
    const features = [
      pointFeature(10, 45, 'a'),
      pointFeature(NaN, Infinity, 'bad'),
      pointFeature(11, 46, 'b'),
    ];
    const bounds = computeLeafBounds(features);
    expect(bounds).toEqual({
      ne: [11, 46],
      sw: [10, 45],
      spanLng: 1,
      spanLat: 1,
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

  vaultIt('scales animation duration by leaf count with 20 as the large boundary', () => {
    // < 20 leaves → 300ms; >= 20 (boundary inclusive) → 600ms.
    const tiers: { count: number; durationMs: number }[] = [
      { count: 5, durationMs: 300 },
      { count: 20, durationMs: 600 },
      { count: 25, durationMs: 600 },
    ];
    for (const { count, durationMs } of tiers) {
      const features = Array.from({ length: count }, (_, i) =>
        pointFeature(10 + i * 0.1, 45 + i * 0.1, `a${i}`)
      );
      const plan = planClusterZoom(features, center);
      expect(plan.kind).toBe('fitBounds');
      if (plan.kind === 'fitBounds') {
        expect(plan.durationMs).toBe(durationMs);
      }
    }
  });

  // Was `stacked` with a leaf count of zero, which is not a thing that can be
  // stacked, and the handler dropped it: that is what made a cluster tap on the
  // global map do nothing at all.
  vaultIt('returns an expand plan when the leaves list is empty', () => {
    const plan = planClusterZoom([], center);
    expect(plan.kind).toBe('expand');
    if (plan.kind === 'expand') {
      expect(plan.center).toEqual(center);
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

  vaultIt('exposes the tuning constants so spec and impl stay aligned', () => {
    expect(CLUSTER_ZOOM_CONSTANTS.SMALL_CLUSTER_LEAF_COUNT).toBe(20);
    expect(CLUSTER_ZOOM_CONSTANTS.STACKED_LEAF_SPAN_DEG).toBeGreaterThan(0);
  });
});
