import { haversineDistance, polylineDistance } from '@/shared/geo/distance';
import { metresBetween } from '../../../web/connect/sectionBounds';
import type { LatLngShort } from '@/shared/geo/distance';

const FIXTURES: [number, number, number, number, number][] = [
  [46.2044, 6.1432, 46.5197, 6.6323, 51_359.28], // Geneva to Lausanne
  [46.2276, 7.3597, 46.2276, 7.3597, 0], // identical points
  [-37.8136, 144.9631, -33.8688, 151.2093, 713_428.47], // Melbourne to Sydney
  [0, 0, 0, 1, 111_195.08], // one degree of longitude at the equator
  [0, 0, 1, 0, 111_195.08], // one degree of latitude
];

const LAUSANNE: LatLngShort = { lat: 46.5197, lng: 6.6323 };

const MONTREUX: LatLngShort = { lat: 46.4312, lng: 6.9107 };

const VEVEY: LatLngShort = { lat: 46.4628, lng: 6.8419 };

/**
 * Scenario: distance is computed in both languages. Rust uses the geo crate's
 * Haversine over MEAN_EARTH_RADIUS, TypeScript uses shared/geo/distance.ts.
 *
 * Expected behaviour: both agree. The fixtures below are shared with the Rust
 * test of the same name in veloqrs/src/persistence/mod.rs, so a change to
 * either radius or formula fails on both sides rather than drifting silently.
 */

// [lat1, lng1, lat2, lng2, expected metres]

describe('haversine parity with the Rust engine', () => {
  it.each(FIXTURES)('(%p, %p) to (%p, %p) is %p m', (lat1, lng1, lat2, lng2, expected) => {
    const actual = haversineDistance(lat1, lng1, lat2, lng2);
    // 0.01% tolerance: same formula and radius, so only float ordering differs.
    expect(actual).toBeCloseTo(expected, expected > 1000 ? -1 : 5);
  });

  it('uses the IUGG mean radius that the geo crate uses', () => {
    // Half a great circle. 20,015,114.44 m over the mean radius, not 20,015,086.80
    // over the 6,371,000 radius the hand-rolled copies used.
    expect(haversineDistance(0, 0, 0, 180)).toBeCloseTo(20_015_114.44, 0);
  });

  vaultIt('accepts both call forms identically', () => {
    const asPoints = haversineDistance(
      { lat: 46.2044, lng: 6.1432 },
      { lat: 46.5197, lng: 6.6323 }
    );
    const asScalars = haversineDistance(46.2044, 6.1432, 46.5197, 6.6323);
    expect(asPoints).toBe(asScalars);
  });
});

describe('oneHaversineOwner', () => {
  /**
   * Scenario: the TypeScript side is meant to have one haversine, `distance.ts`,
   * so a distance agrees whichever caller computed it and agrees with the engine
   * across the FFI.
   *
   * Expected behaviour: a polyline's length is the sum of its legs as
   * `haversineDistance` measures them, to the metre, with no second earth radius
   * anywhere in the calculation.
   */

  describe('polylineDistance', () => {
    it('sums its legs exactly as haversineDistance measures them', () => {
      const legs = haversineDistance(LAUSANNE, VEVEY) + haversineDistance(VEVEY, MONTREUX);

      expect(polylineDistance([LAUSANNE, VEVEY, MONTREUX])).toBeCloseTo(legs, 9);
    });

    it('uses the IUGG radius the engine uses, not a rounded 6371 km', () => {
      // A rounded 6_371_000 m radius is short by a factor of 1 - 8.8/6371008.8,
      // which over this ~24 km leg is about 33 mm. Asserting to the millimetre is
      // what catches a second radius; a metre tolerance would not.
      const rounded = 6_371_000;
      const iugg = 6_371_008.8;
      const measured = polylineDistance([LAUSANNE, MONTREUX]);

      expect(measured).toBeCloseTo(haversineDistance(LAUSANNE, MONTREUX), 9);
      expect(measured).toBeGreaterThan((haversineDistance(LAUSANNE, MONTREUX) * rounded) / iugg);
    });

    vaultIt('is zero for fewer than two points', () => {
      expect(polylineDistance([])).toBe(0);
      expect(polylineDistance([LAUSANNE])).toBe(0);
    });

    vaultIt('is zero for a repeated point, and does not go negative', () => {
      expect(polylineDistance([LAUSANNE, LAUSANNE, LAUSANNE])).toBe(0);
    });

    vaultIt('is order independent for a there-and-back leg', () => {
      const there = polylineDistance([LAUSANNE, MONTREUX]);
      const back = polylineDistance([MONTREUX, LAUSANNE]);

      expect(there).toBeCloseTo(back, 9);
    });
  });

  describe('the web section editor', () => {
    it('measures a leg exactly as haversineDistance does', () => {
      const leg = metresBetween([LAUSANNE.lng, LAUSANNE.lat], [MONTREUX.lng, MONTREUX.lat]);

      expect(leg).toBeCloseTo(haversineDistance(LAUSANNE, MONTREUX), 6);
    });
  });
});
