/**
 * Scenario: the athlete's default map style is smart, and the feed card's activity either has
 * sharp regional imagery over it or has not.
 *
 * Expected behaviour: the card requests its snapshot under satellite where the engine says the
 * imagery is sharp, and under the fallback basemap where it is not or where the engine has no
 * verdict.
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { ActivityMapPreview } from '@/features/activity/components/ActivityMapPreview';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

let mockFallback: 'theme' | 'light' | 'dark' = 'theme';

jest.mock('@/shared/app/NetworkContext', () => ({ useIsOnline: () => true }));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: mockFallback },
    getStyleForActivity: () => 'smart',
    getTerrain3DMode: () => 'never',
    getActivityCamera: () => undefined,
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
  hasTerrainPreview: () => false,
  isTerrainPreviewDowngraded: () => false,
  getTerrainPreviewUri: () => 'file:///nothing.jpg',
  isTerrainCacheInitialised: () => true,
  onTerrainCacheReady: () => () => {},
  deleteSupersededTerrainPreviews: jest.fn(),
}));

jest.mock('@/features/maps/lib/terrainSnapshotEvents', () => ({
  subscribeSnapshot: () => () => {},
  subscribeSnapshotFailure: () => () => {},
}));

jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  useMapPreviewCoordinates: () => ({
    coordinates: [
      { longitude: 8.7, latitude: 47.5 },
      { longitude: 8.72, latitude: 47.52 },
      { longitude: 8.74, latitude: 47.54 },
    ],
    altitude: [],
    isLoading: false,
  }),
}));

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
