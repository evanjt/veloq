import React from 'react';
import { AppState, View } from 'react-native';
import { act, render } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { MapSurface } from '@/features/maps/components/MapSurface';
import type { MapSurfaceRef } from '@/features/maps/components/MapSurface';
import {
  releaseMountedSurfaces,
  rebuildReleasedSurfaces,
} from '@/features/maps/lib/mapSurfaceRegistry';
import type { MapTerrainSpec } from '@/features/maps/lib/htmlBuilders';

type WebViewMessage = (event: { nativeEvent: { data: string } }) => void;

const mockInjected: string[] = [];
const mockReload = jest.fn();
const mockTheme = { isDark: true };
let mockOnMessage: WebViewMessage | null = null;
let mockAndroidLayerType: string | undefined;

jest.mock('react-native-webview', () => ({
  get WebView() {
    return mockWebView;
  },
}));

const mockWebView = React.forwardRef(function MockWebView(
  props: { onMessage: WebViewMessage; androidLayerType?: string },
  ref: React.Ref<{
    injectJavaScript: (script: string) => void;
    reload: () => void;
    stopLoading: () => void;
  }>
) {
  mockOnMessage = props.onMessage;
  mockAndroidLayerType = props.androidLayerType;
  React.useImperativeHandle(ref, () => ({
    injectJavaScript: (script: string) => mockInjected.push(script),
    reload: mockReload,
    stopLoading: () => {},
  }));
  return <View />;
});

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => mockTheme }));

const CAMERA = { center: [7.448, 46.949] as [number, number], zoom: 12 };

async function post(message: object): Promise<void> {
  await act(() => mockOnMessage?.({ nativeEvent: { data: JSON.stringify(message) } }));
}

beforeEach(() => {
  mockInjected.length = 0;
  mockReload.mockClear();
  mockOnMessage = null;
  mockTheme.isDark = true;
});

// Scenario: iOS Smart Invert is on, which inverts every view that does not opt out, so a map
// page drawn in a WebView would show its imagery and route hues as a negative.
// Expected behaviour: the WebView of the map surface sits inside a view that opts out, so the
// map is drawn as it is.
describe('a map surface under iOS Smart Invert', () => {
  function optsOutOfInvert(node: ReactTestInstance): boolean {
    for (let at: ReactTestInstance | null = node; at; at = at.parent) {
      if (at.props.accessibilityIgnoresInvertColors === true) return true;
    }
    return false;
  }

  beforeEach(() => {
    mockTheme.isDark = false;
  });

  vaultIt('keeps the map page out of the inversion', async () => {
    const { UNSAFE_root } = await render(
      <MapSurface mapStyle="satellite" initialCamera={CAMERA} sources={{}} layers={[]} />
    );

    expect(optsOutOfInvert(UNSAFE_root.findByType(mockWebView))).toBe(true);
  });
});

// Scenario: the process is a kill candidate in the background, and a 2D surface holds a MapLibre
// instance and every texture in it.
// Expected behaviour: the release reaches the page as a `map.remove()`, the surface then sends
// nothing to a page with no map, and the rebuild on the next foreground reloads the page, whose
// `mapReady` resends the whole spec.
describe('MapSurface under memory pressure', () => {
  const SOURCE = {
    track: {
      kind: 'geojson' as const,
      data: { type: 'FeatureCollection' as const, features: [] },
    },
  };

  function renderSurface(sources: typeof SOURCE | Record<string, never> = SOURCE) {
    return render(
      <MapSurface mapStyle="light" initialCamera={CAMERA} sources={sources} layers={[]} />
    );
  }

  it('tears the map down on release and sends nothing more until the rebuild', async () => {
    const view = await renderSurface();
    await post({ type: 'mapReady' });
    const sentBefore = mockInjected.length;
    expect(sentBefore).toBeGreaterThan(0);

    expect(releaseMountedSurfaces()).toBe(1);
    expect(mockInjected[mockInjected.length - 1]).toContain('map.remove()');

    mockInjected.length = 0;
    await view.rerender(
      <MapSurface mapStyle="light" initialCamera={CAMERA} sources={{}} layers={[]} />
    );
    expect(mockInjected).toEqual([]);

    expect(rebuildReleasedSurfaces()).toBe(1);
    expect(mockReload).toHaveBeenCalledTimes(1);

    await post({ type: 'mapReady' });
    expect(mockInjected.length).toBeGreaterThan(0);
    await view.unmount();
  });

  vaultIt('holds no offscreen hardware layer, which redraws whole on every pan frame', async () => {
    const view = await renderSurface();
    expect(mockAndroidLayerType).not.toBe('hardware');
    await view.unmount();
  });

  it('is forgotten by the registry once unmounted', async () => {
    const view = await renderSurface();
    await view.unmount();
    expect(releaseMountedSurfaces()).toBe(0);
  });

  it('reloads a page after it reports a native release on return', async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    const view = await renderSurface();
    await post({ type: 'mapReady' });
    mockInjected.length = 0;

    await post({ type: 'nativeMapReleased' });

    expect(mockInjected).toEqual([]);
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(rebuildReleasedSurfaces()).toBe(0);
    await view.unmount();
  });
});

