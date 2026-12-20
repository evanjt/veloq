import { getSetting } from '@/shared/storage';
import {
  atTerrainPose,
  calculateTerrainCamera,
  calculateFlatCamera,
  isLikelyInterestingTerrain,
  resolveTerrain3D,
  SMART_3D_MIN_RELIEF_M,
  type TerrainCamera,
} from '@/features/maps/lib/cameraAngle';
import React from 'react';
import { render } from '@testing-library/react-native';
import { MapPreferencesProvider, useMapPreferences } from '@/features/settings';
import { MapsSection } from '@/features/settings/components/MapsSection';
import { MapPreferencesSlide } from '@/features/settings/components/whatsNew/MapPreferencesSlide';
import { SUPPORTED_LOCALES } from '@/i18n';
import { formatElevation } from '@/shared/format/format';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(async (key: string) => mockSettings.get(key) ?? null),
      setSetting: jest.fn(async (key: string, value: string) => {
        mockSettings.set(key, value);
      }),
      removeSetting: jest.fn(async (key: string) => {
        mockSettings.delete(key);
      }),
    }),
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => undefined),
      removeSetting: jest.fn(async () => undefined),
    }),
  ])
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        deleteTerrainPreviewsForActivity: jest.fn(async () => {}),
      }),
      () => jest.requireActual('@/features/maps/lib/storage/terrainPreviewCache'),
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () => require('@/__tests__/__shared__/veloqrsStub'),
    ],
    1
  )
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/app/useMetricSystem', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useMetricSystem',
    [
      () => jest.requireActual('@/shared/app/useMetricSystem'),
      () => ({
        useMetricSystem: () => mockIsMetric,
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/components/MapStylePreviewPicker', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/MapStylePreviewPicker',
    [
      () => jest.requireActual('@/features/settings/components/MapStylePreviewPicker'),
      () => ({
        MapStylePreviewPicker: () => null,
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, values?: unknown) =>
            typeof values === 'object' && values !== null && 'height' in values
              ? `[${key}|${String((values as { height: unknown }).height)}]`
              : `[${key}]`,
        }),
      }),
    ],
    1
  )
);

const KEY = '@terrain_camera_overrides';

const mockSettings = new Map<string, string>();

type Store = typeof import('@/features/maps/lib/storage/terrainCameraOverrides');

function camera(zoom: number): TerrainCamera {
  return { center: [8.5, 47.3], zoom, bearing: 30, pitch: 60 };
}

function freshStore(): Store {
  let store!: Store;
  jest.isolateModules(() => {
    store = require('@/features/maps/lib/storage/terrainCameraOverrides');
  });
  return store;
}

