/**
 * Scenario: the saved ride's map sits inside a scroll view, and the athlete scrolls the page by
 * dragging over it.
 *
 * Expected behaviour: a map that is not interactive takes no pan, zoom or rotate, so the scroll
 * view keeps the drag. The live map and any other caller stay interactive by default.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { RecordingMap } from '@/features/recording/components/RecordingMap';
import type { MapSurfaceProps } from '@/features/maps/components/MapSurface';

const mockSurfaceProps: MapSurfaceProps[] = [];

jest.mock('@/features/maps/components/MapSurface', () => {
  const ReactActual = jest.requireActual<typeof React>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    MapSurface: ReactActual.forwardRef((props: MapSurfaceProps, _ref: React.Ref<unknown>) => {
      mockSurfaceProps.push(props);
      return <View testID="maplibre-map" />;
    }),
  };
});

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({ preferences: { defaultStyle: 'light' } }),
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => true,
}));
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());

const TRACK: [number, number][] = [
  [46.948, 7.447],
  [46.949, 7.448],
];

function last(): MapSurfaceProps {
  return mockSurfaceProps[mockSurfaceProps.length - 1];
}

beforeEach(() => {
  mockSurfaceProps.length = 0;
});

it('keeps a saved ride map from taking the drag when it is not interactive', async () => {
  await render(
    <RecordingMap coordinates={TRACK} currentLocation={null} fitBounds interactive={false} />
  );

  expect(last()).toEqual(
    expect.objectContaining({ scrollEnabled: false, zoomEnabled: false, rotateEnabled: false })
  );
});

it('leaves the live map interactive by default', async () => {
  await render(<RecordingMap coordinates={TRACK} currentLocation={null} />);

  expect(last()).toEqual(
    expect.objectContaining({ scrollEnabled: true, zoomEnabled: true, rotateEnabled: true })
  );
});