// Scenario: a cluster tap asks the map surface for the cluster's leaves while the page is not
// ready, or while a live page never replies.
// Expected behaviour: the caller is handed the empty answer, at once when there is no page to ask
// and within the deadline when the page stays silent, so the tap handler behind the await goes on
// to its fallback.
describe('map surface requests always settle', () => {
  async function mount() {
    const surface = React.createRef<MapSurfaceRef>();
    const view = await render(
      <MapSurface ref={surface} mapStyle="light" initialCamera={CAMERA} sources={{}} layers={[]} />
    );
    return { surface, view };
  }

  const ready = () => post({ type: 'mapReady' });

  const clusterRequests = () => mockInjected.filter((script) => script.includes('cluster'));

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => jest.useRealTimers());

  it('answers empty at once, without asking, before the page is ready', async () => {
    const { surface, view } = await mount();

    await expect(surface.current!.getClusterLeaves('clusters', 7)).resolves.toEqual([]);
    await expect(surface.current!.getClusterExpansionZoom('clusters', 7)).resolves.toBeNull();
    await expect(surface.current!.queryFeatures([10, 10], ['clusters'])).resolves.toEqual([]);
    expect(clusterRequests()).toEqual([]);
    await view.unmount();
  });

  it('answers empty when a ready page never replies', async () => {
    const { surface, view } = await mount();
    await ready();

    const leaves = surface.current!.getClusterLeaves('clusters', 7);
    const zoom = surface.current!.getClusterExpansionZoom('clusters', 7);
    expect(clusterRequests()).toHaveLength(2);

    await act(() => jest.advanceTimersByTime(5000));

    await expect(leaves).resolves.toEqual([]);
    await expect(zoom).resolves.toBeNull();
    await view.unmount();
  });

  it('passes the page answer through when it replies in time', async () => {
    const { surface, view } = await mount();
    await ready();

    const zoom = surface.current!.getClusterExpansionZoom('clusters', 7);
    const requestId = /req_\d+/.exec(clusterRequests()[0])![0];
    await post({ type: 'clusterExpansionZoom', requestId, zoom: 13 });

    await expect(zoom).resolves.toBe(13);
    await view.unmount();
  });
});

// Scenario: a screen tilts its 2D map over the terrain by setting the surface's terrain, and the
// device has no elevation tiles.
// Expected behaviour: turning terrain on or off ships the terrain alone, with no source or layer
// re-sent, and the page's report that it has no elevation tiles reaches the caller with its
// reason.
describe('MapSurface terrain', () => {
  const SOURCES = {
    ride: { kind: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } },
  };
  const LAYERS = [{ id: 'ride-line', type: 'line' as const, source: 'ride' }];
  const TILTED: MapTerrainSpec = { exaggeration: 1.5, pitch: 60 };

  function surface(props: Partial<React.ComponentProps<typeof MapSurface>> = {}) {
    return (
      <MapSurface
        mapStyle="light"
        initialCamera={CAMERA}
        sources={SOURCES}
        layers={LAYERS}
        {...props}
      />
    );
  }

  const applied = () => mockInjected.filter((script) => script.includes('_veloq.apply('));

  vaultIt('ships terrain on and off alone, with no source or layer', async () => {
    const view = render(surface());
    await post({ type: 'mapReady' });
    mockInjected.length = 0;

    await act(() => view.rerender(surface({ terrain: TILTED })));

    expect(applied()).toHaveLength(1);
    expect(applied()[0]).toContain('"terrain":{"exaggeration":1.5,"pitch":60}');
    expect(applied()[0]).not.toContain('"sources"');
    expect(applied()[0]).not.toContain('"layers"');

    mockInjected.length = 0;
    await act(() => view.rerender(surface({ terrain: null })));

    expect(applied()).toHaveLength(1);
    expect(applied()[0]).toContain('"terrain":null');
  });

  vaultIt('sends the terrain with the whole spec when the page comes up', async () => {
    render(surface({ terrain: TILTED }));

    await post({ type: 'mapReady' });

    expect(applied()).toHaveLength(1);
    expect(applied()[0]).toContain('"terrain":{"exaggeration":1.5,"pitch":60}');
    expect(applied()[0]).toContain('"sources"');
  });

  vaultIt('hands the caller the page report of no elevation tiles', async () => {
    const onTerrainUnavailable = jest.fn();
    render(surface({ terrain: TILTED, onTerrainUnavailable }));
    await post({ type: 'mapReady' });

    await post({
      type: 'terrainUnavailable',
      reason: 'no terrain tiles: 4 failed, none delivered',
    });

    expect(onTerrainUnavailable).toHaveBeenCalledWith('no terrain tiles: 4 failed, none delivered');
  });
});
