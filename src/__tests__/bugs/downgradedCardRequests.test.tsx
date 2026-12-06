/**
 * Scenario: a feed card holding a flat stand-in for a drape that timed out.
 *
 * Expected behaviour: the stand-in is on screen from the first frame, since a
 * card is never blanked to redraw it, and the card asks the pool for the drape
 * anyway, marked as an upgrade so the pool can cap it.
 */

import React from 'react';
import { render } from '@testing-library/react-native';
import { ActivityMapPreview } from '@/features/activity/components/ActivityMapPreview';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

/** The drape the card wants, against the flat stand-in it holds. */
let mockDowngraded = true;

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'light',
    getTerrain3DMode: () => 'always',
    getActivityCamera: () => undefined,
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
  hasTerrainPreview: () => true,
  isTerrainPreviewDowngraded: () => mockDowngraded,
  getTerrainPreviewUri: () => 'file:///standin.jpg',
  isTerrainCacheInitialised: () => true,
  onTerrainCacheReady: () => () => {},
  deleteSupersededTerrainPreviews: jest.fn(),
}));

jest.mock('@/features/maps/lib/terrainSnapshotEvents', () => ({
  subscribeSnapshot: () => () => {},
  subscribeSnapshotFailure: () => () => {},
}));

const ALPINE_TRACK = [
  { longitude: 8.7, latitude: 47.5 },
  { longitude: 8.72, latitude: 47.52 },
  { longitude: 8.74, latitude: 47.56 },
];

jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  useMapPreviewCoordinates: () => ({
    coordinates: ALPINE_TRACK,
    altitude: [400, 900, 1500],
    isLoading: false,
  }),
}));

const activity = {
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
      activity={activity}
      index={index}
      snapshotRef={snapshotRef}
      snapshotReady={true}
    />
  );
  return { requestSnapshot, tree };
}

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
