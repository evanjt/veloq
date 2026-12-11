/**
 * Scenario: from zoom 11 up the global map draws one dot per activity, at its
 * start point, from the clustered source. A tap on it has to reach the activity
 * wherever its bounds centre is, and thirty rides starting at one garage have
 * to fan out.
 *
 * Expected behaviour: a tap on the start dot opens its activity, wherever the
 * activity's bounds centre is, and starts stacked on one another open a spider
 * of every activity under the finger.
 */

import { renderHook, act } from '@testing-library/react-native';
import React from 'react';

import { useMapHandlers } from '@/features/maps/components/regional/useMapHandlers';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import { UNCLUSTERED_POINT_LAYER_ID } from '@/features/maps/components/regional/regionalMapLayerSpecs';
import type { MapFeatureHit, MapSurfaceRef } from '@/features/maps/components/MapSurface';
import type { ActivityBoundsItem } from '@/types';

const mockGetGpsTrack = jest.fn((_id: string) => '');

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({ getGpsTrack: (id: string) => mockGetGpsTrack(id) }),
}));
jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

/** A loop whose bounds centre sits about 5 km north-east of where it starts. */
function ride(id: string, start: [number, number] = [46.5, 6.6]): ActivityBoundsItem {
  return {
    id,
    bounds: [
      [46.5, 6.6],
      [46.59, 6.73],
    ],
    type: 'Ride' as ActivityBoundsItem['type'],
    name: id,
    date: Date.UTC(2026, 8, 1, 6, 0, 0) / 1000,
    distance: 30_000,
    duration: 3_600,
    startPoint: start,
  };
}

function surface(): MapSurfaceRef {
  return {
    fitBounds: jest.fn(),
    setCamera: jest.fn(),
    resetOrientation: jest.fn(),
    queryFeatures: jest.fn(async () => []),
    queryViewportFeatures: jest.fn(async () => []),
    getClusterLeaves: jest.fn(async () => []),
    getClusterExpansionZoom: jest.fn(async () => null),
    projectPoints: jest.fn(async () => []),
  } as unknown as MapSurfaceRef;
}

async function mountHandlers(activities: ActivityBoundsItem[], zoom = 14) {
  const setSpider = jest.fn();
  const rendered = await renderHook(() => {
    // The selection comes back as the next render's prop, as the map screen holds it.
    const held = useMapSelection();
    const handlers = useMapHandlers({
      activities,
      selected: held.selected,
      select: held.select,
      dropSelection: held.dropSelection,
      chooseSection: jest.fn(),
      showActivities: true,
      setShowActivities: jest.fn(),
      showSections: true,
      setShowSections: jest.fn(),
      showRoutes: true,
      setShowRoutes: jest.fn(),
      userLocation: null,
      setUserLocation: jest.fn(),
      setLocationLoading: jest.fn(),
      currentZoomRef: { current: zoom },
      currentCenterRef: { current: [6.6, 46.5] },
      surfaceRef: { current: surface() } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: zoom },
      markUserInteracted: jest.fn(),
      setSpider,
    } as never);
    return { ...handlers, selection: held.selection };
  });
  mounted.push(rendered);
  return { rendered, setSpider };
}

/** The popup the held selection opens, or null when it holds no activity. */
function openedPopup(rendered: Awaited<ReturnType<typeof mountHandlers>>['rendered']) {
  const { selection } = rendered.result.current;
  return selection?.kind === 'activity' ? selection.selected : null;
}

const mounted: { unmount: () => void }[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  mockGetGpsTrack.mockReset().mockReturnValue('encoded');
});

afterEach(async () => {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
  mounted.splice(0).forEach((r) => r.unmount());
  jest.useRealTimers();
});

/** A start dot as the page reports it: longitude first, with its id and colour. */
function startHit(id: string, lngLat: [number, number]): MapFeatureHit {
  return {
    layerId: UNCLUSTERED_POINT_LAYER_ID,
    id: null,
    properties: { id, color: '#3B82F6' },
    geometry: { type: 'Point', coordinates: lngLat },
  };
}

function press(hits: MapFeatureHit[]) {
  return { coordinate: [6.6, 46.5], point: [100, 200], feature: hits[0], features: hits };
}

