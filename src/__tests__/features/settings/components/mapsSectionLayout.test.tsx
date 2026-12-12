/**
 * Scenario: the Maps screen hid its 3D choice behind a tap-to-cycle pill and always drew
 * fifteen per-sport controls.
 *
 * Expected behaviour: Off, Smart and Always show at once and a press picks one. Per-sport
 * choices sit behind one row that says how many are set.
 */

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';

import {
  MapPreferencesProvider,
  useMapPreferences,
} from '@/features/settings/stores/MapPreferencesContext';
import { MapsSection } from '@/features/settings/components/MapsSection';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/features/settings/components/MapStylePreviewPicker', () => ({
  MapStylePreviewPicker: () => null,
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockNavigate = jest.fn();
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (path: string) => mockNavigate(path),
}));

const mockStore = new Map<string, string>();
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setSetting: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  removeSetting: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

const PREFS_KEY = 'veloq-map-preferences';

function Gate() {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <MapsSection /> : null;
}

const screen = () => (
  <PaperProvider>
    <MapPreferencesProvider>
      <Gate />
    </MapPreferencesProvider>
  </PaperProvider>
);

beforeEach(() => {
  mockStore.clear();
  mockNavigate.mockClear();
  mockStore.set(
    PREFS_KEY,
    JSON.stringify({
      defaultStyle: 'light',
      activityTypeStyles: {},
      terrain3DMode: 'smart',
      terrain3DModeByType: {},
    })
  );
});

describe('the Maps screen', () => {
  it('shows every 3D choice, saves the one pressed and draws no per-sport control', async () => {
    const view = render(screen());
    await waitFor(() => expect(view.getByText('settings.terrain3DOff')).toBeTruthy());
    expect(view.getByText('settings.terrain3DSmart')).toBeTruthy();
    expect(view.getByText('settings.terrain3DAlways')).toBeTruthy();
    expect(view.queryByTestId('map-terrain-pill-Foot')).toBeNull();
    expect(view.queryByTestId('map-style-pill-explore')).toBeNull();

    await act(async () => {
      await fireEvent.press(view.getByText('settings.terrain3DAlways'));
    });
    expect(JSON.parse(mockStore.get(PREFS_KEY)!).terrain3DMode).toBe('always');
  });

  it('opens the per-activity screen from one row that counts the overrides', async () => {
    mockStore.set(
      PREFS_KEY,
      JSON.stringify({
        defaultStyle: 'light',
        activityTypeStyles: { Ride: 'dark' },
        terrain3DMode: 'smart',
        terrain3DModeByType: {},
      })
    );
    const view = render(screen());
    const row = await view.findByTestId('map-overrides-row');
    await act(async () => {
      await fireEvent.press(row);
    });
    expect(mockNavigate).toHaveBeenCalledWith('/map-overrides');
  });
});
