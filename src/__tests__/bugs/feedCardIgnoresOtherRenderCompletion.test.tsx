/**
 * Scenario: a card on the light style while a render for the dark style, queued
 * before the style changed, finishes for the same activity.
 *
 * Expected behaviour: the card keeps the image of the style it is on, and does
 * not delete the files of the render it is showing.
 */

import React from 'react';
import { act, render } from '@testing-library/react-native';
import { ActivityMapPreview } from '@/features/activity/components/ActivityMapPreview';
import { emitSnapshotComplete } from '@/features/maps/lib/terrainSnapshotEvents';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

const mockDeleteSuperseded = jest.fn();

// Stable across renders: a new function each render re-runs the card's effects.
const mockPreferences = {
  preferences: { smartFallback: 'theme' },
  getStyleForActivity: () => 'light',
  getTerrain3DMode: () => 'never',
  getActivityCamera: () => undefined,
  hasActivityOverride: () => true,
};
jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => mockPreferences,
}));

jest.mock('@/features/maps/lib/storage/terrainPreviewCache', () => ({
  hasTerrainPreview: () => true,
  isTerrainPreviewDowngraded: () => false,
  getTerrainPreviewUri: (id: string, style: string) => `file:///${id}_${style}.jpg`,
  isTerrainCacheInitialised: () => true,
  onTerrainCacheReady: () => () => {},
  deleteSupersededTerrainPreviews: (...args: unknown[]) => mockDeleteSuperseded(...args),
}));

const mockPreview = {
  coordinates: [
    { longitude: 8.7, latitude: 47.5 },
    { longitude: 8.72, latitude: 47.52 },
  ],
  altitude: [],
  isLoading: false,
};
jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  useMapPreviewCoordinates: () => mockPreview,
}));

const activity = { id: 'demo-1', sportType: 'Ride', hasGps: true } as FeedCard;

const shownUri = (tree: Awaited<ReturnType<typeof render>>) => {
  const { Image } = require('react-native');
  return tree.getByTestId('activity-map-preview-ready-demo-1').findByType(Image).props.source.uri;
};

describe('a card and the renders that finish for its activity', () => {
  beforeEach(() => mockDeleteSuperseded.mockClear());

  it('ignores a completion for another style', async () => {
    const tree = await render(<ActivityMapPreview activity={activity} />);

    await act(() =>
      emitSnapshotComplete('demo-1', 'file:///demo-1_dark.jpg', { mapStyle: 'dark', is3D: false })
    );

    expect(shownUri(tree)).toBe('file:///demo-1_light.jpg');
    expect(mockDeleteSuperseded).not.toHaveBeenCalled();
  });

  it('ignores a completion for the other mode', async () => {
    const tree = await render(<ActivityMapPreview activity={activity} />);

    await act(() =>
      emitSnapshotComplete('demo-1', 'file:///demo-1_light_3d.jpg', {
        mapStyle: 'light',
        is3D: true,
      })
    );

    expect(shownUri(tree)).toBe('file:///demo-1_light.jpg');
  });

  it('takes a completion for the style and mode it is on', async () => {
    const tree = await render(<ActivityMapPreview activity={activity} />);

    await act(() =>
      emitSnapshotComplete('demo-1', 'file:///fresh.jpg', { mapStyle: 'light', is3D: false })
    );

    expect(shownUri(tree)).toBe('file:///fresh.jpg');
    expect(mockDeleteSuperseded).toHaveBeenCalledWith('demo-1', 'light', false);
  });
});