function stored(): Record<string, TerrainCamera> {
  return JSON.parse(mockSettings.get(KEY) ?? '{}');
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

let mockIsMetric = true;

function Gate({ children }: { children: React.ReactNode }) {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <>{children}</> : null;
}

function surface(node: React.ReactNode) {
  return render(
    <MapPreferencesProvider>
      <Gate>{node}</Gate>
    </MapPreferencesProvider>
  );
}

function track(relief: number) {
  const coordinates: [number, number][] = [];
  const altitude: number[] = [];
  for (let i = 0; i <= 20; i++) {
    coordinates.push([6.6 + i * 0.0001, 46.5 + i * 0.00005]);
    altitude.push(400 + relief * Math.min(1, Math.max(0, (i - 1) / 18)));
  }
  return { coordinates, altitude };
}

afterAll(settleVariants);

describe('cameraAngle', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app/useMetricSystem', 0);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 0);
    useVariant('react-i18next', 0);
  });

  describe('cameraAngle.overrideBeforeLoad', () => {
    /**
     * Scenario: the app cold-launches straight into an activity, so the screen
     * that used to load the saved 3D cameras never mounts, and the athlete saves
     * or clears a camera there.
     *
     * Expected behaviour: the store loads what is saved before it changes
     * anything, so the write keeps every other activity's camera rather than
     * persisting only the one in memory over all of them.
     */

    /** The store as a fresh launch sees it: nothing loaded yet. */

    beforeEach(() => {
      mockSettings.clear();
      mockSettings.set(KEY, JSON.stringify({ a1: camera(11), a2: camera(12) }));
    });

    describe('a camera written before the store was loaded', () => {
      it('saving one keeps every camera already stored', async () => {
        const store = freshStore();

        await store.setCameraOverride('a3', camera(13));
        await settle();

        expect(Object.keys(stored())).toEqual(['a1', 'a2', 'a3']);
        expect(store.getCameraOverride('a1')).toEqual(camera(11));
        expect(store.getCameraOverride('a3')).toEqual(camera(13));
      });

      it('clearing one keeps the others', async () => {
        const store = freshStore();

        await store.deleteCameraOverride('a1');
        await settle();

        expect(Object.keys(stored())).toEqual(['a2']);
        expect(store.getCameraOverride('a1')).toBeUndefined();
      });

      vaultIt('saving over a stored camera replaces it and moves it to the newest', async () => {
        const store = freshStore();

        await store.setCameraOverride('a1', camera(15));
        await settle();

        expect(stored()).toEqual({ a2: camera(12), a1: camera(15) });
        expect(Object.keys(stored())).toEqual(['a2', 'a1']);
      });

      it('a read that fails writes nothing over the stored cameras until a read succeeds', async () => {
        jest.mocked(getSetting).mockRejectedValueOnce(new Error('storage unreadable'));
        const store = freshStore();

        await store.setCameraOverride('a3', camera(13));
        await settle();

        expect(Object.keys(stored())).toEqual(['a1', 'a2']);

        await store.initCameraOverrides();
        await settle();

        expect(store.getCameraOverride('a1')).toEqual(camera(11));
        expect(Object.keys(stored())).toEqual(['a1', 'a2', 'a3']);
      });

      it('a load started by a reader and a write racing it agree', async () => {
        const store = freshStore();

        const unsubscribe = store.subscribeCameraOverrides(() => {});
        await store.setCameraOverride('a3', camera(13));
        await settle();
        unsubscribe();

        expect(Object.keys(stored())).toEqual(['a1', 'a2', 'a3']);
        expect(store.getCameraOverridesSnapshot().get('a2')).toEqual(camera(12));
      });

      it('a reader alone loads the saved cameras', async () => {
        const store = freshStore();

        const unsubscribe = store.subscribeCameraOverrides(() => {});
        await settle();
        unsubscribe();

        expect(store.getCameraOverride('a1')).toEqual(camera(11));
        expect(store.getCameraOverridesSnapshot().size).toBe(2);
      });

      it('a wipe during the load is not undone by it', async () => {
        const store = freshStore();

        const loading = store.initCameraOverrides();
        await store.forgetCameraOverrides();
        await loading;
        await store.setCameraOverride('a3', camera(13));
        await settle();

        expect(Object.keys(stored())).toEqual(['a3']);
        expect(store.getCameraOverride('a1')).toBeUndefined();
      });

      vaultIt('with nothing stored, the first save is the only camera', async () => {
        mockSettings.clear();
        const store = freshStore();

        await store.setCameraOverride('a3', camera(13));
        await settle();

        expect(Object.keys(stored())).toEqual(['a3']);
      });
    });

    describe('evicting the oldest saved camera', () => {
      it("drops that activity's previews, which were drawn with the camera it no longer has", async () => {
        let store!: Store;
        let previews!: { deleteTerrainPreviewsForActivity: jest.Mock };
        jest.isolateModules(() => {
          store = require('@/features/maps/lib/storage/terrainCameraOverrides');
          previews = require('@/features/maps/lib/storage/terrainPreviewCache');
        });
        previews.deleteTerrainPreviewsForActivity.mockClear();
        await store.initCameraOverrides();
        for (let i = 0; i < 98; i++) await store.setCameraOverride(`b${i}`, camera(20));
        await settle();
        expect(store.getCameraOverride('a1')).toEqual(camera(11));
        expect(previews.deleteTerrainPreviewsForActivity).not.toHaveBeenCalledWith('a1');

        await store.setCameraOverride('newest', camera(30));

        expect(store.getCameraOverride('a1')).toBeUndefined();
        expect(previews.deleteTerrainPreviewsForActivity).toHaveBeenCalledWith('a1');
      });
    });
  });

  describe('cameraAngle', () => {
    describe('calculateTerrainCamera', () => {
      // Helper: generate a straight line of coordinates
      function line(
        startLng: number,
        startLat: number,
        endLng: number,
        endLat: number,
        n = 20
      ): [number, number][] {
        const coords: [number, number][] = [];
        for (let i = 0; i < n; i++) {
          const t = i / (n - 1);
          coords.push([startLng + t * (endLng - startLng), startLat + t * (endLat - startLat)]);
        }
        return coords;
      }

      // Helper: make a loop (start ≈ end) around a center
      function loop(
        centerLng: number,
        centerLat: number,
        radius = 0.01,
        n = 40
      ): [number, number][] {
        const coords: [number, number][] = [];
        for (let i = 0; i <= n; i++) {
          const angle = (2 * Math.PI * i) / n;
          coords.push([centerLng + radius * Math.cos(angle), centerLat + radius * Math.sin(angle)]);
        }
        return coords;
      }

      describe('edge cases', () => {
        vaultIt('returns defaults for empty coordinates', () => {
          const result = calculateTerrainCamera([]);
          expect(result.camera).toEqual({ center: [0, 0], zoom: 10, bearing: 0, pitch: 60 });
          expect(result.hasInterestingTerrain).toBe(false);
        });

        vaultIt('handles all-NaN coordinates', () => {
          const result = calculateTerrainCamera([
            [NaN, NaN],
            [NaN, NaN],
          ]);
          expect(result.camera.center).toEqual([0, 0]);
          expect(result.hasInterestingTerrain).toBe(false);
        });

        it('handles single-point route', () => {
          // A single coordinate takes the early return
          const result = calculateTerrainCamera([[8.54, 47.37]]);
          expect(result.camera.center).toEqual([8.54, 47.37]);
          expect(result.camera.zoom).toBe(13);
          expect(result.hasInterestingTerrain).toBe(false);
        });

        it('handles two identical coordinates (zero span)', () => {
          // latSpan=0, lngSpan=0 hits the zero-span guard: latSpan < 0.0001 && lngSpan < 0.0001
          // which hardcodes zoom=14 to avoid log2(180 / 0) = Infinity
          const result = calculateTerrainCamera([
            [8.54, 47.37],
            [8.54, 47.37],
          ]);
          expect(result.camera.zoom).toBe(14);
          expect(Number.isFinite(result.camera.bearing)).toBe(true);
          expect(result.hasInterestingTerrain).toBe(false);
        });

        vaultIt('handles two identical coordinates with altitude', () => {
          // Same location but different altitudes - gradient magnitude is zero
          // because (lng - centerLng) and (lat - centerLat) are both 0
          const result = calculateTerrainCamera(
            [
              [8.54, 47.37],
              [8.54, 47.37],
            ],
            [100, 2000]
          );
          expect(result.camera.zoom).toBe(14);
          expect(Number.isFinite(result.camera.bearing)).toBe(true);
          // Gradient is zero so it falls back to perpendicular bearing
          expect(result.hasInterestingTerrain).toBe(false);
        });
      });

      describe('fallback (no altitude)', () => {
        vaultIt('uses perpendicular bearing when no altitude provided', () => {
          // West to east route (bearing ~90°), perpendicular = 180°
          const coords = line(10, 45, 11, 45);
          const result = calculateTerrainCamera(coords);
          expect(result.camera.pitch).toBe(60);
          // Route goes east (bearing ~90°), perpendicular is ~180°
          expect(result.camera.bearing).toBeCloseTo(180, 0);
          expect(result.hasInterestingTerrain).toBe(false);
        });
      });

      describe('flat route fallback (<30m range)', () => {
        vaultIt('falls back to perpendicular bearing when elevation range < 30m', () => {
          const coords = line(10, 45, 11, 45, 10);
          // 20m range - below threshold
          const altitude = Array.from({ length: 10 }, (_, i) => 100 + (i / 9) * 20);
          const result = calculateTerrainCamera(coords, altitude);
          expect(result.camera.pitch).toBe(60); // fallback pitch
          expect(result.hasInterestingTerrain).toBe(false);
        });
      });

      describe('elevation-aware camera', () => {
        vaultIt('points toward high terrain on a mountain climb', () => {
          // Route goes north (lat increases), altitude increases with latitude
          const coords = line(10, 45, 10, 45.03, 20);
          const altitude = Array.from({ length: 20 }, (_, i) => 500 + (i / 19) * 1500);
          // Range: 500m to 2000m (1500m range)
          const result = calculateTerrainCamera(coords, altitude);

          // High terrain is to the NORTH (high lat). Camera should look toward north.
          // Bearing toward high terrain ≈ 0° (north)
          // Accept within ±30° of north (0° or 360°)
          const b = result.camera.bearing;
          expect(b < 30 || b > 330).toBe(true);

          // Mountainous pitch
          expect(result.camera.pitch).toBe(52);
          expect(result.hasInterestingTerrain).toBe(true);
          expect(result.elevationRange).toBeCloseTo(1440, 6);
        });

        vaultIt('handles loop routes well (camera faces summit side)', () => {
          // Loop centered at (10, 45), with a summit on the north side
          const coords = loop(10, 45, 0.02, 40);
          const altitude = coords.map(([, lat]) => {
            // Higher altitude for points north of center
            return 500 + Math.max(0, (lat - 45) * 50000);
          });

          const result = calculateTerrainCamera(coords, altitude);
          // Should look toward north (where high terrain is)
          const b = result.camera.bearing;
          expect(b < 60 || b > 300).toBe(true);
          expect(result.camera.pitch).not.toBe(60); // Not fallback
          expect(result.hasInterestingTerrain).toBe(true);
        });
      });

      describe('bearing is measured on the ground, not in raw degrees', () => {
        const METRES_PER_DEG_LAT = 111320;

        // Straight track from (lng 10, lat 60) running eastM metres east and northM metres north,
        // with altitude rising linearly along it. Degrees of longitude are converted with cos(lat).
        function groundTrack(
          eastM: number,
          northM: number,
          startLat: number,
          n = 20
        ): { coords: [number, number][]; altitude: number[] } {
          const coords: [number, number][] = [];
          const altitude: number[] = [];
          const metresPerDegLng = METRES_PER_DEG_LAT * Math.cos((startLat * Math.PI) / 180);
          for (let i = 0; i < n; i++) {
            const t = i / (n - 1);
            coords.push([
              10 + (t * eastM) / metresPerDegLng,
              startLat + (t * northM) / METRES_PER_DEG_LAT,
            ]);
            altitude.push(500 + t * 400);
          }
          return { coords, altitude };
        }

        function angularError(bearing: number, target: number): number {
          return Math.abs(((bearing - target + 540) % 360) - 180);
        }

        vaultIt.each([-60, 0, 47, 60])(
          'a climb rising due north-east on the ground reads 45 degrees at latitude %d',
          (lat) => {
            const { coords, altitude } = groundTrack(2000, 2000, lat);
            const result = calculateTerrainCamera(coords, altitude);
            expect(result.hasInterestingTerrain).toBe(true);
            expect(angularError(result.camera.bearing, 45)).toBeLessThan(3);
          }
        );

        vaultIt(
          'a climb rising due north-west on the ground reads 315 degrees at latitude 60',
          () => {
            const { coords, altitude } = groundTrack(-2000, 2000, 60);
            const result = calculateTerrainCamera(coords, altitude);
            expect(angularError(result.camera.bearing, 315)).toBeLessThan(3);
          }
        );

        vaultIt(
          'the no-altitude fallback is perpendicular to the ground route direction at latitude 60',
          () => {
            // North-east route, so the perpendicular is south-east
            const { coords } = groundTrack(2000, 2000, 60);
            const result = calculateTerrainCamera(coords);
            expect(result.hasInterestingTerrain).toBe(false);
            expect(angularError(result.camera.bearing, 135)).toBeLessThan(3);
          }
        );
      });

      describe('center', () => {
        vaultIt('stays on the bounds midpoint when the high ground lies north', () => {
          // Route goes north, altitude increases to the north
          const coords = line(10, 45, 10, 45.03, 20);
          const altitude = Array.from({ length: 20 }, (_, i) => 500 + (i / 19) * 1500);

          const result = calculateTerrainCamera(coords, altitude);
          expect(result.hasInterestingTerrain).toBe(true);
          expect(result.camera.center[0]).toBeCloseTo(10, 6);
          expect(result.camera.center[1]).toBeCloseTo((45 + 45.03) / 2, 6);
        });
      });

      describe('adaptive pitch', () => {
        vaultIt('uses 62° pitch for moderate elevation (< 100m range)', () => {
          const coords = line(10, 45, 10.005, 45.005, 20);
          // 80m range - above flat threshold, below medium
          const altitude = Array.from({ length: 20 }, (_, i) => 200 + (i / 19) * 80);
          const result = calculateTerrainCamera(coords, altitude);
          expect(result.camera.pitch).toBe(62);
        });

        vaultIt('uses 52° pitch for mountainous terrain (> 400m range)', () => {
          const coords = line(10, 45, 10.005, 45.005, 20);
          const altitude = Array.from({ length: 20 }, (_, i) => 200 + (i / 19) * 1000);
          const result = calculateTerrainCamera(coords, altitude);
          expect(result.camera.pitch).toBe(52);
        });
      });

      describe('zoom', () => {
        vaultIt('is the fitted seed zoom whatever the elevation range', () => {
          const coords = line(10, 45, 10.005, 45.005, 20);
          const tall = calculateTerrainCamera(
            coords,
            Array.from({ length: 20 }, (_, i) => 200 + (i / 19) * 900)
          );
          const shallow = calculateTerrainCamera(
            coords,
            Array.from({ length: 20 }, (_, i) => 200 + (i / 19) * 90)
          );
          expect(tall.elevationRange).toBeCloseTo(864, 6);
          expect(shallow.elevationRange).toBeCloseTo(86.4, 6);
          expect(tall.camera.zoom).toBe(shallow.camera.zoom);
          expect(tall.camera.zoom).toBe(calculateFlatCamera(coords).zoom);
        });

        vaultIt('never goes below minimum zoom of 8', () => {
          // Very large route already at low zoom
          const coords = line(-10, 30, 20, 60, 20);
          const altitude = Array.from({ length: 20 }, (_, i) => 100 + (i / 19) * 3000);
          const result = calculateTerrainCamera(coords, altitude);
          expect(result.camera.zoom).toBeGreaterThanOrEqual(8);
        });
      });

      describe('bearing normalisation', () => {
        vaultIt('returns bearing in 0-360 range', () => {
          const coords = line(10, 45, 10.005, 45.005, 20);
          const altitude = Array.from({ length: 20 }, (_, i) => 200 + (i / 19) * 500);
          const result = calculateTerrainCamera(coords, altitude);
          expect(result.camera.bearing).toBeGreaterThanOrEqual(0);
          expect(result.camera.bearing).toBeLessThan(360);
        });
      });

      describe('robustness', () => {
        vaultIt('handles NaN values in altitude array', () => {
          const coords = line(10, 45, 10.01, 45.01, 10);
          const altitude = [500, NaN, 600, NaN, 800, 900, NaN, 1200, 1500, 2000];
          const result = calculateTerrainCamera(coords, altitude);
          // Should still work with valid points
          expect(result.camera.pitch).not.toBe(60); // elevation-aware
          expect(result.hasInterestingTerrain).toBe(true);
        });
      });
    });

    describe('isLikelyInterestingTerrain', () => {
      vaultIt('classifies terrain by gain and gain-per-km', () => {
        // [gain, distance, expected, why]
        const cases: [number, number, boolean, string][] = [
          [17, 4600, false, 'flat city walk'],
          [400, 12600, true, 'mountain route'],
          [25, 20000, false, 'high-altitude plateau, low gain/km'],
          [100, 10000, false, '10 m/km is under the 25 m/km floor'],
          [300, 10000, true, '30 m/km at any distance'],
          [15, 500, false, 'very low gain (<30m)'],
          [50, 800, true, 'short but steep'],
          [40, 50000, false, 'long flat, 0.8 m/km'],
        ];

        for (const [gain, distance, expected] of cases) {
          expect(isLikelyInterestingTerrain(gain, distance)).toBe(expected);
        }
      });

      vaultIt('handles invalid inputs gracefully', () => {
        expect(isLikelyInterestingTerrain(NaN, 1000)).toBe(false);
        expect(isLikelyInterestingTerrain(100, NaN)).toBe(true); // distance NaN but gain is fine
        expect(isLikelyInterestingTerrain(0, 0)).toBe(false);
      });
    });

    describe('calculateFlatCamera', () => {
      it('returns a top-down north-up camera centred on the route bounds', () => {
        const coords: [number, number][] = [
          [7.0, 46.0],
          [7.1, 46.05],
          [7.2, 46.1],
        ];
        const camera = calculateFlatCamera(coords);
        expect(camera.pitch).toBe(0);
        expect(camera.bearing).toBe(0);
        expect(camera.center[0]).toBeCloseTo(7.1, 6);
        expect(camera.center[1]).toBeCloseTo(46.05, 6);
        expect(camera.zoom).toBeGreaterThanOrEqual(8);
        expect(camera.zoom).toBeLessThanOrEqual(15);
      });

      vaultIt('matches the 3D camera zoom for the same route', () => {
        const coords: [number, number][] = [
          [7.0, 46.0],
          [7.05, 46.02],
          [7.1, 46.04],
        ];
        const flat = calculateFlatCamera(coords);
        const terrain = calculateTerrainCamera(coords);
        expect(flat.zoom).toBeCloseTo(terrain.camera.zoom, 6);
      });

      it('handles degenerate inputs', () => {
        expect(calculateFlatCamera([])).toEqual({ center: [0, 0], zoom: 10, bearing: 0, pitch: 0 });
        expect(calculateFlatCamera([[7.0, 46.0]])).toEqual({
          center: [7.0, 46.0],
          zoom: 13,
          bearing: 0,
          pitch: 0,
        });
        expect(
          calculateFlatCamera([
            [NaN, NaN],
            [NaN, NaN],
          ])
        ).toEqual({ center: [0, 0], zoom: 10, bearing: 0, pitch: 0 });
      });

      vaultIt('uses close zoom for a zero-span route', () => {
        const camera = calculateFlatCamera([
          [7.0, 46.0],
          [7.0, 46.0],
        ]);
        expect(camera.zoom).toBe(14);
        expect(camera.pitch).toBe(0);
      });
    });

    describe('resolveTerrain3D', () => {
      const coords: [number, number][] = Array.from({ length: 20 }, (_, i) => [
        8.5 + i * 0.002,
        47.4,
      ]);
      const ramp = (range: number) => coords.map((_, i) => (i / (coords.length - 1)) * range);
      const override = { center: [1, 2] as [number, number], zoom: 12, bearing: 10, pitch: 40 };

      it('shows 3D from the altitude relief when the gain prefilter would veto it', () => {
        // 100 m gain over 40 km is 2.5 m/km, under the prefilter, with a 60 m relief over 1 km
        const gain = 100;
        const distance = 40000;
        expect(isLikelyInterestingTerrain(gain, distance)).toBe(false);
        const short = Array.from({ length: 20 }, (_, i): [number, number] => [
          8.5,
          47.4 + i * 0.0005,
        ]);
        const v = resolveTerrain3D({
          mode: 'smart',
          coordinates: short,
          altitude: short.map((_, i) => (i / 19) * 60),
          gain,
          distance,
          override: null,
        });
        expect(v.show3D).toBe(true);
        expect(v.camera).not.toBeNull();
      });

      it('stays flat when the prefilter passes but the altitude range is under the floor', () => {
        const gain = 80;
        const distance = 2000;
        expect(isLikelyInterestingTerrain(gain, distance)).toBe(true);
        const v = resolveTerrain3D({
          mode: 'smart',
          coordinates: coords,
          altitude: ramp(25),
          gain,
          distance,
          override: null,
        });
        expect(v.show3D).toBe(false);
      });

      it('reports a saved override as pinned and a computed camera as not', () => {
        const base = { coordinates: coords, altitude: ramp(300), gain: 300, distance: 10000 };
        for (const mode of ['smart', 'always'] as const) {
          expect(resolveTerrain3D({ ...base, mode, override }).pinned).toBe(true);
          const computed = resolveTerrain3D({ ...base, mode, override: null });
          expect(computed.camera).not.toBeNull();
          expect(computed.pinned).toBe(false);
        }
      });

      it('a flat verdict is never pinned, even with a camera saved for the activity', () => {
        const base = { coordinates: coords, altitude: ramp(300), gain: 300, distance: 10000 };
        const flat = resolveTerrain3D({ ...base, mode: 'off', override });
        expect(flat.show3D).toBe(false);
        expect(flat.camera).toBeNull();
        expect(flat.pinned).toBe(false);
      });

      it('a saved camera override gives 3D even when the prefilter fails', () => {
        const v = resolveTerrain3D({
          mode: 'smart',
          coordinates: coords,
          altitude: ramp(5),
          gain: 2,
          distance: 40000,
          override,
        });
        expect(v.show3D).toBe(true);
        expect(v.camera).toEqual(override);
      });

      it('with no altitude the prefilter decides', () => {
        const base = {
          mode: 'smart' as const,
          coordinates: coords,
          altitude: undefined,
          override: null,
        };
        expect(resolveTerrain3D({ ...base, gain: 300, distance: 10000 }).show3D).toBe(true);
        expect(resolveTerrain3D({ ...base, gain: 100, distance: 10000 }).show3D).toBe(false);
        expect(resolveTerrain3D({ ...base, gain: 10, distance: 20000 }).show3D).toBe(false);
        expect(resolveTerrain3D({ ...base, gain: 300, distance: 10000, altitude: [] }).show3D).toBe(
          true
        );
      });

      describe('the angle the engine stored for the activity', () => {
        const base = {
          mode: 'smart' as const,
          coordinates: coords,
          altitude: ramp(300),
          gain: 300,
          distance: 10000,
        };
        const pose = { bearing: 150, pitch: 30 };

        it('turns and tilts a computed camera to it, keeping the centre and zoom', () => {
          const verdict = resolveTerrain3D({ ...base, override: null });
          const posed = atTerrainPose(verdict, pose);

          expect(verdict.camera).not.toBeNull();
          expect(posed.camera).toEqual({ ...verdict.camera, bearing: 150, pitch: 30 });
          expect(posed.show3D).toBe(true);
          expect(posed.pinned).toBe(false);
        });

        it('never re-poses a saved camera', () => {
          const verdict = resolveTerrain3D({ ...base, override });

          expect(atTerrainPose(verdict, pose)).toEqual(verdict);
        });

        it('leaves a flat verdict flat', () => {
          const verdict = resolveTerrain3D({ ...base, mode: 'off', override: null });

          expect(atTerrainPose(verdict, pose)).toEqual(verdict);
        });

        it('keeps the computed camera when the engine has no angle to give', () => {
          const verdict = resolveTerrain3D({ ...base, override: null });

          expect(atTerrainPose(verdict, null)).toEqual(verdict);
        });
      });

      describe('relief against the extent of the route', () => {
        /** A straight north-south route of the given ground length, altitude climbing end to end. */
        function route(lengthM: number, reliefM: number, mutate?: (alt: number[]) => void) {
          const n = 50;
          const coordinates = Array.from({ length: n }, (_, i): [number, number] => [
            8.5,
            47.4 + ((i / (n - 1)) * lengthM) / 111320,
          ]);
          const altitude = coordinates.map((_, i) => (i / (n - 1)) * reliefM);
          mutate?.(altitude);
          return { coordinates, altitude };
        }
        const smart = (r: { coordinates: [number, number][]; altitude: number[] }) =>
          resolveTerrain3D({ mode: 'smart', ...r, gain: 0, distance: 0, override: null }).show3D;

        it.each([
          [47, 2300, false, '47 m over 2.3 km is a ratio of .020'],
          [260, 4900, true, 'relief of .053 of the extent'],
          [431, 10900, false, '.039 is under the cut'],
          [20, 100, false, 'under the 30 m floor whatever the ratio'],
          [600, 5000, true, 'a mountain'],
        ])('%s m over %s m: 3D is %s (%s)', (relief, length, expected) => {
          expect(smart(route(length, relief))).toBe(expected);
        });

        it('one spiked sample does not flip a flat route', () => {
          const r = route(4000, 15, (alt) => {
            alt[10] += 200;
          });
          expect(smart(r)).toBe(false);
        });

        it('a route of 260 m raw range whose percentile relief is 32 m over 4.5 km stays flat', () => {
          const r = route(4500, 32, (alt) => {
            alt[3] -= 114;
            alt[40] += 114;
          });
          expect(smart(r)).toBe(false);
        });

        it('always draws 3D on a flat route', () => {
          const r = route(2300, 47);
          const v = resolveTerrain3D({
            mode: 'always',
            ...r,
            gain: 0,
            distance: 0,
            override: null,
          });
          expect(v.show3D).toBe(true);
        });
      });

      it('without altitude the gain per kilometre applies at any distance', () => {
        const base = {
          mode: 'smart' as const,
          coordinates: [],
          altitude: undefined,
          override: null,
        };
        expect(resolveTerrain3D({ ...base, gain: 100, distance: 10000 }).show3D).toBe(false);
        expect(resolveTerrain3D({ ...base, gain: 300, distance: 10000 }).show3D).toBe(true);
        expect(resolveTerrain3D({ ...base, gain: 40, distance: 1000 }).show3D).toBe(true);
        expect(resolveTerrain3D({ ...base, gain: 40, distance: 800 }).show3D).toBe(true);
        expect(resolveTerrain3D({ ...base, gain: 40, distance: 2000 }).show3D).toBe(false);
      });

      it('off is flat and always is 3D, whatever the data says', () => {
        const base = {
          coordinates: coords,
          altitude: ramp(1),
          gain: 0,
          distance: 1000,
          override: null,
        };
        expect(resolveTerrain3D({ ...base, mode: 'off' }).show3D).toBe(false);
        expect(resolveTerrain3D({ ...base, mode: 'always' }).show3D).toBe(true);
      });

      it('has no camera before the track is loaded', () => {
        const v = resolveTerrain3D({
          mode: 'always',
          coordinates: [],
          altitude: undefined,
          gain: 100,
          distance: 10000,
          override: null,
        });
        expect(v.camera).toBeNull();
      });
    });
  });
});

