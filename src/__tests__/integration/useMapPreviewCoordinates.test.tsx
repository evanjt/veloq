import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  useMapPreviewCoordinates,
  useMutatedPreviewTracks,
  useStoredPreviewTracks,
} from '@/features/activity/hooks/useMapPreviewCoordinates';
import { getEngine } from '@/shared/native/engine';
import { decodeCoords } from 'veloqrs';
import { deleteTerrainPreviewsForActivity } from '@/features/maps';
import { buildPreviewTracks } from '@/features/home/hooks/useStartupData';
import { queryKeys } from '@/shared/query/queryKeys';
import type { LatLng } from '@/shared/geo/polyline';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { useSyncDateRange } from '@/shared/app/SyncDateRangeStore';
import { requestStreams } from '@/features/activity/lib/engineStreams';
import * as Location from 'expo-location';
import { useMapCamera } from '@/features/maps/hooks/useMapCamera';
import { useMapLayers } from '@/features/maps/hooks/useMapLayers';
import type { SectionOverlay } from '@/features/maps/components/ActivityMapView';
import { gradeStepColour } from '@/features/maps/lib/gradientLineColor';
import { streamsFromArrays, type StreamArrays } from '@/features/activity/lib/streams';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        activities: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).activities,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/shared/native/useEngineReady', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useEngineReady', [
    () => ({
      useEngineReady: () => true,
    }),
    () => jest.requireActual('@/shared/native/useEngineReady'),
  ])
);

jest.mock('@/features/maps', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/maps', [
    () => ({
      mapDataLicenceEntries: jest.requireActual('@/features/maps/lib/mapSourceCredits')
        .mapDataLicenceEntries,
      deleteTerrainPreviewsForActivity: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/features/maps'),
  ])
);