describe('a tap on the start dot at trace zoom', () => {
  it('opens that activity, though its bounds centre is kilometres away', async () => {
    const a1 = ride('a1');
    const { rendered, setSpider } = await mountHandlers([a1]);

    await act(async () => {
      rendered.result.current.handleSurfacePress(press([startHit('a1', [6.6, 46.5])]) as never);
    });

    expect(openedPopup(rendered)).toEqual(
      expect.objectContaining({ activity: a1, isLoading: false })
    );
    expect(setSpider).not.toHaveBeenCalledWith(
      expect.objectContaining({ leaves: expect.anything() })
    );
  });

  it('fans three starts at one garage out into a spider of all three', async () => {
    const rides = ['a1', 'a2', 'a3'].map((id) => ride(id));
    const { rendered, setSpider } = await mountHandlers(rides);

    await act(async () => {
      rendered.result.current.handleSurfacePress(
        press([
          startHit('a1', [6.6, 46.5]),
          startHit('a2', [6.60001, 46.5]),
          startHit('a3', [6.6, 46.50001]),
        ]) as never
      );
    });

    expect(openedPopup(rendered)).toBeNull();
    expect(setSpider).toHaveBeenCalledTimes(1);
    const spider = setSpider.mock.calls[0][0];
    expect(spider.center).toEqual([6.6, 46.5]);
    expect(spider.leaves.map((leaf: GeoJSON.Feature) => leaf.properties?.id).sort()).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
    // The spider draws each leaf in its own colour.
    expect(spider.leaves[0].properties.color).toBe('#3B82F6');
  });

  it('opens the one under the finger when a neighbour in the box is not stacked on it', async () => {
    const a1 = ride('a1');
    const a2 = ride('a2', [46.5, 6.6005]);
    const { rendered, setSpider } = await mountHandlers([a1, a2]);

    await act(async () => {
      rendered.result.current.handleSurfacePress(
        press([startHit('a1', [6.6, 46.5]), startHit('a2', [6.6005, 46.5])]) as never
      );
    });

    expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
    expect(setSpider).not.toHaveBeenCalledWith(
      expect.objectContaining({ leaves: expect.anything() })
    );
  });

  it('counts one activity reported twice across a tile edge as one', async () => {
    const a1 = ride('a1');
    const { rendered, setSpider } = await mountHandlers([a1]);

    await act(async () => {
      rendered.result.current.handleSurfacePress(
        press([startHit('a1', [6.6, 46.5]), startHit('a1', [6.6, 46.5])]) as never
      );
    });

    expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
    expect(setSpider).not.toHaveBeenCalledWith(
      expect.objectContaining({ leaves: expect.anything() })
    );
  });

  it('still opens the activity from a page that reports only the winning feature', async () => {
    const a1 = ride('a1');
    const { rendered } = await mountHandlers([a1]);
    const hit = startHit('a1', [6.6, 46.5]);

    await act(async () => {
      rendered.result.current.handleSurfacePress({
        coordinate: [6.6, 46.5],
        point: [100, 200],
        feature: hit,
      } as never);
    });

    expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
  });
});

describe('the popup after a tap on a start dot', () => {
  vaultIt('opens settled at once, without reading the track', async () => {
    const a1 = ride('a1');
    const { rendered } = await mountHandlers([a1]);

    await act(async () => {
      rendered.result.current.handleSurfacePress(press([startHit('a1', [6.6, 46.5])]) as never);
    });
    await act(async () => {
      jest.runOnlyPendingTimers();
    });

    expect(openedPopup(rendered)).toEqual(
      expect.objectContaining({ activity: a1, isLoading: false })
    );
    expect(mockGetGpsTrack).not.toHaveBeenCalled();
  });
});

describe('a tap below the handover, on the centre layer', () => {
  it('still opens the activity it names', async () => {
    const a1 = ride('a1');
    const { rendered } = await mountHandlers([a1], 10.5);

    await act(async () => {
      rendered.result.current.handleSurfacePress({
        coordinate: [6.6, 46.5],
        point: [100, 200],
        feature: {
          layerId: UNCLUSTERED_POINT_LAYER_ID,
          id: null,
          properties: { id: 'a1' },
          geometry: { type: 'Point', coordinates: [6.6, 46.5] },
        },
      } as never);
    });

    expect(openedPopup(rendered)).toEqual(expect.objectContaining({ activity: a1 }));
  });
});
