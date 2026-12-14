import {
  boundsOfLngLat,
  emptyGrowingLngLat,
  growLngLat,
  lngLatFromFlat,
  lngLatFromLatLng,
  pointsBetweenSourceIndices,
  EMPTY_FEATURE_COLLECTION,
} from '@/features/maps/lib/coordinates';
import { renderHook } from '@testing-library/react-native';
import { useSectionMapLayers } from '@/features/routes/components/useSectionMapLayers';
import { useSectionCreation } from '@/features/maps/hooks/useSectionCreation';
import { useMapLayers } from '@/features/maps/hooks/useMapLayers';
import { buildFullscreenSectionSources } from '@/features/maps/lib/activityMapLayerSpecs';
import type { FrequentSection } from '@/types';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides({
          decodeCoords: () => [],
        }),
    ],
    1
  )
);

type Tuple = [number, number];

function countedTrack(n: number): { track: Tuple[]; reads: () => number } {
  let reads = 0;
  const track = Array.from({ length: n }, (_, i) => {
    const point: Tuple = [46.2 + i * 0.001, 7.3];
    return new Proxy(point, {
      get(target, key, receiver) {
        if (key === '0') reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
  });
  return { track, reads: () => reads };
}

const section = {
  id: 's1',
  name: 'Church Hill',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  visitCount: 4,
} as unknown as FrequentSection;

const track = [
  { latitude: -33.87, longitude: 151.2 },
  { latitude: -33.871, longitude: 151.201 },
  { latitude: -33.872, longitude: 151.202 },
];

afterAll(settleVariants);

describe('coordinates', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
  });

  /**
   * Scenario: a track carries a dropped fix, a NaN or an infinite coordinate.
   * Expected behaviour: the box of the remaining points is returned, so a bad
   * fix never turns the whole box into NaN.
   */

  describe('boundsOfLngLat', () => {
    it('skips points that are not finite', () => {
      const box = boundsOfLngLat([
        [6, 46],
        [Number.NaN, 47],
        [8, Number.POSITIVE_INFINITY],
        [7, 45],
      ]);

      expect(box).toEqual({ sw: [6, 45], ne: [7, 46] });
    });

    vaultIt('is null when no point is finite, and when there are none', () => {
      expect(boundsOfLngLat([[Number.NaN, 1]])).toBeNull();
      expect(boundsOfLngLat([])).toBeNull();
    });
  });

  describe('lngLatFromLatLng', () => {
    it('flips each point to [lng, lat] and drops one holding a NaN or an Infinity', () => {
      expect(
        lngLatFromLatLng([
          { latitude: 46, longitude: 7 },
          { latitude: Number.NaN, longitude: 7.1 },
          { latitude: 46.2, longitude: Number.POSITIVE_INFINITY },
          { latitude: 46.3, longitude: 7.3 },
        ])
      ).toEqual([
        [7, 46],
        [7.3, 46.3],
      ]);
    });

    it('is empty for no points', () => {
      expect(lngLatFromLatLng([])).toEqual([]);
    });
  });

  describe('lngLatFromFlat', () => {
    it('reads lat then lng pairs and drops a pair holding a NaN or an Infinity', () => {
      const flat = new Float64Array([
        46,
        7,
        Number.NaN,
        7.1,
        46.2,
        Number.POSITIVE_INFINITY,
        46.3,
        7.3,
      ]);

      expect(lngLatFromFlat(flat)).toEqual([
        [7, 46],
        [7.3, 46.3],
      ]);
    });

    vaultIt('is empty for an empty buffer and ignores a trailing value with no partner', () => {
      expect(lngLatFromFlat(new Float64Array([]))).toEqual([]);
      expect(lngLatFromFlat(new Float64Array([46, 7, 46.1]))).toEqual([[7, 46]]);
    });
  });

  /**
   * Scenario: a five-hour ride at 1 Hz reaches 18,000 points, and the live map
   * flipped every one of them from `[lat, lng]` to `[lng, lat]` on every fix,
   * which is quadratic over the ride.
   * Expected behaviour: each recorded point is flipped once, into the same line
   * a whole flip would give.
   */

  /** A track whose points count how often their latitude is read. */

  describe('growLngLat', () => {
    it('flips each point once however many fixes arrive', () => {
      const { track, reads } = countedTrack(500);
      const growth = emptyGrowingLngLat();
      for (let length = 1; length <= track.length; length++) growLngLat(growth, track, length);

      expect(reads()).toBe(500);
      expect(growth.points).toHaveLength(500);
      expect(growth.points[0]).toEqual([7.3, 46.2]);
      expect(growth.points[499]).toEqual([7.3, 46.2 + 499 * 0.001]);
    });

    it('keeps the points array as it grows, so a patch can send only the tail', () => {
      const { track } = countedTrack(10);
      const growth = emptyGrowingLngLat();
      const first = growLngLat(growth, track, 5);
      const second = growLngLat(growth, track, 10);

      expect(second).toBe(first);
      expect(second).toHaveLength(10);
    });

    it('drops points that are not finite, as the whole flip does', () => {
      const track: Tuple[] = [
        [46.2, 7.3],
        [NaN, 7.31],
        [46.22, 7.32],
      ];
      const growth = emptyGrowingLngLat();
      growLngLat(growth, track, 2);
      growLngLat(growth, track, 3);

      expect(growth.points).toEqual([
        [7.3, 46.2],
        [7.32, 46.22],
      ]);
    });

    it('starts again when the track shrinks or a new track replaces it', () => {
      const { track } = countedTrack(10);
      const growth = emptyGrowingLngLat();
      const before = growLngLat(growth, track, 10);

      const shorter = growLngLat(growth, track, 4);
      expect(shorter).not.toBe(before);
      expect(shorter).toHaveLength(4);
      expect(shorter[3]).toEqual([7.3, 46.2 + 3 * 0.001]);

      const other: Tuple[] = [
        [47, 8],
        [47.1, 8.1],
      ];
      expect(growLngLat(growth, other, 2)).toEqual([
        [8, 47],
        [8.1, 47.1],
      ]);
    });

    it('leaves out samples with no position and records where each kept point came from', () => {
      const track: Tuple[] = [
        [0, 0],
        [46.2, 7.3],
        [0, 0],
        [46.21, 7.31],
        [46.22, 7.32],
      ];
      const growth = emptyGrowingLngLat();
      growLngLat(growth, track, 2);
      growLngLat(growth, track, 5);

      expect(growth.points).toEqual([
        [7.3, 46.2],
        [7.31, 46.21],
        [7.32, 46.22],
      ]);
      expect(growth.indices).toEqual([1, 3, 4]);
    });

    it('reads a trim range in track indices when placeholders sit before it', () => {
      const track: Tuple[] = [
        [0, 0],
        [46.2, 7.3],
        [0, 0],
        [46.21, 7.31],
        [46.22, 7.32],
      ];
      const growth = emptyGrowingLngLat();
      growLngLat(growth, track, 5);

      expect(pointsBetweenSourceIndices(growth, 3, 4)).toEqual([
        [7.31, 46.21],
        [7.32, 46.22],
      ]);
      expect(pointsBetweenSourceIndices(growth, 0, 1)).toEqual([[7.3, 46.2]]);
      expect(pointsBetweenSourceIndices(growth, 2, 2)).toEqual([]);
    });
  });
});

