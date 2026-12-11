/**
 * Scenario: an athlete wants the smart satellite style, and the basemap it
 * falls back to, from the Maps settings.
 *
 * Expected behaviour: the fallback row and the hint appear only while some
 * choice is smart, the hint names the basemap that stands in, and every locale
 * carries the words.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { MapPreferencesProvider, useMapPreferences } from '@/features/settings';
import { MapsSection } from '@/features/settings/components/MapsSection';
import { anyChoiceIsSmart } from '@/features/settings/lib/mapOverrides';
import { SUPPORTED_LOCALES } from '@/i18n';
import { getSetting } from '@/shared/storage';
import { resolvedLocale } from '../../i18n/resolvedLocale';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('@/features/settings/components/MapStylePreviewPicker', () => ({
  MapStylePreviewPicker: () => null,
}));

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, values?: unknown) =>
      typeof values === 'object' && values !== null && 'fallback' in values
        ? `[${key}|${String((values as { fallback: unknown }).fallback)}]`
        : `[${key}]`,
  }),
}));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async () => null),
  setSetting: jest.fn(async () => undefined),
  removeSetting: jest.fn(async () => undefined),
}));

function Gate({ children }: { children: React.ReactNode }) {
  const { isLoaded } = useMapPreferences();
  return isLoaded ? <>{children}</> : null;
}

function store(prefs: Record<string, unknown>) {
  (getSetting as jest.Mock).mockImplementation(async (key: string) =>
    key === 'veloq-map-preferences' ? JSON.stringify(prefs) : null
  );
}

function surface() {
  return render(
    <MapPreferencesProvider>
      <Gate>
        <MapsSection />
      </Gate>
    </MapPreferencesProvider>
  );
}

describe('the smart satellite setting', () => {
  it('shows no fallback row while no choice is smart', async () => {
    store({ defaultStyle: 'light' });
    const tree = surface();
    expect(await tree.findByTestId('terrain-3d-mode')).toBeTruthy();
    expect(tree.queryByTestId('smart-fallback')).toBeNull();
    expect(tree.queryByText(/smartSatelliteHint/)).toBeNull();
  });

  it('shows the row and a hint naming the chosen fallback while the default is smart', async () => {
    store({ defaultStyle: 'smart', smartFallback: 'dark' });
    const tree = surface();
    expect(await tree.findByTestId('smart-fallback')).toBeTruthy();
    expect(tree.getByText('[settings.smartSatelliteHint|[settings.dark]]')).toBeTruthy();
  });

  it('follows a changed fallback in the hint', async () => {
    store({ defaultStyle: 'smart', smartFallback: 'dark' });
    const tree = surface();
    fireEvent.press(await tree.findByTestId('smart-fallback-light'));
    await waitFor(() =>
      expect(tree.getByText('[settings.smartSatelliteHint|[settings.light]]')).toBeTruthy()
    );
  });

  it.each([
    ['a sport', { activityTypeStyles: { Ride: 'smart' } }],
    ['the Explore Map', { globalMapStyle: 'smart' }],
  ])('shows the row when only %s is smart', async (_name, extra) => {
    store({ defaultStyle: 'light', ...extra });
    const tree = surface();
    expect(await tree.findByTestId('smart-fallback')).toBeTruthy();
  });
});

describe('anyChoiceIsSmart', () => {
  const base = { defaultStyle: 'light', activityTypeStyles: {} } as const;

  it('is false when nothing is smart', () => {
    expect(anyChoiceIsSmart({ ...base, activityTypeStyles: { Ride: 'dark' } })).toBe(false);
  });

  it('is true for the default, a sport and the Explore Map', () => {
    expect(anyChoiceIsSmart({ ...base, defaultStyle: 'smart' })).toBe(true);
    expect(anyChoiceIsSmart({ ...base, activityTypeStyles: { Run: 'smart' } })).toBe(true);
    expect(anyChoiceIsSmart({ ...base, globalMapStyle: 'smart' })).toBe(true);
  });
});

describe('the smart satellite strings', () => {
  it.each(SUPPORTED_LOCALES.map((l) => [l]))('exist in %s', (locale) => {
    const settings = (resolvedLocale(locale) as unknown as Record<string, Record<string, string>>)
      .settings;
    expect(settings.smartSatellite).toBeTruthy();
    expect(settings.smartFallback).toBeTruthy();
    expect(settings.smartFallbackTheme).toBeTruthy();
    expect(settings.smartSatelliteHint).toContain('{{fallback}}');
  });
});
