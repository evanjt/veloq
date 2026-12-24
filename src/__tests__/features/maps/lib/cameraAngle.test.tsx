import { getSetting } from '@/shared/storage';
import {
  atTerrainPose,
  calculateTerrainCamera,
  calculateFlatCamera,
  isLikelyInterestingTerrain,
  terrainPoseRedrawOwed,
  resolveTerrain3D,
  SMART_3D_MIN_RELIEF_M,
  type TerrainCamera,
} from '@/features/maps/lib/cameraAngle';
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
      describe('edge cases', () => {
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
});

describe('terrainPoseRedrawOwed', () => {
  const stored = { bearing: 150, pitch: 30 };

  it('owes a redraw to a picture drawn at another angle than the stored one', () => {
    expect(terrainPoseRedrawOwed({ bearing: 96, pitch: 52 }, stored, 'sheet')).toBe(true);
  });

  it('owes one to a picture that recorded no angle', () => {
    expect(terrainPoseRedrawOwed(null, stored, 'sheet')).toBe(true);
  });

  it('owes none when the engine has stored no angle', () => {
    expect(terrainPoseRedrawOwed({ bearing: 96, pitch: 52 }, null, 'sheet')).toBe(false);
  });

  it('owes none to a picture at the stored angle, within a small tolerance', () => {
    expect(terrainPoseRedrawOwed({ bearing: 150.4, pitch: 29.6 }, stored, 'sheet')).toBe(false);
  });

  it('compares a bearing round the circle: the picture records -40 for a stored 320', () => {
    const turned = { bearing: 320, pitch: 40 };
    expect(terrainPoseRedrawOwed({ bearing: -40, pitch: 40 }, turned, 'sheet')).toBe(false);
    expect(terrainPoseRedrawOwed({ bearing: 320, pitch: 40 }, turned, 'sheet')).toBe(false);
    const across = { bearing: 182, pitch: 40 };
    expect(terrainPoseRedrawOwed({ bearing: -178, pitch: 40 }, across, 'sheet')).toBe(false);
    expect(terrainPoseRedrawOwed({ bearing: -35, pitch: 40 }, turned, 'sheet')).toBe(true);
  });

  it('leaves a picture drawn for another window class, so a fold never redraws it', () => {
    const drawn = { bearing: 96, pitch: 52, windowClass: 'panel' };
    expect(terrainPoseRedrawOwed(drawn, stored, 'sheet')).toBe(false);
    expect(terrainPoseRedrawOwed(drawn, stored, 'panel')).toBe(true);
  });
});