jest.mock('@/features/activity/lib/engineStreams', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/lib/engineStreams',
    [
      () => jest.requireActual('@/features/activity/lib/engineStreams'),
      () => ({
        ...jest.requireActual('@/features/activity/lib/engineStreams'),
        readStreams: jest.fn(() => null),
        requestStreams: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('expo-location', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-location',
    [
      () => jest.requireActual('expo-location'),
      () => ({
        ...jest.requireActual('expo-location'),
        getForegroundPermissionsAsync: jest
          .fn()
          .mockResolvedValue({ status: 'undetermined', canAskAgain: true }),
        requestForegroundPermissionsAsync: jest.fn(),
        getCurrentPositionAsync: jest.fn(),
        Accuracy: { Balanced: 3 },
      }),
    ],
    1
  )
);

const listeners = new Map<string, Set<(payload?: { activityIds: string[] }) => void>>();

const engine = {
  getPreviewTrack: jest.fn(() => ({ encodedCoords: 'xx' })),
  subscribe: jest.fn((event: string, cb: (payload?: { activityIds: string[] }) => void) => {
    const set = listeners.get(event) ?? new Set<typeof cb>();
    listeners.set(event, set);
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  }),
};

function announceMutated(activityIds: string[]) {
  listeners.get('gpsTracksMutated')?.forEach((cb) => cb({ activityIds }));
}

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const mockDecode = decodeCoords as jest.MockedFunction<typeof decodeCoords>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function useCard(activityId: string) {
  useMutatedPreviewTracks();
  return useMapPreviewCoordinates(activityId, true, undefined);
}

type Payload = { activityIds?: string[]; activityId?: string };

const listenersStoredPreviewTrackFillsTheCard = new Map<string, Set<(payload?: Payload) => void>>();

const engineStoredPreviewTrackFillsTheCard = {
  getPreviewTrack: jest.fn(() => ({ encodedCoords: 'xx' })),
  getActivityStreams: jest.fn(() => null),
  syncActivityStreams: jest.fn(),
  subscribe: jest.fn((event: string, cb: (payload?: Payload) => void) => {
    const set = listenersStoredPreviewTrackFillsTheCard.get(event) ?? new Set<typeof cb>();
    listenersStoredPreviewTrackFillsTheCard.set(event, set);
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  }),
};

function announceStored(activityId: string) {
  listenersStoredPreviewTrackFillsTheCard
    .get('gpsTrackStored')
    ?.forEach((cb) => cb({ activityId }));
}

function useCardStoredPreviewTrackFillsTheCard(
  activityId: string,
  startupTrack?: undefined | { points: LatLng[] }
) {
  useMutatedPreviewTracks();
  useStoredPreviewTracks();
  return useMapPreviewCoordinates(activityId, true, startupTrack as never);
}

const enginePreviewWaitsForTheBulkRun = {
  // No stored line, which is every head card before the run reaches it.
  getPreviewTrack: jest.fn(() => null),
  getBodiesStored: jest.fn(() => 0),
  subscribe: jest.fn(() => () => {}),
};

const mockRequestStreams = requestStreams as jest.MockedFunction<typeof requestStreams>;

function pending(ids: string[]) {
  useSyncDateRange.getState().setGpsSyncPendingIds(ids);
}

const getPosition = Location.getCurrentPositionAsync as jest.Mock;

let now = 1_000_000;

async function mount() {
  const surface = { setCamera: jest.fn() };
  const rendered = await renderHook(() =>
    useMapCamera({
      validCoordinates: [
        { latitude: 46.948, longitude: 7.447 },
        { latitude: 46.951, longitude: 7.45 },
      ],
    })
  );
  (rendered.result.current.surfaceRef as { current: unknown }).current = surface;
  return { rendered, surface };
}

function renderCamera() {
  return renderHook(() =>
    useMapCamera({
      validCoordinates: [
        { latitude: 46.948, longitude: 7.447 },
        { latitude: 46.951, longitude: 7.45 },
      ],
    })
  );
}

const track = Array.from({ length: 12 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const overlays: SectionOverlay[] = [
  { id: 'pr', sectionPolyline: track.slice(1, 5), activityPortion: track.slice(1, 5), isPR: true },
  { id: 'plain', sectionPolyline: track.slice(6, 10), activityPortion: track.slice(6, 10) },
];

const useLayers = (activeTab: string, highlightIndex: number | null) =>
  useMapLayers({
    validCoordinates: track,
    coordinates: track,
    sectionOverlays: overlays,
    highlightIndex,
    activeTab,
    mapStyle: 'light',
  });

const sectionIds = (collection: GeoJSON.FeatureCollection) => [
  ...new Set(collection.features.map((f) => f.properties?.id ?? f.properties?.sectionId)),
];

const trackMapLayersGradientDistance = Array.from({ length: 5 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const GRADE = [12, 7, 3, -3, -7];

const colour = (grade: number) => gradeStepColour(grade, 'light');

const stopsOf = async (arrays: StreamArrays) => {
  const streams = streamsFromArrays(arrays);
  const { result } = await renderHook(() =>
    useMapLayers({
      validCoordinates: trackMapLayersGradientDistance,
      coordinates: trackMapLayersGradientDistance,
      streams,
      mapStyle: 'light',
    })
  );
  const expression = result.current.gradientLineExpression as (string | number | unknown[])[];
  expect(expression.slice(0, 2)).toEqual(['step', ['line-progress']]);
  return expression.slice(2);
};

afterAll(settleVariants);

describe('useMapPreviewCoordinates', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/useEngineReady', 0);
    useVariant('@/features/maps', 0);
    useVariant('@/features/activity/lib/engineStreams', 1);
    useVariant('expo-location', 0);
  });

  describe('useMapPreviewCoordinates', () => {
    beforeAll(() => {
      useVariant('@/features/maps', 0);
      useVariant('@/features/activity/lib/engineStreams', 0);
    });

    describe('previewTrackInvalidation', () => {
      beforeAll(() => {
        useVariant('@/features/maps', 0);
      });

      /**
       * Scenario: the feed's preview line is the stored route signature, and a
       * re-ingest can replace the track it is cut from. The read was keyed on the
       * coarse `activities` trigger, so every mounted card re-read its own track and
       * handed back a new array whenever anything in the library moved.
       *
       * Expected behaviour: the read is keyed on the activity, and only an
       * announcement naming that activity makes it read again.
       */

      /** A card and the app-lifetime subscriber, as the app mounts them. */

      beforeEach(() => {
        jest.clearAllMocks();
        listeners.clear();
        client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
        mockDecode.mockReturnValue([
          { latitude: 46.2, longitude: 7.3 },
          { latitude: 46.21, longitude: 7.31 },
        ]);
      });

      afterEach(() => {
        client.clear();
      });

      vaultIt('reads the preview line once and holds it', async () => {
        const { result, rerender } = await renderHook(() => useCard('a1'), { wrapper });

        await waitFor(() => expect(result.current.coordinates).toHaveLength(2));
        expect(engine.getPreviewTrack).toHaveBeenCalledTimes(1);

        const first = result.current.coordinates;
        await act(async () => {
          await rerender({});
        });

        expect(engine.getPreviewTrack).toHaveBeenCalledTimes(1);
        expect(result.current.coordinates).toBe(first);
      });

      it('re-reads the activity whose track was replaced', async () => {
        const { result } = await renderHook(() => useCard('a1'), { wrapper });

        await waitFor(() => expect(engine.getPreviewTrack).toHaveBeenCalledTimes(1));

        mockDecode.mockReturnValue([
          { latitude: 47.5, longitude: 7.3 },
          { latitude: 47.51, longitude: 7.31 },
          { latitude: 47.52, longitude: 7.32 },
        ]);
        await act(async () => {
          announceMutated(['a1']);
        });

        await waitFor(() => expect(result.current.coordinates).toHaveLength(3));
        expect(engine.getPreviewTrack).toHaveBeenCalledTimes(2);
        expect(deleteTerrainPreviewsForActivity).toHaveBeenCalledWith('a1');
      });

      it('leaves every other card alone', async () => {
        const { result } = await renderHook(() => useCard('a1'), { wrapper });

        // On the render where the read has been called once the coordinates are
        // still empty, so holding the array here holds the empty one and the
        // identity claim below is about nothing. Settle on the array itself.
        await waitFor(() => expect(result.current.coordinates).toHaveLength(2));
        expect(engine.getPreviewTrack).toHaveBeenCalledTimes(1);
        const held = result.current.coordinates;

        await act(async () => {
          announceMutated(['a2', 'a3']);
        });

        expect(engine.getPreviewTrack).toHaveBeenCalledTimes(1);
        expect(result.current.coordinates).toBe(held);
        expect(deleteTerrainPreviewsForActivity).toHaveBeenCalledWith('a2');
        expect(deleteTerrainPreviewsForActivity).toHaveBeenCalledWith('a3');
      });
    });

    describe('storedPreviewTrackFillsTheCard', () => {
      beforeAll(() => {
        useVariant('@/features/maps', 1);
      });

      /**
       * Scenario: a fresh install. The bulk GPS run stores the head's tracks within
       * seconds of the head window landing, and the engine announces each one on
       * `gpsTrackStored`. Nothing in the feed was listening: only `gpsTracksMutated`
       * had a subscriber, and that names a track that was *replaced*. So a card sat
       * without a map until its own duplicate body arrived or the sync moved on.
       *
       * Expected behaviour: a stored track re-reads that one card's preview line and
       * no other's, the way a mutated one already does.
       */

      /** A card and both app-lifetime subscribers, as the app mounts them. */

      beforeEach(() => {
        jest.clearAllMocks();
        listenersStoredPreviewTrackFillsTheCard.clear();
        client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
        mockGetEngine.mockReturnValue(
          engineStoredPreviewTrackFillsTheCard as unknown as ReturnType<typeof getEngine>
        );
        mockDecode.mockReturnValue([{ latitude: 46.2, longitude: 7.3 }]);
      });

      afterEach(() => client.clear());

      it('re-reads the card whose track has just been stored', async () => {
        // No line yet, which is a head card the moment before the bulk run reaches it.
        engineStoredPreviewTrackFillsTheCard.getPreviewTrack.mockReturnValueOnce(null as never);
        const { result } = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
          wrapper,
        });

        await waitFor(() =>
          expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).toHaveBeenCalledTimes(1)
        );
        expect(result.current.coordinates).toHaveLength(0);

        await act(async () => {
          announceStored('a1');
        });

        await waitFor(() => expect(result.current.coordinates).toHaveLength(1));
      });

      vaultIt('leaves every other card alone', async () => {
        const { result } = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
          wrapper,
        });

        await waitFor(() => expect(result.current.coordinates).toHaveLength(1));
        expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).toHaveBeenCalledTimes(1);
        const held = result.current.coordinates;

        await act(async () => {
          announceStored('a2');
        });

        expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).toHaveBeenCalledTimes(1);
        expect(result.current.coordinates).toBe(held);
      });

      vaultIt('does not read for a card the startup bundle already filled', async () => {
        await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1', { points: [] }), {
          wrapper,
        });

        await act(async () => {
          announceStored('a1');
        });

        expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).not.toHaveBeenCalled();
      });

      vaultIt('costs nothing when the announcement names no activity', async () => {
        await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), { wrapper });
        await waitFor(() =>
          expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).toHaveBeenCalledTimes(1)
        );

        await act(async () => {
          listenersStoredPreviewTrackFillsTheCard
            .get('gpsTrackStored')
            ?.forEach((cb) => cb(undefined));
        });

        expect(engineStoredPreviewTrackFillsTheCard.getPreviewTrack).toHaveBeenCalledTimes(1);
      });

      it('waits for a preview line before considering the stream body', async () => {
        // The preview read is synchronous, so a pending one is an in-flight fetch of
        // the same key that the hook joins and the test settles.
        let settlePreview: (value: LatLng[] | null) => void = () => {};
        void client.fetchQuery({
          queryKey: queryKeys.activities.previewTrack('a1'),
          queryFn: () =>
            new Promise<LatLng[] | null>((resolve) => {
              settlePreview = resolve;
            }),
        });
        const { result } = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
          wrapper,
        });

        expect(result.current.isLoading).toBe(true);
        expect(result.current.coordinates).toHaveLength(0);
        expect(engineStoredPreviewTrackFillsTheCard.getActivityStreams).not.toHaveBeenCalled();
        await act(async () => settlePreview([{ latitude: 46.2, longitude: 7.3 }]));
        await waitFor(() => expect(result.current.coordinates).toHaveLength(1));
        expect(result.current.isLoading).toBe(false);
        expect(engineStoredPreviewTrackFillsTheCard.getActivityStreams).not.toHaveBeenCalled();
      });

      it('reads the stream body once after the preview query settles empty', async () => {
        engineStoredPreviewTrackFillsTheCard.getPreviewTrack.mockReturnValueOnce(null as never);
        await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), { wrapper });

        await waitFor(() =>
          expect(engineStoredPreviewTrackFillsTheCard.getActivityStreams).toHaveBeenCalledTimes(1)
        );
      });

      it('reads the stream body once when the preview read throws', async () => {
        engineStoredPreviewTrackFillsTheCard.getPreviewTrack.mockImplementationOnce(() => {
          throw new Error('preview row unreadable');
        });
        await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), { wrapper });

        await waitFor(() =>
          expect(engineStoredPreviewTrackFillsTheCard.getActivityStreams).toHaveBeenCalledTimes(1)
        );
      });

      describe('one input for the card and the detail', () => {
        const line: LatLng[] = [
          { latitude: 46.2, longitude: 7.3, elevation: 410 },
          { latitude: 46.21, longitude: 7.31, elevation: 432.5 },
          { latitude: 46.22, longitude: 7.32, elevation: 470 },
        ];

        it('hands the altitude the stored line carries, index-aligned with its coordinates', async () => {
          mockDecode.mockReturnValue(line);
          const { result } = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
            wrapper,
          });

          await waitFor(() => expect(result.current.coordinates).toHaveLength(3));
          expect(Array.from(result.current.altitude ?? [])).toEqual([410, 432.5, 470]);
        });

        it('reads the same coordinates and altitude from the startup record as from the engine', async () => {
          mockDecode.mockReturnValue(line);
          const record = buildPreviewTracks([
            { activityId: 'a1', encodedCoords: new ArrayBuffer(8) },
          ] as Parameters<typeof buildPreviewTracks>[0]).get('a1');

          const card = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1', record), {
            wrapper,
          });
          const detail = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
            wrapper,
          });

          await waitFor(() => expect(detail.result.current.coordinates).toHaveLength(3));
          expect(card.result.current.coordinates).toEqual(detail.result.current.coordinates);
          expect(Array.from(card.result.current.altitude ?? [])).toEqual(
            Array.from(detail.result.current.altitude ?? [])
          );
          expect(card.result.current.altitude).toBeDefined();
        });

        it('keeps the slot of a point without elevation as NaN', async () => {
          mockDecode.mockReturnValue([line[0]!, { latitude: 46.21, longitude: 7.31 }]);
          const { result } = await renderHook(() => useCardStoredPreviewTrackFillsTheCard('a1'), {
            wrapper,
          });

          await waitFor(() => expect(result.current.coordinates).toHaveLength(2));
          expect(Array.from(result.current.altitude ?? [])).toEqual([410, NaN]);
        });
      });
    });
  });

  describe('previewWaitsForTheBulkRun', () => {
    beforeAll(() => {
      useVariant('@/features/maps', 1);
      useVariant('@/features/activity/lib/engineStreams', 1);
    });

    /**
     * Scenario: a first launch. The head cards mount with no preview line, so each
     * one asks the engine for its own `latlng` and `altitude` body on the
     * Interactive lane, while the bulk GPS run is fetching the same track for the
     * same ids off the same endpoint. Two downloads per card, and the per-card one
     * competes with the run for the lane the rest of the app's taps use.
     *
     * Expected behaviour: a card whose id the run already holds asks for nothing.
     * It is filled by the track's own arrival. A card outside the run asks as it
     * always did, and so does the same card once the run has ended without
     * bringing it a line.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      mockGetEngine.mockReturnValue(
        enginePreviewWaitsForTheBulkRun as unknown as ReturnType<typeof getEngine>
      );
      pending([]);
    });

    afterEach(() => {
      client.clear();
      pending([]);
    });

    it('asks for nothing while the bulk run holds the same id', async () => {
      pending(['a1', 'a2']);

      await renderHook(() => useMapPreviewCoordinates('a1', true, undefined), { wrapper });

      await waitFor(() =>
        expect(enginePreviewWaitsForTheBulkRun.getPreviewTrack).toHaveBeenCalled()
      );
      expect(mockRequestStreams).not.toHaveBeenCalled();
    });

    it('asks as before for a card the run does not cover', async () => {
      pending(['a2']);

      await renderHook(() => useMapPreviewCoordinates('a1', true, undefined), { wrapper });

      await waitFor(() => expect(mockRequestStreams).toHaveBeenCalledWith('a1', expect.anything()));
    });

    it('asks once the run ends with no line stored', async () => {
      pending(['a1']);

      await renderHook(() => useMapPreviewCoordinates('a1', true, undefined), { wrapper });
      await waitFor(() =>
        expect(enginePreviewWaitsForTheBulkRun.getPreviewTrack).toHaveBeenCalled()
      );
      expect(mockRequestStreams).not.toHaveBeenCalled();

      // The run clears the ids it published on its way out, however it ends.
      useSyncDateRange.getState().setGpsSyncPendingIds([]);

      await waitFor(() => expect(mockRequestStreams).toHaveBeenCalledWith('a1', expect.anything()));
    });

    it('opens the gate for good when a run ended before the card mounted', async () => {
      // A gate left standing is a card that never asks for a map again.
      pending(['a1']);
      useSyncDateRange.getState().setGpsSyncPendingIds([]);

      await renderHook(() => useMapPreviewCoordinates('a1', true, undefined), { wrapper });

      await waitFor(() => expect(mockRequestStreams).toHaveBeenCalledWith('a1', expect.anything()));
    });

    vaultIt('asks for nothing for a card the startup bundle already filled', async () => {
      await renderHook(() => useMapPreviewCoordinates('a1', true, { points: [] } as never), {
        wrapper,
      });

      await waitFor(() =>
        expect(enginePreviewWaitsForTheBulkRun.getPreviewTrack).not.toHaveBeenCalled()
      );
      expect(mockRequestStreams).not.toHaveBeenCalled();
    });
  });
});

describe('useMapCamera', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useEngineReady', 1);
    useVariant('@/features/maps', 1);
    useVariant('@/features/activity/lib/engineStreams', 0);
    useVariant('expo-location', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the inline activity map's locate button asks for a fix, shows the
   * dot and eases the camera onto it.
   *
   * Expected behaviour: it behaves as every other map's locate button: zoom 13,
   * a fix younger than 30 s reused, and the 3D map moved when it is showing.
   */

  describe('useMapCameraLocate', () => {
    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
      (Location.requestForegroundPermissionsAsync as jest.Mock)
        .mockReset()
        .mockResolvedValue({ status: 'granted' });
      getPosition.mockReset().mockResolvedValue({ coords: { longitude: 7.5, latitude: 46.5 } });
    });

    afterEach(() => jest.restoreAllMocks());

    describe('useMapCamera locate', () => {
      it('eases onto the fix at the shared locate zoom and holds it for the dot', async () => {
        const { rendered, surface } = await mount();
        await act(async () => {
          await rendered.result.current.handleGetLocation();
        });
        expect(surface.setCamera).toHaveBeenCalledWith({ center: [7.5, 46.5], zoom: 13 }, 500);
        expect(rendered.result.current.userLocation).toEqual([7.5, 46.5]);
        expect(rendered.result.current.locationLoading).toBe(false);
      });

      vaultIt('reuses a fix 29 s old and asks again at 30 s', async () => {
        const { rendered } = await mount();
        await act(async () => {
          await rendered.result.current.handleGetLocation();
        });
        now += 29_000;
        await act(async () => {
          await rendered.result.current.handleGetLocation();
        });
        expect(getPosition).toHaveBeenCalledTimes(1);
        now += 1_000;
        await act(async () => {
          await rendered.result.current.handleGetLocation();
        });
        expect(getPosition).toHaveBeenCalledTimes(2);
      });

      vaultIt('leaves the map and the dot alone when permission is refused', async () => {
        (Location.requestForegroundPermissionsAsync as jest.Mock).mockResolvedValue({
          status: 'denied',
        });
        const { rendered, surface } = await mount();
        await act(async () => {
          await rendered.result.current.handleGetLocation();
        });
        expect(surface.setCamera).not.toHaveBeenCalled();
        expect(rendered.result.current.userLocation).toBeNull();
        expect(rendered.result.current.locationLoading).toBe(false);
      });
    });
  });

  /**
   * Scenario: the inline surface is unmounted while fullscreen covers it, then a new
   * surface mounts when it goes away.
   *
   * Expected behaviour: the readiness of the old surface does not carry over, so
   * the new one stays hidden behind the poster until it reports ready itself.
   */

  describe('useMapCamera surface readiness', () => {
    it('clears ready when the surface is dropped', async () => {
      const { result } = await renderCamera();
      await act(() => result.current.handleMapReady());
      expect(result.current.mapReady).toBe(true);

      await act(() => result.current.resetSurface());

      expect(result.current.mapReady).toBe(false);
    });

    it('clears a reported failure when the surface is dropped', async () => {
      const { result } = await renderCamera();
      await act(() => result.current.handleMapFailed());
      expect(result.current.mapFailed).toBe(true);

      await act(() => result.current.resetSurface());

      expect(result.current.mapFailed).toBe(false);
    });

    it('lets the next surface report ready again', async () => {
      const { result } = await renderCamera();
      await act(() => result.current.handleMapReady());
      await act(() => result.current.resetSurface());
      await act(() => result.current.handleMapReady());

      expect(result.current.mapReady).toBe(true);
    });
  });
});

