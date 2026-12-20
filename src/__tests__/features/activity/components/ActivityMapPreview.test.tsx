import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import { ActivityMapPreview } from '@/features/activity/components/ActivityMapPreview';
import { CARD_FIT_INSET, CARD_FIT_INSET_CLEAR } from '@/features/activity/lib/cardLayout';
import type { FeedCard } from '@/types';
import { calculateTerrainCamera } from '@/features/maps/lib/cameraAngle';
import { getEngine } from '@/shared/native/engine';
import { useActivityMapChoices } from '@/features/activity/hooks/useActivityMapChoices';
import { MapPreferencesProvider, useMapPreferences } from '@/features/settings';
import { forgetCameraOverrides } from '@/features/maps/lib/storage/terrainCameraOverrides';
import type { TerrainCamera } from '@/features/maps/lib/cameraAngle';
import { emitSnapshotComplete } from '@/features/maps/lib/terrainSnapshotEvents';
import { ActivityIndicator, Dimensions } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { setVisibleRange } from '@/features/activity/lib/previewRange';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { activities as engineActivities } from '@/__tests__/__shared__/veloqrsStub';
import { forgetTerrainPoses } from '@/features/maps/hooks/useTerrainPose';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => {
      const getEngine = jest.fn();
      return { getEngine, isEngineReady: () => getEngine() != null };
    },
    () => jest.requireActual('@/shared/native/engine'),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/MapPreferencesContext',
    [
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => mockMapStyle,
          getTerrain3DMode: () => mockTerrain3DMode,
          getActivityCamera: () => mockCameraOverride ?? undefined,
          hasActivityOverride: () => mockHasOverride,
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'always',
          getActivityCamera: () => undefined,
          hasActivityOverride: () => false,
        }),
      }),
      () => jest.requireActual('@/features/settings/stores/MapPreferencesContext'),
      () => ({
        useMapPreferences: () => mockPreferences,
      }),
      () => ({
        useMapPreferences: () => mockPreferencesActivityMapPreviewFeedCardReconnectRetry,
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: 'theme' },
          getStyleForActivity: () => 'light',
          getTerrain3DMode: () => 'never',
          getActivityCamera: () => undefined,
          hasActivityOverride: () => false,
        }),
      }),
      () => ({
        useMapPreferences: () => ({
          preferences: { smartFallback: mockFallback },
          getStyleForActivity: () => 'smart',
          getTerrain3DMode: () => 'never',
          getActivityCamera: () => undefined,
          hasActivityOverride: () => false,
        }),
      }),
    ]
  )
);

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/storage/terrainPreviewCache',
    [
      () => ({
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCached.has(mockKey(id, style, is3D)),
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: (id: string, style: string, is3D: boolean) =>
          `file:///snapshots/${mockKey(id, style, is3D)}.jpg`,
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: (...args: unknown[]) => mockDeleteSuperseded(...args),
      }),
      () => ({
        hasTerrainPreview: () => true,
        isTerrainPreviewDowngraded: () => mockDowngraded,
        getTerrainPreviewUri: () => 'file:///standin.jpg',
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: jest.fn(),
      }),
      () => ({
        hasTerrainPreview: () => false,
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: () => null,
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: jest.fn(),
        deleteTerrainPreviewsForActivity: jest.fn(async () => {}),
      }),
      () => ({
        hasTerrainPreview: () => true,
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: (id: string, style: string) => `file:///${id}_${style}.jpg`,
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: (...args: unknown[]) => mockDeleteSuperseded(...args),
      }),
      () => ({
        hasTerrainPreview: () => mockStored,
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: () => 'file:///stored.jpg',
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: jest.fn(),
      }),
      () => ({
        hasTerrainPreview: (id: string, style: string, is3D: boolean) =>
          mockCached.has(mockKeyActivityMapPreviewFeedCardWithoutPreview(id, style, is3D)),
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: () => 'file:///cached.jpg',
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: jest.fn(),
        deleteTerrainPreview: jest.fn(async (id: string, style: string, is3D: boolean) => {
          mockCached.delete(mockKeyActivityMapPreviewFeedCardWithoutPreview(id, style, is3D));
        }),
      }),
      () => ({
        hasTerrainPreview: () => false,
        isTerrainPreviewDowngraded: () => false,
        getTerrainPreviewUri: () => 'file:///nothing.jpg',
        isTerrainCacheInitialised: () => true,
        getTerrainPreviewPose: () => mockPose,
        onTerrainCacheReady: () => () => {},
        deleteSupersededTerrainPreviews: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/maps/lib/terrainSnapshotEvents', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/maps/lib/terrainSnapshotEvents',
    [
      () => ({
        subscribeSnapshot: (id: string, cb: (uri: string) => void) => {
          mockSnapshotLanded = () => cb(`file:///snapshots/${id}.jpg`);
          return () => {};
        },
        subscribeSnapshotFailure: () => () => {},
      }),
      () => ({
        subscribeSnapshot: () => () => {},
        subscribeSnapshotFailure: () => () => {},
      }),
      () => jest.requireActual('@/features/maps/lib/terrainSnapshotEvents'),
      () => ({
        subscribeSnapshot: () => () => {},
        subscribeSnapshotFailure: (_id: string, cb: () => void) => {
          mockSnapshotFailed = cb;
          return () => {};
        },
      }),
      () => ({
        subscribeSnapshot: (_id: string, cb: (uri: string) => void) => {
          mockSnapshotDone = cb;
          return () => {};
        },
        subscribeSnapshotFailure: (_id: string, cb: () => void) => {
          mockSnapshotFailed = cb;
          return () => {};
        },
      }),
      () => ({
        subscribeSnapshot: (_id: string, cb: (uri: string) => void) => {
          mockSnapshotLandedActivityMapPreview = cb;
          return () => {};
        },
        subscribeSnapshotFailure: () => () => {},
      }),
    ]
  )
);

jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/activity/hooks/useMapPreviewCoordinates',
    [
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: SWISS_TRACK,
          altitude: [],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: ALPINE_TRACK,
          altitude: [400, 900, 1500],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => mockPreview,
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: LAKESIDE_TRACK,
          altitude: [],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: SWISS_TRACKActivityMapPreviewFeedCardWithoutPreview,
          altitude: [],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: [
            { longitude: 8.7, latitude: 47.5 },
            { longitude: 8.72, latitude: 47.52 },
            { longitude: 8.74, latitude: 47.54 },
          ],
          altitude: [],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: SWISS_TRACKActivityMapPreview,
          altitude: [],
          isLoading: false,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: read.coordinates,
          altitude: [],
          isLoading: read.isLoading,
        }),
      }),
      () => ({
        useMapPreviewCoordinates: () => ({
          coordinates: ALPINE_TRACK,
          altitude: [400, 410, 420],
          isLoading: false,
        }),
      }),
    ]
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => jest.requireActual('@/shared/storage'),
    () => ({
      getSetting: jest.fn(async () => null),
      setSetting: jest.fn(async () => {}),
      removeSetting: jest.fn(async () => {}),
    }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => jest.requireActual('@/shared/app/NetworkContext'),
    () => ({
      useIsOnline: () => mockOnline,
    }),
    () => ({ useIsOnline: () => true }),
  ])
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const mockSyncListeners = new Map<string, Set<() => void>>();