vaultDescribe('emptyFeatureCollection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
  });

  /**
   * Scenario: an idle map source has nothing to draw.
   * Expected behaviour: every surface hands the map the one shared empty
   * collection. The surface patcher compares sources by identity, so a second
   * empty object is a source it cannot skip and sends again for nothing.
   */

  it('hands the shared empty collection to every idle section source', async () => {
    const { result } = await renderHook(() => useSectionMapLayers({ section, displayPoints: [] }));

    expect(result.current.allTracesFeatureCollection).toBe(EMPTY_FEATURE_COLLECTION);
    expect(result.current.hasAllTraces).toBe(false);
  });

  it('hands the shared empty collection to the section creation line while idle', async () => {
    const { result, rerender } = await renderHook(
      ({ creationMode }: { creationMode: boolean }) =>
        useSectionCreation({
          creationMode,
          externalCreationState: undefined,
          validCoordinates: track,
        }),
      { initialProps: { creationMode: false } }
    );
    expect(result.current.sectionGeoJSON).toBe(EMPTY_FEATURE_COLLECTION);

    await rerender({ creationMode: true });
    expect(result.current.sectionGeoJSON).toBe(EMPTY_FEATURE_COLLECTION);
  });

  it('hands the shared empty collection to the fullscreen overlay when none is passed', () => {
    const sources = buildFullscreenSectionSources(
      EMPTY_FEATURE_COLLECTION,
      EMPTY_FEATURE_COLLECTION
    );
    expect(sources.overlay).toEqual({ kind: 'geojson', data: EMPTY_FEATURE_COLLECTION });
    expect((sources.overlay as { data: unknown }).data).toBe(EMPTY_FEATURE_COLLECTION);
  });

  it('draws no portions when the activity has no section overlays', async () => {
    for (const sectionOverlays of [null, []]) {
      const { result } = await renderHook(() =>
        useMapLayers({
          validCoordinates: track,
          coordinates: track,
          sectionOverlays,
          mapStyle: 'light',
        })
      );
      expect(result.current.consolidatedPortionsGeoJSON).toBe(EMPTY_FEATURE_COLLECTION);
    }
  });
});