describe('smart3DHint', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
    useVariant('veloqrs', 1);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/app/useMetricSystem', 1);
    useVariant('@/features/settings/components/MapStylePreviewPicker', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: an athlete meets the 3D terrain choice on the map tour slide or
   * in the Maps settings and has to guess what Smart does.
   *
   * Expected behaviour: both surfaces say, in the athlete's units, that Smart
   * draws feed cards and activity maps in 3D on its own once the route spans the
   * height the rule itself tests, so the copy and the rule cannot drift apart.
   */

  /** A straight track whose altitude climbs `relief` metres end to end. */

  describe('the smart 3D threshold', () => {
    it('turns 3D on at the quoted height and leaves it off just below', () => {
      const at = track(SMART_3D_MIN_RELIEF_M);
      const below = track(SMART_3D_MIN_RELIEF_M - 1);
      const base = { mode: 'smart' as const, gain: 0, distance: 200, override: null };

      expect(resolveTerrain3D({ ...base, ...at }).show3D).toBe(true);
      expect(resolveTerrain3D({ ...base, ...below }).show3D).toBe(false);
    });

    it('asks the same gain of an activity whose altitude has not loaded', () => {
      const base = { mode: 'smart' as const, coordinates: [], altitude: undefined, override: null };

      expect(
        resolveTerrain3D({ ...base, gain: SMART_3D_MIN_RELIEF_M, distance: 1000 }).show3D
      ).toBe(true);
      expect(
        resolveTerrain3D({ ...base, gain: SMART_3D_MIN_RELIEF_M - 1, distance: 1000 }).show3D
      ).toBe(false);
    });
  });

  describe.each([
    ['metric', true],
    ['imperial', false],
  ])('the smart 3D hint in %s units', (_units, isMetric) => {
    beforeEach(() => {
      mockIsMetric = isMetric;
    });

    const expected = () =>
      `[settings.terrain3DSmartHint|${formatElevation(SMART_3D_MIN_RELIEF_M, isMetric)}]`;

    vaultIt('is drawn in the Maps settings', async () => {
      const tree = await surface(<MapsSection />);
      expect(await tree.findByText(expected())).toBeTruthy();
    });

    vaultIt('is drawn on the map tour slide', async () => {
      const tree = await surface(<MapPreferencesSlide />);
      expect(await tree.findByText(expected())).toBeTruthy();
    });
  });

  describe('the smart 3D hint string', () => {
    vaultIt.each(SUPPORTED_LOCALES.map((l) => [l]))(
      'exists in %s and takes the height and the proportion',
      (locale) => {
        const settings = (
          resolvedLocale(locale) as unknown as Record<string, Record<string, string>>
        ).settings;
        expect(settings.terrain3DSmartHint).toContain('{{height}}');
        expect(settings.terrain3DSmartHint).toContain('{{parts}}');
      }
    );
  });
});