let mockSyncCompleted = 0;

let mockMapStyle = 'light';

let mockHasOverride = false;

const mockDeleteSuperseded = jest.fn();

let mockSnapshotLanded: (() => void) | null = null;

let mockTerrain3DMode = 'never';

const mockCached = new Set<string>();
let mockPose: { bearing: number; pitch: number } | null = null;

const mockKey = (id: string, style: string, is3D: boolean) =>
  is3D ? `${id}_${style}_3d` : `${id}_${style}`;

let mockCameraOverride: {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
} | null = null;

const SWISS_TRACK = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
];

const activity = {
  id: 'demo-1',
  sportType: 'Ride',
  distance: 42000,
  elevationGain: 300,
  hasGps: true,
} as FeedCard;

let mockDowngraded = true;

const ALPINE_TRACK = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
  { longitude: 8.74, latitude: 47.56 },
];

const activityActivityMapPreviewDowngradedCardRequests = {
  id: 'demo-1',
  sportType: 'Ride',
  hasGps: true,
} as FeedCard;

async function renderCard(index = 0) {
  const requestSnapshot = jest.fn();
  const snapshotRef = {
    current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
  };
  const tree = await render(
    <ActivityMapPreview
      activity={activityActivityMapPreviewDowngradedCardRequests}
      index={index}
      snapshotRef={snapshotRef}
      snapshotReady={true}
    />
  );
  // The drape is asked for once the engine has answered with the activity's angle.
  await act(async () => {});
  return { requestSnapshot, tree };
}

const activityActivityMapPreviewFeedCardFollowsSavedCamera = {
  id: 'climb-7',
  sportType: 'Ride',
  distance: 9000,
  elevationGain: 1100,
  hasGps: true,
} as FeedCard;

const SAVED_ANGLE: TerrainCamera = { center: [8.73, 47.54], zoom: 13.4, bearing: 210, pitch: 70 };

let choices: ReturnType<typeof useActivityMapChoices>;

let loaded = false;

function Detail({
  report,
}: {
  report: (current: ReturnType<typeof useActivityMapChoices>, isLoaded: boolean) => void;
}) {
  report(
    useActivityMapChoices(activityActivityMapPreviewFeedCardFollowsSavedCamera.id),
    useMapPreferences().isLoaded
  );
  return null;
}

async function renderFeed() {
  const requestSnapshot = jest.fn();
  const snapshotRef = {
    current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
  };
  await render(
    <MapPreferencesProvider>
      <Detail
        report={(current, isLoaded) => {
          choices = current;
          loaded = isLoaded;
        }}
      />
      <ActivityMapPreview
        activity={activityActivityMapPreviewFeedCardFollowsSavedCamera}
        snapshotRef={snapshotRef}
        snapshotReady={true}
      />
    </MapPreferencesProvider>
  );
  return requestSnapshot;
}

const lastCamera = (requestSnapshot: jest.Mock) =>
  requestSnapshot.mock.calls[requestSnapshot.mock.calls.length - 1]?.[0]?.camera;

const mockPreferences = {
  preferences: { smartFallback: 'theme' },
  getStyleForActivity: () => 'light',
  getTerrain3DMode: () => 'never',
  getActivityCamera: () => undefined,
  hasActivityOverride: () => true,
};

const mockPreview = {
  coordinates: [
    { longitude: 8.7, latitude: 47.5 },
    { longitude: 8.72, latitude: 47.52 },
  ],
  altitude: [],
  isLoading: false,
};

const activityActivityMapPreviewFeedCardIgnoresOtherRenderCompletion = {
  id: 'demo-1',
  sportType: 'Ride',
  hasGps: true,
} as FeedCard;

const shownUri = (tree: Awaited<ReturnType<typeof render>>) => {
  const { Image } = require('react-native');
  return tree.getByTestId('activity-map-preview-ready-demo-1').findByType(Image).props.source.uri;
};

let mockOnline = true;

let mockStored = false;

let mockSnapshotFailed: (() => void) | null = null;

const mockPreferencesActivityMapPreviewFeedCardReconnectRetry = {
  preferences: { smartFallback: 'theme' },
  getStyleForActivity: () => 'light',
  getTerrain3DMode: () => 'never',
  getActivityCamera: () => undefined,
  hasActivityOverride: () => false,
};

const LAKESIDE_TRACK = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
  { longitude: 8.74, latitude: 47.54 },
];

const activityActivityMapPreviewFeedCardReconnectRetry = {
  id: 'demo-1',
  sportType: 'Ride',
  hasGps: true,
} as FeedCard;

const spinners = (tree: Awaited<ReturnType<typeof render>>) =>
  tree.UNSAFE_queryAllByType(ActivityIndicator).length;

const noMapMarks = (tree: Awaited<ReturnType<typeof render>>) =>
  tree
    .UNSAFE_queryAllByType(MaterialCommunityIcons)
    .filter((i) => i.props.name === 'map-marker-off').length;

async function renderCardActivityMapPreviewFeedCardReconnectRetry(index = 0) {
  const requestSnapshot = jest.fn();
  const snapshotRef = {
    current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
  };
  const card = (height: number) => (
    <ActivityMapPreview
      activity={activityActivityMapPreviewFeedCardReconnectRetry}
      index={index}
      height={height}
      snapshotRef={snapshotRef}
      snapshotReady={true}
    />
  );
  let height = 160;
  const tree = await render(card(height));
  // The component is memoised, and in the app the network reaches it through
  // context, which re-renders past a memo. The mock does not, so each rerender
  // moves a prop no effect reads to make the render happen.
  const rerender = () => act(() => tree.rerender(card(++height)));
  return { requestSnapshot, tree, rerender };
}

