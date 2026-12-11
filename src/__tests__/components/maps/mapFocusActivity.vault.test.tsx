/**
 * Scenario: the athlete picks an activity from the map's name search.
 *
 * Expected behaviour: the popup opens for it and the camera fits its bounds,
 * so a ride far from the current view is brought on screen.
 */

import { renderHook, act } from '@testing-library/react-native';
import React from 'react';

import { useMapHandlers } from '@/features/maps/components/regional/useMapHandlers';
import { useMapSelection } from '@/features/maps/hooks/useMapSelection';
import type { MapSurfaceRef } from '@/features/maps/components/MapSurface';
import type { ActivityBoundsItem } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/native/engine', () => ({ isEngineReady: () => true, getEngine: () => null }));
jest.mock('expo-location', () => ({
  ...jest.requireActual('expo-location'),
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const ventoux: ActivityBoundsItem = {
  id: 'a-ventoux',
  bounds: [
    [44.1, 5.2],
    [44.2, 5.3],
  ],
  type: 'Ride',
  name: 'Mont Ventoux',
  date: Date.UTC(2026, 3, 10, 8, 0, 0) / 1000,
  distance: 60_000,
  duration: 12_000,
};

async function mount(surface: Partial<MapSurfaceRef>) {
  const ref = { fitBounds: jest.fn(), setCamera: jest.fn(), ...surface } as MapSurfaceRef;
  const rendered = await renderHook(() => {
    const held = useMapSelection();
    const handlers = useMapHandlers({
      activities: [ventoux],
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
      currentZoomRef: { current: 8 },
      currentCenterRef: { current: [7, 46] },
      surfaceRef: { current: ref } as React.RefObject<MapSurfaceRef | null>,
      bearingAnim: { setValue: jest.fn() } as never,
      currentZoomLevel: { current: 8 },
      markUserInteracted: jest.fn(),
      setSpider: jest.fn(),
      fitPadding: FIT_PADDING,
    } as never);
    return { ...handlers, selection: held.selection };
  });
  return { rendered, ref };
}

const FIT_PADDING = { top: 150, right: 48, bottom: 420, left: 48 };

describe('handleFocusActivity', () => {
  it('opens the popup and fits the camera to the activity bounds', async () => {
    const { rendered, ref } = await mount({});

    await act(() => {
      rendered.result.current.handleFocusActivity(ventoux);
    });

    expect(rendered.result.current.selection).toEqual({
      kind: 'activity',
      selected: expect.objectContaining({ activity: ventoux, isLoading: false }),
    });
    expect(ref.fitBounds).toHaveBeenCalledTimes(1);
    expect((ref.fitBounds as jest.Mock).mock.calls[0][0]).toEqual({
      sw: [5.2, 44.1],
      ne: [5.3, 44.2],
    });
    expect((ref.fitBounds as jest.Mock).mock.calls[0][1]).toEqual(FIT_PADDING);
  });
});