describe('useMapLayers', () => {
  beforeAll(() => {
    useVariant('veloqrs', 2);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/useEngineReady', 1);
    useVariant('@/features/maps', 1);
    useVariant('@/features/activity/lib/engineStreams', 0);
    useVariant('expo-location', 0);
  });

  describe('mapLayersChartsTab', () => {
    /**
     * Scenario: the charts tab shows only the PR sections on the activity map, and
     * the athlete scrubs the chart there, which re-renders the map every tick.
     *
     * Expected behaviour: the map chooses the PR sections itself, from the stable
     * overlay list, so a scrub rebuilds none of the section sources.
     */

    it('draws only the PR sections on the charts tab', async () => {
      const { result } = await renderHook(() => useLayers('charts', null));

      expect(sectionIds(result.current.consolidatedPortionsGeoJSON)).toEqual(['pr']);
      expect(sectionIds(result.current.sectionMarkersGeoJSON)).toEqual(['pr']);
    });

    it('draws every section on the sections tab', async () => {
      const { result } = await renderHook(() => useLayers('sections', null));

      expect(sectionIds(result.current.consolidatedPortionsGeoJSON)).toEqual(['pr', 'plain']);
    });

    vaultIt('keeps every section source across a scrub on the charts tab', async () => {
      const { result, rerender } = await renderHook(
        ({ index }: { index: number | null }) => useLayers('charts', index),
        { initialProps: { index: 0 } }
      );
      const first = result.current;

      for (const index of [1, 2, 3]) await rerender({ index });

      expect(result.current.consolidatedPortionsGeoJSON).toBe(first.consolidatedPortionsGeoJSON);
      expect(result.current.sectionMarkersGeoJSON).toBe(first.sectionMarkersGeoJSON);
      expect(result.current.highlightPoint).not.toBe(first.highlightPoint);
    });
  });

  describe('mapLayersGradientDistance', () => {
    /**
     * Scenario: the activity map colours its line by gradient, and the rider went
     * slowly up the climb and fast down it, so the grade samples, taken by time,
     * bunch up on the climb.
     *
     * Expected behaviour: the map hands the distance stream to the gradient
     * builder, so each colour stop sits at its sample's share of the distance
     * rather than its share of the samples.
     */

    it('places each colour stop at its share of the distance', async () => {
      const stops = await stopsOf({ grade_smooth: GRADE, distance: [0, 100, 150, 500, 1000] });

      expect(stops).toEqual([
        colour(12),
        0.1,
        colour(7),
        0.15,
        colour(3),
        0.5,
        colour(-3),
        1,
        colour(-7),
      ]);
    });

    it('measures the share from where the distance stream starts', async () => {
      const stops = await stopsOf({ grade_smooth: GRADE, distance: [200, 300, 350, 700, 1200] });

      expect(stops[stops.indexOf(0.5) + 1]).toBe(colour(-3));
    });

    it('places the stops by sample when there is no distance stream', async () => {
      const stops = await stopsOf({ grade_smooth: GRADE });

      expect(stops.filter((s) => typeof s === 'number')).toEqual([0.25, 0.5, 0.75, 1]);
    });
  });
});