async function failOffline() {
  mockOnline = false;
  const card = await renderCardActivityMapPreviewFeedCardReconnectRetry();
  await act(() => mockSnapshotFailed?.());
  return card;
}

let mockSnapshotDone: ((uri: string) => void) | null = null;

const mockKeyActivityMapPreviewFeedCardWithoutPreview = (
  id: string,
  style: string,
  is3D: boolean
) => `${id}_${style}_${is3D}`;

const SWISS_TRACKActivityMapPreviewFeedCardWithoutPreview = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
  { longitude: 8.74, latitude: 47.54 },
];

const activityActivityMapPreviewFeedCardWithoutPreview = {
  id: 'demo-1',
  sportType: 'Ride',
  hasGps: true,
} as FeedCard;

const SKIA_NODES = ['skia-canvas', 'Canvas', 'Path', 'Circle'];

function skiaNodeCount(tree: Awaited<ReturnType<typeof render>>): number {
  const json = JSON.stringify(tree.toJSON());
  return SKIA_NODES.filter((n) => json.includes(`"${n}"`)).length;
}

let mockFallback: 'theme' | 'light' | 'dark' = 'theme';

const card = (imagerySharp: boolean | undefined) =>
  ({ id: 'a-1', sportType: 'Ride', hasGps: true, imagerySharp }) as unknown as FeedCard;

async function requestedStyle(imagerySharp: boolean | undefined) {
  const requestSnapshot = jest.fn();
  const snapshotRef = { current: { requestSnapshot } } as never;
  await render(
    <ActivityMapPreview activity={card(imagerySharp)} snapshotRef={snapshotRef} snapshotReady />
  );
  return requestSnapshot.mock.calls[0]?.[0]?.mapStyle;
}

let mockSnapshotLandedActivityMapPreview: ((uri: string) => void) | null = null;

const SWISS_TRACKActivityMapPreview = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
  { longitude: 8.74, latitude: 47.54 },
];

const activityActivityMapPreview2 = {
  id: 'demo-1',
  sportType: 'Ride',
  hasGps: true,
} as FeedCard;

const read: { coordinates: { longitude: number; latitude: number }[]; isLoading: boolean } = {
  coordinates: [],
  isLoading: false,
};

function activityActivityMapPreviewFeedCardTrackNotDownloaded(hasGps: boolean): FeedCard {
  return { id: 'demo-1', sportType: 'Ride', hasGps } as FeedCard;
}

function markOf(tree: Awaited<ReturnType<typeof render>>): string {
  const icons = tree.UNSAFE_getAllByType(MaterialCommunityIcons);
  expect(icons).toHaveLength(1);
  return icons[0].props.name;
}

afterAll(settleVariants);

