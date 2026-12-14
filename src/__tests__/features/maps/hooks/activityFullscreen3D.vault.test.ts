/**
 * Scenario: an activity with a PR section and a matched route.
 *
 * Expected behaviour: the layers hold the section portions and the matched
 * route, and the fullscreen markers are the PR ones, tagged as PR.
 */

import { renderHook } from '@testing-library/react-native';
import { useMapLayers } from '@/features/maps/hooks/useMapLayers';
import type { SectionOverlay } from '@/features/maps/components/ActivityMapView';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const track = Array.from({ length: 12 }, (_, i) => ({
  latitude: 46.948 + i * 0.001,
  longitude: 7.447 + i * 0.001,
}));

const overlays: SectionOverlay[] = [
  {
    id: 'ridge-climb',
    sectionPolyline: track.slice(1, 5),
    activityPortion: track.slice(1, 5),
    isPR: true,
  },
  { id: 'lake-loop', sectionPolyline: track.slice(6, 10), activityPortion: track.slice(6, 10) },
];

const matchedRoute = track;

async function renderLayers() {
  return (
    await renderHook(() =>
      useMapLayers({
        validCoordinates: track,
        coordinates: track,
        routeOverlay: matchedRoute,
        sectionOverlays: overlays,
        highlightIndex: null,
        activeTab: 'charts',
        mapStyle: 'light',
      })
    )
  ).result.current;
}

it('holds the section portions and the matched route', async () => {
  const layers = await renderLayers();

  expect(layers.consolidatedPortionsGeoJSON.features.length).toBeGreaterThan(0);
  expect(layers.overlayGeoJSON.type).toBe('Feature');
});

it('marks the fullscreen PR markers as PR', async () => {
  const { fullscreenPRMarkersGeoJSON } = await renderLayers();

  expect(fullscreenPRMarkersGeoJSON.features.map((f) => f.properties)).toEqual([
    expect.objectContaining({ sectionId: 'ridge-climb', isPR: true }),
  ]);
});

it('puts the fullscreen PR trophy where the inline one is', async () => {
  const { fullscreenPRMarkersGeoJSON, sectionMarkersGeoJSON } = await renderLayers();

  expect(sectionMarkersGeoJSON.features).toHaveLength(1);
  expect(fullscreenPRMarkersGeoJSON).toEqual(sectionMarkersGeoJSON);
});
