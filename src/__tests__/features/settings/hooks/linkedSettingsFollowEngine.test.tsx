/**
 * Scenario: a linked browser changes the theme, units or primary sport while
 * the app is running. Those stores read their row once at launch.
 *
 * Expected behaviour: a settings announcement makes each store show the
 * engine's new value without a second initialise, and the mirror a signed-out
 * launch reads follows for the mirrored key.
 */

import { act, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useLinkedSettingsFollowEngine } from '@/features/settings/hooks/useLinkedSettingsFollowEngine';
import { useThemePreferenceStore } from '@/shared/app/ThemeProvider';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';
import { useSportPreference } from '@/features/fitness/stores/SportPreferenceStore';
import { LINK_WRITABLE_SETTINGS } from '@/shared/storage/settingsRegistry';

const mockRows = new Map<string, string>();
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn(async (key: string) => mockRows.get(key) ?? null),
  setSetting: jest.fn(async () => true),
}));

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

const listeners: Record<string, (() => void)[]> = {};
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    subscribe: (event: string, cb: () => void) => {
      (listeners[event] ||= []).push(cb);
      return () => {
        listeners[event] = (listeners[event] || []).filter((l) => l !== cb);
      };
    },
  }),
}));
jest.mock('@/shared/native/useEngineReady', () => ({ useEngineReady: () => true }));

const settle = () => act(async () => {});

function Probe() {
  useLinkedSettingsFollowEngine();
  return null;
}

const shown: Record<string, () => string> = {
  'veloq-theme-preference': () => useThemePreferenceStore.getState().preference,
  'veloq-unit-preference': () => useUnitPreference.getState().unitPreference,
  'veloq-primary-sport': () => useSportPreference.getState().primarySport,
};
const changed: Record<string, string> = {
  'veloq-theme-preference': 'dark',
  'veloq-unit-preference': 'imperial',
  'veloq-primary-sport': 'Swimming',
};

beforeEach(() => {
  for (const key of Object.keys(listeners)) delete listeners[key];
  mockRows.clear();
  useThemePreferenceStore.setState({ preference: 'system', hydrated: true });
  useUnitPreference.setState({ unitPreference: 'auto', isLoaded: true });
  useSportPreference.setState({ primarySport: 'Cycling', isChosen: false, isLoaded: true });
});

it.each(LINK_WRITABLE_SETTINGS.map((e) => e.key))('follows the engine row of %s', async (key) => {
  await render(<Probe />);
  await settle();
  mockRows.set(key, changed[key]);

  await act(async () => {
    listeners.settings.forEach((cb) => cb());
  });

  await waitFor(() => expect(shown[key]()).toBe(changed[key]));
});

it('keeps the signed-out theme mirror in step', async () => {
  await render(<Probe />);
  await settle();
  mockRows.set('veloq-theme-preference', 'dark');

  await act(async () => {
    listeners.settings.forEach((cb) => cb());
  });

  await waitFor(async () =>
    expect(await AsyncStorage.getItem('veloq-theme-preference')).toBe('dark')
  );
});

it('leaves a store alone when its row did not move', async () => {
  mockRows.set('veloq-unit-preference', 'metric');
  await render(<Probe />);
  await settle();
  useUnitPreference.setState({ unitPreference: 'imperial' });
  mockRows.set('veloq-theme-preference', 'dark');

  await act(async () => {
    listeners.settings.forEach((cb) => cb());
  });

  await waitFor(() => expect(useThemePreferenceStore.getState().preference).toBe('dark'));
  expect(useUnitPreference.getState().unitPreference).toBe('imperial');
});

it('covers every setting the engine lets a browser write', () => {
  expect(LINK_WRITABLE_SETTINGS.map((e) => e.key).sort()).toEqual(Object.keys(changed).sort());
});