describe('ActivityMapPreview', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/stores/MapPreferencesContext', 0);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
    useVariant('@/features/maps/lib/terrainSnapshotEvents', 0);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 0);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  describe('ActivityMapPreview', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 0);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 0);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: a feed card showing a cached basemap snapshot.
     * Expected behaviour: the preview draws the image and nothing over it but the
     * compass. The credit for the same basemap is carried by every live map surface
     * and by the detail screen the card opens, and on a card it cost a pill's
     * height of the stat band for a line nobody reads at that size.
     */

    describe('ActivityMapPreview', () => {
      beforeEach(() => {
        mockMapStyle = 'light';
        mockTerrain3DMode = 'never';
        mockHasOverride = false;
        mockCameraOverride = null;
        mockDeleteSuperseded.mockClear();
        mockSnapshotLanded = null;
        mockCached.clear();
        mockCached.add(mockKey('demo-1', 'light', false));
        mockCached.add(mockKey('demo-1', 'satellite', false));
        mockSyncCompleted = 0;
        mockSyncListeners.clear();
        mockGetEngine.mockReturnValue({
          getSyncStatus: jest.fn(() => ({
            state: 0,
            inFlight: 0,
            completed: mockSyncCompleted,
            total: 3,
          })),
          subscribe: jest.fn((event: string, cb: () => void) => {
            const listeners = mockSyncListeners.get(event) ?? new Set<() => void>();
            listeners.add(cb);
            mockSyncListeners.set(event, listeners);
            return () => listeners.delete(cb);
          }),
        } as unknown as ReturnType<typeof getEngine>);
      });

      vaultIt('does not render again for sync progress within the same state', async () => {
        let renders = 0;
        await render(
          <React.Profiler
            id="preview"
            onRender={() => {
              renders += 1;
            }}
          >
            <ActivityMapPreview activity={activity} />
          </React.Profiler>
        );
        const before = renders;

        await act(() => {
          mockSyncCompleted = 1;
          mockSyncListeners.get('syncProgress')?.forEach((notify) => notify());
        });
        expect(renders).toBe(before);
      });

      vaultIt('draws no credit over the cached snapshot', async () => {
        const { queryByTestId } = await render(<ActivityMapPreview activity={activity} />);

        expect(queryByTestId('map-attribution')).toBeNull();
        expect(queryByTestId('map-attribution-text')).toBeNull();
      });

      vaultIt('shows the cached image at full opacity on its first frame', async () => {
        const { getByTestId } = await render(<ActivityMapPreview activity={activity} />);

        const preview = getByTestId('activity-map-preview-ready-demo-1');
        const { Image } = require('react-native');
        expect(preview.findByType(Image).props.fadeDuration).toBe(0);
      });

      vaultIt(
        'keeps the snapshot out of iOS Smart Invert, so the map is not drawn as a negative',
        async () => {
          const { getByTestId } = await render(<ActivityMapPreview activity={activity} />);

          const preview = getByTestId('activity-map-preview-ready-demo-1');
          const { Image } = require('react-native');
          expect(preview.findByType(Image).props.accessibilityIgnoresInvertColors).toBe(true);
        }
      );

      vaultIt('draws the compass of a turned snapshot without an SVG surface', async () => {
        // An SVG surface re-renders and dispatches a layout event every time the
        // list reattaches the row, which held feed scroll frames past the budget.
        mockTerrain3DMode = 'always';
        mockCameraOverride = { center: [8.71, 47.51], zoom: 13, bearing: 90, pitch: 60 };
        mockCached.add(mockKey('demo-1', 'light', true));

        const { getByTestId, UNSAFE_root } = await render(
          <ActivityMapPreview activity={activity} />
        );

        expect(getByTestId('activity-map-preview-compass')).toBeTruthy();
        const svgHosts = UNSAFE_root.findAll(
          (node) => typeof node.type === 'string' && node.type.startsWith('RNSVG')
        );
        expect(svgHosts).toHaveLength(0);
      });

      vaultIt('draws no compass over a snapshot facing north', async () => {
        const { queryByTestId } = await render(<ActivityMapPreview activity={activity} />);

        expect(queryByTestId('activity-map-preview-compass')).toBeNull();
      });

      vaultIt(
        'draws none over a satellite snapshot either, where the credit was longest',
        async () => {
          mockMapStyle = 'satellite';

          const { queryByTestId } = await render(<ActivityMapPreview activity={activity} />);

          expect(queryByTestId('map-attribution')).toBeNull();
        }
      );

      // The card draws its header and stats over the map up to the dense text cap, and outside
      // it past the cap, so only past the cap does the inset leave out their clearance.
      vaultIt.each([
        ['at the default text size', 1, CARD_FIT_INSET],
        ['past the dense text cap', 2, CARD_FIT_INSET_CLEAR],
      ])('asks for a render fitted to the inset the card crops %s', async (_, fontScale, inset) => {
        const realGet = Dimensions.get.bind(Dimensions);
        const atScale = { ...realGet('window'), fontScale };
        const window = jest
          .spyOn(Dimensions, 'get')
          .mockImplementation((dim) => (dim === 'window' ? atScale : realGet(dim)));
        try {
          mockTerrain3DMode = 'always';
          const requestSnapshot = jest.fn();
          const snapshotRef = {
            current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
          };

          await render(
            <ActivityMapPreview
              activity={activity}
              snapshotRef={snapshotRef}
              snapshotReady={true}
            />
          );

          expect(requestSnapshot).toHaveBeenCalledWith(
            expect.objectContaining({ fitInset: inset })
          );
        } finally {
          window.mockRestore();
        }
      });

      vaultIt(
        'asks for a stand-in with the terrain camera when only the flat key is cached',
        async () => {
          mockTerrain3DMode = 'always';
          const requestSnapshot = jest.fn();
          const snapshotRef = {
            current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
          };

          await render(
            <ActivityMapPreview
              activity={activity}
              snapshotRef={snapshotRef}
              snapshotReady={true}
            />
          );

          expect(requestSnapshot).toHaveBeenCalledWith(
            expect.objectContaining({
              activityId: 'demo-1',
              flat: true,
              standIn: true,
              firstPaint: true,
              camera: calculateTerrainCamera(
                SWISS_TRACK.map((p) => [p.longitude, p.latitude]),
                []
              ).camera,
            })
          );
        }
      );

      vaultIt('sends an overridden card to the head of the queue', async () => {
        mockHasOverride = true;
        mockTerrain3DMode = 'always';
        const requestSnapshot = jest.fn();
        const snapshotRef = {
          current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
        };

        await render(
          <ActivityMapPreview activity={activity} snapshotRef={snapshotRef} snapshotReady={true} />
        );

        expect(requestSnapshot).toHaveBeenCalledWith(expect.objectContaining({ priority: true }));
      });

      vaultIt('leaves an ordinary card in the queue it landed in', async () => {
        mockTerrain3DMode = 'always';
        const requestSnapshot = jest.fn();
        const snapshotRef = {
          current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
        };

        await render(
          <ActivityMapPreview activity={activity} snapshotRef={snapshotRef} snapshotReady={true} />
        );

        expect(requestSnapshot).toHaveBeenCalledWith(expect.objectContaining({ priority: false }));
      });

      it('deletes the superseded renders once the overridden one has landed', async () => {
        mockHasOverride = true;
        mockMapStyle = 'satellite';
        mockTerrain3DMode = 'always';

        await render(<ActivityMapPreview activity={activity} />);
        await act(() => mockSnapshotLanded?.());

        expect(mockDeleteSuperseded).toHaveBeenCalledWith('demo-1', 'satellite', true);
      });

      it('keeps every render for a card the athlete has not overridden', async () => {
        await render(<ActivityMapPreview activity={activity} />);
        await act(() => mockSnapshotLanded?.());

        expect(mockDeleteSuperseded).not.toHaveBeenCalled();
      });

      vaultIt('serves the cached flat render without queuing anything', async () => {
        const requestSnapshot = jest.fn();
        const snapshotRef = {
          current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
        };

        await render(
          <ActivityMapPreview activity={activity} snapshotRef={snapshotRef} snapshotReady={true} />
        );

        expect(requestSnapshot).not.toHaveBeenCalled();
      });
    });
  });

  describe('ActivityMapPreview.downgradedCardRequests', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 1);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 1);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 1);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: a feed card holding a flat stand-in for a drape that timed out.
     *
     * Expected behaviour: the stand-in is on screen from the first frame, since a
     * card is never blanked to redraw it, and the card asks the pool for the drape
     * anyway, marked as an upgrade so the pool can cap it.
     */

    /** The drape the card wants, against the flat stand-in it holds. */

    describe('a card too far from the viewport asks for nothing', () => {
      const { setVisibleRange } = require('@/features/activity/lib/previewRange');

      afterEach(() => {
        setVisibleRange(null);
        mockDowngraded = true;
      });

      it('asks when it is the card on screen', async () => {
        setVisibleRange({ first: 0, last: 2 });

        const { requestSnapshot } = await renderCard(1);

        expect(requestSnapshot).toHaveBeenCalled();
      });

      it('says nothing three screens down, where the list still mounts it', async () => {
        setVisibleRange({ first: 0, last: 2 });

        const { requestSnapshot } = await renderCard(11);

        expect(requestSnapshot).not.toHaveBeenCalled();
      });
    });

    describe('a card holding a stand-in serves it and still asks for the real one', () => {
      afterEach(() => {
        mockDowngraded = true;
      });

      it('asks again, marked as an upgrade', async () => {
        const { requestSnapshot } = await renderCard();

        expect(requestSnapshot).toHaveBeenCalledWith(
          expect.objectContaining({ activityId: 'demo-1', upgrade: true })
        );
      });

      vaultIt('keeps the stand-in on screen while it asks', async () => {
        const { tree } = await renderCard();

        expect(tree.getByTestId('activity-map-preview-ready-demo-1')).toBeTruthy();
      });

      it('asks for nothing once it holds the render it wanted', async () => {
        mockDowngraded = false;

        const { requestSnapshot } = await renderCard();

        expect(requestSnapshot).not.toHaveBeenCalled();
      });
    });
  });

  describe('ActivityMapPreview.feedCardFollowsSavedCamera', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 2);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 2);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 1);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 1);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: a feed card already drawn in 3D, and the athlete saves a new
     * camera angle for that activity from its detail view.
     *
     * Expected behaviour: the card asks for a render from the saved angle, and
     * after an undo asks again from the angle it had, without anything else about
     * the activity's map changing.
     */

    describe('a 3D feed card after a camera angle is saved', () => {
      beforeEach(async () => {
        loaded = false;
        await forgetCameraOverrides();
      });

      it('asks for a render from the saved angle', async () => {
        const requestSnapshot = await renderFeed();
        await waitFor(() => expect(loaded).toBe(true));
        await waitFor(() => expect(requestSnapshot).toHaveBeenCalled());
        const autoAngle = lastCamera(requestSnapshot);
        expect(autoAngle).not.toEqual(SAVED_ANGLE);

        await act(async () => choices.onCameraCapture(SAVED_ANGLE));

        await waitFor(() => expect(lastCamera(requestSnapshot)).toEqual(SAVED_ANGLE));
        expect(requestSnapshot).toHaveBeenLastCalledWith(
          expect.objectContaining({
            activityId: activityActivityMapPreviewFeedCardFollowsSavedCamera.id,
            cameraPinned: true,
          })
        );

        await act(async () => choices.undoCameraCapture());

        await waitFor(() => expect(lastCamera(requestSnapshot)).toEqual(autoAngle));
      });
    });
  });

  describe('ActivityMapPreview.feedCardIgnoresOtherRenderCompletion', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 3);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 3);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 2);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 2);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: a card on the light style while a render for the dark style, queued
     * before the style changed, finishes for the same activity.
     *
     * Expected behaviour: the card keeps the image of the style it is on, and does
     * not delete the files of the render it is showing.
     */

    // Stable across renders: a new function each render re-runs the card's effects.

    describe('a card and the renders that finish for its activity', () => {
      beforeEach(() => mockDeleteSuperseded.mockClear());

      it('ignores a completion for another style', async () => {
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardIgnoresOtherRenderCompletion}
          />
        );

        await act(() =>
          emitSnapshotComplete('demo-1', 'file:///demo-1_dark.jpg', {
            mapStyle: 'dark',
            is3D: false,
          })
        );

        expect(shownUri(tree)).toBe('file:///demo-1_light.jpg');
        expect(mockDeleteSuperseded).not.toHaveBeenCalled();
      });

      it('ignores a completion for the other mode', async () => {
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardIgnoresOtherRenderCompletion}
          />
        );

        await act(() =>
          emitSnapshotComplete('demo-1', 'file:///demo-1_light_3d.jpg', {
            mapStyle: 'light',
            is3D: true,
          })
        );

        expect(shownUri(tree)).toBe('file:///demo-1_light.jpg');
      });

      it('takes a completion for the style and mode it is on', async () => {
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardIgnoresOtherRenderCompletion}
          />
        );

        await act(() =>
          emitSnapshotComplete('demo-1', 'file:///fresh.jpg', { mapStyle: 'light', is3D: false })
        );

        expect(shownUri(tree)).toBe('file:///fresh.jpg');
        expect(mockDeleteSuperseded).toHaveBeenCalledWith('demo-1', 'light', false);
      });
    });
  });

  describe('ActivityMapPreview.feedCardReconnectRetry', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 4);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 4);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 3);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 3);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 1);
    });

    /**
     * Scenario: a feed card asks for its map while offline, the render fails for
     * want of tiles and the card settles on the no-map mark. Then the network
     * returns.
     *
     * Expected behaviour: the reconnect asks the pool again for a card in range
     * with no stored preview, and the card goes back to the spinner, rather than
     * keeping the mark until it remounts.
     */

    // One object, as the provider memoises it, so no effect re-runs on identity alone.

    describe('a feed card whose preview failed offline', () => {
      beforeEach(() => {
        mockOnline = true;
        mockStored = false;
        mockSnapshotFailed = null;
        setVisibleRange(null);
      });

      it('asks again on reconnect and goes back to the spinner', async () => {
        const { requestSnapshot, tree, rerender } = await failOffline();
        expect(requestSnapshot).toHaveBeenCalledTimes(1);
        expect(noMapMarks(tree)).toBe(1);

        mockOnline = true;
        await rerender();

        expect(requestSnapshot).toHaveBeenCalledTimes(2);
        expect(spinners(tree)).toBe(1);
        expect(noMapMarks(tree)).toBe(0);
      });

      vaultIt('asks once per reconnect, not on every render after it', async () => {
        const { requestSnapshot, rerender } = await failOffline();

        mockOnline = true;
        await rerender();
        await rerender();

        expect(requestSnapshot).toHaveBeenCalledTimes(2);
      });

      it('asks again on a second reconnect after failing again', async () => {
        const { requestSnapshot, rerender } = await failOffline();
        mockOnline = true;
        await rerender();

        mockOnline = false;
        await rerender();
        await act(() => mockSnapshotFailed?.());
        mockOnline = true;
        await rerender();

        expect(requestSnapshot).toHaveBeenCalledTimes(3);
      });

      vaultIt('does not ask on reconnect for a card that did not fail', async () => {
        mockOnline = false;
        const { requestSnapshot, rerender } =
          await renderCardActivityMapPreviewFeedCardReconnectRetry();

        mockOnline = true;
        await rerender();

        expect(requestSnapshot).toHaveBeenCalledTimes(1);
      });

      vaultIt('does not ask on reconnect for a card outside the preview range', async () => {
        setVisibleRange({ first: 0, last: 1 });
        mockOnline = false;
        const { requestSnapshot, tree, rerender } =
          await renderCardActivityMapPreviewFeedCardReconnectRetry(10);
        await act(() => mockSnapshotFailed?.());
        expect(requestSnapshot).not.toHaveBeenCalled();

        mockOnline = true;
        await rerender();

        expect(requestSnapshot).not.toHaveBeenCalled();
        expect(noMapMarks(tree)).toBe(1);
      });
    });
  });

  describe('ActivityMapPreview.feedCardWithoutPreview', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 5);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 5);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 4);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 4);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: a feed card whose basemap snapshot is not on disk.
     *
     * Expected behaviour: three outcomes and no fourth. Waiting spins, a terminal
     * failure shows the same "nothing to draw" mark a card with no GPS gets, and
     * neither of them draws a route line. The Skia line was a second rendering
     * path for a case the failover ladder now makes rare, so it was removed.
     *
     * A slow render is waiting, not failing: the card stays on the spinner until
     * the pipeline says it gave up.
     */

    /** Cached renders by `activityId_style_is3D`, the triple the card asks with. */

    /** Every Skia primitive the deleted route line drew. */

    describe('a feed card with no preview draws no route line', () => {
      beforeEach(() => {
        mockSnapshotFailed = null;
        mockCached.clear();
        jest.useFakeTimers();
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      vaultIt('spins while the render is pending', async () => {
        const tree = await render(
          <ActivityMapPreview activity={activityActivityMapPreviewFeedCardWithoutPreview} />
        );

        expect(tree.UNSAFE_queryAllByType(require('react-native').ActivityIndicator)).toHaveLength(
          1
        );
        expect(skiaNodeCount(tree)).toBe(0);
      });

      vaultIt(
        'keeps spinning when the render is merely slow, rather than calling it failed',
        async () => {
          const tree = await render(
            <ActivityMapPreview activity={activityActivityMapPreviewFeedCardWithoutPreview} />
          );

          await act(() => {
            jest.advanceTimersByTime(30_000);
          });

          expect(
            tree.UNSAFE_queryAllByType(require('react-native').ActivityIndicator)
          ).toHaveLength(1);
          expect(skiaNodeCount(tree)).toBe(0);
        }
      );

      vaultIt(
        'shows the no-map mark once the pipeline says it gave up, and never a line',
        async () => {
          const tree = await render(
            <ActivityMapPreview activity={activityActivityMapPreviewFeedCardWithoutPreview} />
          );

          await act(() => {
            mockSnapshotFailed?.();
          });

          expect(
            tree.UNSAFE_queryAllByType(require('react-native').ActivityIndicator)
          ).toHaveLength(0);
          expect(skiaNodeCount(tree)).toBe(0);
          const icons = tree.UNSAFE_getAllByType(MaterialCommunityIcons);
          expect(icons).toHaveLength(1);
          expect(icons[0].props.name).toBe('map-marker-off');
        }
      );
    });

    describe('a cached preview that will not decode', () => {
      const { ActivityIndicator, Image } = require('react-native');

      beforeEach(() => {
        mockSnapshotFailed = null;
        mockSnapshotDone = null;
        mockCached.clear();
        mockCached.add(mockKeyActivityMapPreviewFeedCardWithoutPreview('demo-1', 'light', false));
      });

      async function renderCachedCard() {
        const requestSnapshot = jest.fn();
        const snapshotRef = {
          current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
        };
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardWithoutPreview}
            snapshotRef={snapshotRef}
            snapshotReady={true}
          />
        );
        return { requestSnapshot, tree };
      }

      async function failImage(tree: Awaited<ReturnType<typeof render>>) {
        await act(() => {
          tree.UNSAFE_getByType(Image).props.onError({ nativeEvent: { error: 'decode failed' } });
        });
      }

      it('drops the broken entry from the cache', async () => {
        const { tree } = await renderCachedCard();

        await failImage(tree);

        const { deleteTerrainPreview } = require('@/features/maps/lib/storage/terrainPreviewCache');
        expect(deleteTerrainPreview).toHaveBeenCalledWith('demo-1', 'light', false);
        expect(
          mockCached.has(mockKeyActivityMapPreviewFeedCardWithoutPreview('demo-1', 'light', false))
        ).toBe(false);
      });

      it('asks the pool to draw it again, so the spinner has something to wait for', async () => {
        const { requestSnapshot, tree } = await renderCachedCard();
        expect(requestSnapshot).not.toHaveBeenCalled();

        await failImage(tree);

        expect(requestSnapshot).toHaveBeenCalledTimes(1);
        expect(requestSnapshot).toHaveBeenCalledWith(
          expect.objectContaining({ activityId: 'demo-1', mapStyle: 'light' })
        );
      });

      it('takes the no-map mark when the redrawn image fails too, rather than asking forever', async () => {
        const { requestSnapshot, tree } = await renderCachedCard();
        await failImage(tree);
        await act(() => {
          mockCached.add(mockKeyActivityMapPreviewFeedCardWithoutPreview('demo-1', 'light', false));
          mockSnapshotDone?.('file:///redrawn.jpg');
        });

        await failImage(tree);

        expect(requestSnapshot).toHaveBeenCalledTimes(1);
        expect(tree.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
        const icons = tree.UNSAFE_getAllByType(MaterialCommunityIcons);
        expect(icons).toHaveLength(1);
        expect(icons[0].props.name).toBe('map-marker-off');
      });
    });
  });

  describe('ActivityMapPreviewSmartStyle', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 6);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 6);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 1);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 5);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 2);
    });

    // Mock split: MapPreferencesContext, terrainPreviewCache and useMapPreviewCoordinates have their own factories
    /**
     * Scenario: the athlete's default map style is smart, and the feed card's activity either has
     * sharp regional imagery over it or has not.
     *
     * Expected behaviour: the card requests its snapshot under satellite where the engine says the
     * imagery is sharp, and under the fallback basemap where it is not or where the engine has no
     * verdict.
     */

    describe('a feed card under the smart style', () => {
      beforeEach(() => {
        mockFallback = 'theme';
      });

      it('is requested as satellite where imagery is sharp', async () => {
        expect(await requestedStyle(true)).toBe('satellite');
      });

      it('is requested as the theme basemap where imagery is not sharp', async () => {
        expect(await requestedStyle(false)).toBe('light');
      });

      it('is requested as the theme basemap where the engine has no verdict', async () => {
        expect(await requestedStyle(undefined)).toBe('light');
      });

      it('is requested as the chosen fallback basemap where imagery is not sharp', async () => {
        mockFallback = 'dark';
        expect(await requestedStyle(false)).toBe('dark');
      });
    });
  });

  describe('ActivityMapPreview.reliefCardCompass', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 0);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 8);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    beforeEach(() => {
      mockMapStyle = 'light';
      mockTerrain3DMode = 'smart';
      mockCameraOverride = null;
      mockHasOverride = false;
      mockSnapshotLanded = null;
      mockCached.clear();
      mockCached.add(mockKey('demo-1', 'light', false));
      mockGetEngine.mockReturnValue({
        getSyncStatus: jest.fn(() => ({
          state: 0,
          inFlight: 0,
          completed: 0,
          total: 3,
        })),
        subscribe: jest.fn(() => () => {}),
      } as unknown as ReturnType<typeof getEngine>);
    });

    /**
     * Scenario: a ride with 20 m of relief in smart mode. Smart mode draws 3D only
     * above 30 m, so the card is the flat basemap, drawn north-up.
     *
     * Expected behaviour: no compass, because the picture faces north. The camera
     * the analysis produced for the flat verdict still has a bearing, and the compass
     * must not read it.
     */
    it('draws no compass over a flat snapshot of a ride below the 3D relief', async () => {
      const { queryByTestId } = await render(<ActivityMapPreview activity={activity} />);

      expect(queryByTestId('activity-map-preview-ready-demo-1')).toBeTruthy();
      expect(queryByTestId('activity-map-preview-compass')).toBeNull();
    });
  });

  describe('ActivityMapPreview.reliefCard3DCompass', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 0);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 0);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 0);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    beforeEach(() => {
      mockMapStyle = 'light';
      mockTerrain3DMode = 'smart';
      mockCameraOverride = null;
      mockHasOverride = false;
      mockSnapshotLanded = null;
      mockCached.clear();
      mockCached.add(mockKey('demo-1', 'light', true));
      mockGetEngine.mockReturnValue({
        getSyncStatus: jest.fn(() => ({
          state: 0,
          inFlight: 0,
          completed: 0,
          total: 3,
        })),
        subscribe: jest.fn(() => () => {}),
      } as unknown as ReturnType<typeof getEngine>);
    });

    /** A ride with 1100 m of relief draws in 3D, so its compass turns with the camera. */
    it('draws the compass of a 3D snapshot that turns with its camera', async () => {
      mockPose = { bearing: 96, pitch: 35 };
      const { getByTestId } = await render(<ActivityMapPreview activity={activity} />);

      expect(getByTestId('activity-map-preview-compass')).toBeTruthy();
    });

    it('draws no compass on a 3D snapshot that reported no angle', async () => {
      mockPose = null;
      const { queryByTestId } = await render(<ActivityMapPreview activity={activity} />);

      expect(queryByTestId('activity-map-preview-compass')).toBeNull();
    });
  });
});

