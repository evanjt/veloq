/**
 * Scenario: the map's opening camera frames the densest group of activities so
 * a library spanning two continents does not open on the ocean between them.
 * Finding that group compared every activity with every other, and re-ran on
 * every period, distance and sport chip tap.
 *
 * Expected behaviour: the same region, found without the pairwise pass. A
 * library inside one region is every activity and needs no search at all.
 */

import { densestClusterIndices, CLUSTER_RADIUS_DEG } from '@/features/maps/lib/densestCluster';
import type { LatLngShort } from '@/shared/geo/distance';

/** `count` centres scattered inside a tenth of a degree of one spot. */
function near(lat: number, lng: number, count: number): LatLngShort[] {
  return Array.from({ length: count }, (_, i) => ({
    lat: lat + (i % 10) * 0.01,
    lng: lng + (i % 7) * 0.01,
  }));
}

describe('the densest cluster', () => {
  it('is nothing at all for no activities', () => {
    expect(densestClusterIndices([])).toEqual([]);
  });

  it('is the single activity there is', () => {
    expect(densestClusterIndices([{ lat: 46.2, lng: 7.35 }])).toEqual([0]);
  });

  it('is every activity when the library sits inside one region', () => {
    const centres = near(46.2, 7.35, 400);
    expect(densestClusterIndices(centres)).toEqual(centres.map((_, i) => i));
  });

  it('is the populous continent, not the sparse one', () => {
    // 300 in the Alps, 4 in New Zealand.
    const centres = [...near(46.2, 7.35, 300), ...near(-45.0, 168.7, 4)];

    const cluster = densestClusterIndices(centres);

    expect(cluster).toHaveLength(300);
    expect(Math.max(...cluster)).toBeLessThan(300);
  });

  it('keeps a far-flung activity out of the frame', () => {
    const centres = [...near(46.2, 7.35, 60), { lat: 0, lng: 0 }];
    expect(densestClusterIndices(centres)).not.toContain(60);
  });

  it('puts every activity in the cluster when they straddle one cell edge', () => {
    // Cells are cut on whole multiples of the radius, so two points half a
    // degree apart can land in different cells. The ring is what covers that.
    const edge = CLUSTER_RADIUS_DEG * 23;
    const centres = [
      ...near(edge - 0.25, 7.35, 20),
      ...near(edge + 0.25, 7.35, 20),
      ...near(-45.0, 168.7, 2),
    ];
    const cluster = densestClusterIndices(centres);
    expect(cluster).toHaveLength(40);
  });
});