vaultDescribe('ActivityMapPreview', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/settings/stores/MapPreferencesContext', 5);
    useVariant('@/features/maps/lib/storage/terrainPreviewCache', 6);
    useVariant('@/features/maps/lib/terrainSnapshotEvents', 5);
    useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 6);
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  describe('ActivityMapPreview.feedCardOfflineSpinner', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 1);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 5);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 6);
    });

    /**
     * Scenario: the athlete scrolls the feed offline. No snapshot can be rendered,
     * because every rung of the ladder needs the network, but nothing says so
     * until a terminal failure arrives: the pipeline's staleness watchdog or the
     * failure event at the end of the retry ladder.
     *
     * Expected behaviour: an offline card starts on the settled "nothing to draw"
     * mark rather than a spinner that cannot resolve, and goes back to the spinner
     * when the network returns.
     */

    describe('a feed card with no preview, offline', () => {
      beforeEach(() => {
        mockOnline = true;
        mockSnapshotLandedActivityMapPreview = null;
      });

      it('shows the no-map mark from the first render rather than a spinner', async () => {
        mockOnline = false;
        const tree = await render(<ActivityMapPreview activity={activityActivityMapPreview2} />);

        expect(spinners(tree)).toBe(0);
        expect(noMapMarks(tree)).toBe(1);
      });

      it('still spins online, where the render is merely pending', async () => {
        const tree = await render(<ActivityMapPreview activity={activityActivityMapPreview2} />);

        expect(spinners(tree)).toBe(1);
        expect(noMapMarks(tree)).toBe(0);
      });

      it('goes back to the spinner when the network returns', async () => {
        mockOnline = false;
        const tree = await render(<ActivityMapPreview activity={activityActivityMapPreview2} />);
        expect(noMapMarks(tree)).toBe(1);

        // The component is memoised, and in the app the network reaches it through
        // context, which re-renders past a memo. The mock does not, so the rerender
        // moves a real prop to make the render happen.
        mockOnline = true;
        await act(async () => {
          await tree.rerender(
            <ActivityMapPreview activity={activityActivityMapPreview2} index={1} />
          );
        });

        expect(spinners(tree)).toBe(1);
        expect(noMapMarks(tree)).toBe(0);
      });

      it('draws the snapshot that lands while offline, rather than the mark', async () => {
        mockOnline = false;
        const tree = await render(<ActivityMapPreview activity={activityActivityMapPreview2} />);

        await act(() => {
          mockSnapshotLandedActivityMapPreview?.('file:///cached.jpg');
        });

        expect(noMapMarks(tree)).toBe(0);
        expect(spinners(tree)).toBe(0);
      });
    });
  });

  describe('ActivityMapPreview.feedCardTrackNotDownloaded', () => {
    beforeAll(() => {
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 1);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 7);
    });

    /**
     * Scenario: scroll the feed back past whatever the device has ingested. Every
     * ride there carries `latlng` in its `stream_types`, so the server says it has
     * a track, and the preview has no coordinates for it yet.
     *
     * Expected behaviour: that draws the download-pending mark, not the no-GPS one.
     * An indoor session with no track and a ride one sync away were the same
     * picture, and only the first of them is ever going to change.
     */

    /** The single icon the placeholder draws. */

    beforeEach(() => {
      read.coordinates = [];
      read.isLoading = false;
    });

    describe('a feed card whose track has not been downloaded', () => {
      it('draws the download-pending mark, not the no-GPS one', async () => {
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardTrackNotDownloaded(true)}
          />
        );

        expect(markOf(tree)).toBe('cloud-download-outline');
      });

      /** An indoor session has no track upstream and never will, which is settled. */
      it('keeps the no-GPS mark for an activity the server says has no track', async () => {
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardTrackNotDownloaded(false)}
          />
        );

        expect(markOf(tree)).toBe('map-marker-off');
      });

      /** A read still in flight is waiting, and waiting spins. */
      it('spins while the track read is still in flight', async () => {
        read.isLoading = true;
        const tree = await render(
          <ActivityMapPreview
            activity={activityActivityMapPreviewFeedCardTrackNotDownloaded(true)}
          />
        );

        expect(tree.UNSAFE_queryAllByType(require('react-native').ActivityIndicator)).toHaveLength(
          1
        );
      });
    });
  });

  describe('ActivityMapPreview.storedPose', () => {
    beforeAll(() => {
      useVariant('@/shared/native/engine', 1);
      useVariant('@/features/settings/stores/MapPreferencesContext', 0);
      useVariant('@/features/maps/lib/storage/terrainPreviewCache', 2);
      useVariant('@/features/maps/lib/terrainSnapshotEvents', 1);
      useVariant('@/features/activity/hooks/useMapPreviewCoordinates', 1);
      useVariant('veloqrs', 0);
      useVariant('react-native-iap', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/app/NetworkContext', 0);
    });

    /**
     * Scenario: the engine keeps one 3D angle per activity, and the card's stand-in, its drape and
     * the activity page all draw it. A feed row carries the angle once it is stored; an activity
     * with none asks the engine, which chooses it on the elevation grid.
     *
     * Expected behaviour: a stored angle is drawn by the stand-in and the drape and nothing is
     * asked. With none, the stand-in goes at once at the request angle and the drape waits for
     * the answer, at the answered angle, or at the request angle when the answer is none. A flat
     * card, a saved camera and a stored angle ask nothing, and an answer is held for the session.
     */

    const ask = engineActivities.resolveTerrainPose as unknown as jest.Mock;
    const requestCamera = calculateTerrainCamera(
      ALPINE_TRACK.map((p): [number, number] => [p.longitude, p.latitude]),
      [400, 900, 1500]
    ).camera;

    const hillRun = (terrainPose?: { bearing: number; pitch: number }) =>
      ({
        id: 'hill-run',
        sportType: 'Run',
        distance: 8000,
        elevationGain: 600,
        hasGps: true,
        terrainPose,
      }) as FeedCard;

    async function renderHillCard(card: FeedCard) {
      const requestSnapshot = jest.fn();
      const snapshotRef = {
        current: { requestSnapshot, retryFailed: jest.fn(), holdForScroll: jest.fn() },
      };
      const tree = await render(
        <ActivityMapPreview activity={card} snapshotRef={snapshotRef} snapshotReady={true} />
      );
      return { requestSnapshot, tree };
    }

    beforeEach(() => {
      forgetTerrainPoses();
      ask.mockReset();
      ask.mockImplementation(async () => undefined);
      mockTerrain3DMode = 'always';
      mockCameraOverride = null;
      mockHasOverride = false;
      mockMapStyle = 'light';
    });

    it('draws the stand-in and the drape at a stored angle and asks nothing', async () => {
      const { requestSnapshot } = await renderHillCard(hillRun({ bearing: 150, pitch: 30 }));
      await act(async () => {});

      expect(requestSnapshot).toHaveBeenCalledTimes(1);
      const sent = requestSnapshot.mock.calls[0][0];
      expect(sent).toEqual(
        expect.objectContaining({
          standIn: true,
          firstPaint: true,
          camera: { ...requestCamera, bearing: 150, pitch: 30 },
        })
      );
      // The pool queues the drape from this request once the stand-in is saved, at its angle.
      expect(sent.awaitsPose).toBeFalsy();
      expect(ask).not.toHaveBeenCalled();
    });

    describe('in a tall window with the side panel', () => {
      let dims: jest.SpyInstance;
      beforeEach(() => {
        const realGet = Dimensions.get.bind(Dimensions);
        const tall = { ...realGet('window'), width: 800, height: 1280 };
        dims = jest
          .spyOn(Dimensions, 'get')
          .mockImplementation((dim) => (dim === 'window' ? tall : realGet(dim)));
      });
      afterEach(() => dims.mockRestore());

      it('draws at the angle stored for the panel class and asks nothing', async () => {
        const card = {
          ...hillRun({ bearing: 150, pitch: 30 }),
          terrainPosePanel: { bearing: 40, pitch: 50 },
        } as FeedCard;
        const { requestSnapshot } = await renderHillCard(card);
        await act(async () => {});

        expect(requestSnapshot.mock.calls[0][0]).toEqual(
          expect.objectContaining({ camera: { ...requestCamera, bearing: 40, pitch: 50 } })
        );
        expect(ask).not.toHaveBeenCalled();
      });

      it('asks the engine for the panel class when only the phone angle is stored', async () => {
        await renderHillCard(hillRun({ bearing: 150, pitch: 30 }));
        await act(async () => {});

        expect(ask).toHaveBeenCalledWith('hill-run', 'panel');
      });
    });

    it('draws the stand-in at once at the request angle and the drape at the answered one', async () => {
      let answer: (pose: { bearing: number; pitch: number } | undefined) => void = () => {};
      ask.mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          })
      );
      const { requestSnapshot } = await renderHillCard(hillRun());

      expect(ask).toHaveBeenCalledWith('hill-run', 'sheet');
      expect(requestSnapshot).toHaveBeenCalledTimes(1);
      expect(requestSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({
          flat: true,
          standIn: true,
          awaitsPose: true,
          camera: requestCamera,
        })
      );

      await act(async () => answer({ bearing: 10, pitch: 60 }));

      expect(requestSnapshot).toHaveBeenCalledTimes(2);
      expect(requestSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({
          flat: false,
          standIn: false,
          camera: { ...requestCamera, bearing: 10, pitch: 60 },
        })
      );
    });

    it('draws the drape at the request angle when the engine has no angle to give', async () => {
      const { requestSnapshot } = await renderHillCard(hillRun());
      await act(async () => {});

      expect(requestSnapshot).toHaveBeenCalledTimes(2);
      expect(requestSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({ flat: false, standIn: false, camera: requestCamera })
      );
    });

    it('asks once for an activity and holds the answer for the session', async () => {
      ask.mockImplementation(async () => ({ bearing: 10, pitch: 60 }));
      const first = await renderHillCard(hillRun());
      await act(async () => {});
      first.tree.unmount();

      const { requestSnapshot } = await renderHillCard(hillRun());
      await act(async () => {});

      expect(ask).toHaveBeenCalledTimes(1);
      expect(requestSnapshot).toHaveBeenCalledTimes(1);
      expect(requestSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({
          standIn: true,
          firstPaint: true,
          camera: { ...requestCamera, bearing: 10, pitch: 60 },
        })
      );
    });

    it('keeps a saved camera over a stored angle and asks nothing', async () => {
      mockCameraOverride = SAVED_ANGLE;
      const { requestSnapshot } = await renderHillCard(hillRun({ bearing: 150, pitch: 30 }));
      await act(async () => {});

      expect(requestSnapshot).toHaveBeenLastCalledWith(
        expect.objectContaining({ camera: SAVED_ANGLE, cameraPinned: true })
      );
      expect(ask).not.toHaveBeenCalled();
    });

    it.each([
      ['a flat card', () => (mockTerrain3DMode = 'never'), undefined],
      ['a card with a saved camera', () => (mockCameraOverride = SAVED_ANGLE), undefined],
      ['a card with a stored angle', () => {}, { bearing: 150, pitch: 30 }],
    ])('runs no search for %s', async (_, arrange, stored) => {
      arrange();
      await renderHillCard(hillRun(stored));
      await act(async () => {});

      expect(ask).not.toHaveBeenCalled();
    });
  });
});
