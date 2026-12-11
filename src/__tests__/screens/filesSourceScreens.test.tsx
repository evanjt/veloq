/**
 * Scenario: an athlete with no account opens the app. The sign-in screen offers
 * to fill the library from files or to link a browser, and Settings > Account
 * offers the ways to add an account later.
 *
 * Expected behaviour: each sign-in entry starts the files source and names the
 * screen to open over the tabs, a files library signs out to the sign-in screen
 * with its library kept beside Delete all data, and the connect rows leave the
 * files source for the sign-in screen.
 */

import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import LoginScreen from '@/app/login';
import AccountScreen from '@/app/account';
import { useAuthStore } from '@/shared/app/AuthStore';
import { takePostEntryRoute } from '@/shared/app/postEntryRoute';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { clearAccountData } from '@/shared/storage';
import { navigateTo } from '@/shared/app/navigation';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
const mockHandleOAuthLogin = jest.fn(async () => undefined);
jest.mock('@/features/auth/hooks/useOAuthLogin', () => ({
  useOAuthLogin: () => ({ handleOAuthLogin: mockHandleOAuthLogin, isLoading: false }),
}));
jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: jest.fn(),
}));
jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true }),
  useIsOnline: () => true,
}));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}), clear: jest.fn() }),
}));
jest.mock('@/shared/storage', () => ({
  ...jest.requireActual('@/shared/storage'),
  clearAccountData: jest.fn(),
}));
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => null,
  isEngineReady: () => false,
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: null }) }));

beforeEach(() => {
  takePostEntryRoute();
  useDebugStore.setState({ experimentalFeatures: {} });
  useAuthStore.setState({
    isLoading: false,
    isAuthenticated: false,
    isDemoMode: false,
    authMethod: null,
    athleteId: null,
  });
});

describe('the sign-in screen', () => {
  it('starts the files source from first paint, without opening the other ways', async () => {
    await render(<LoginScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('login-start-without-account-button'));
    });

    expect(useAuthStore.getState()).toMatchObject({
      isAuthenticated: true,
      authMethod: 'files',
      athleteId: null,
    });
    expect(takePostEntryRoute()).toBe('/import-collection');
  });

  it('offers the linked browser only while its switch is on, and asks for its screen', async () => {
    const off = await render(<LoginScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('login-other-ways-button'));
    });
    expect(off.queryByTestId('login-link-browser-button')).toBeNull();
    off.unmount();

    useDebugStore.setState({ experimentalFeatures: { remoteLink: true } });
    await render(<LoginScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('login-other-ways-button'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('login-link-browser-button'));
    });

    expect(useAuthStore.getState().authMethod).toBe('files');
    expect(takePostEntryRoute()).toBe('/linked-devices');
  });
});

describe('Settings > Account in a files library', () => {
  beforeEach(() => {
    useAuthStore.getState().enterFilesMode();
  });

  it('offers a sign-out that keeps the library beside Delete all data', async () => {
    await render(<AccountScreen />);

    expect(screen.getByTestId('settings-logout-button')).toBeTruthy();
    expect(screen.getByTestId('settings-logout-clear-button')).toBeTruthy();
    expect(screen.getByText('settings.deleteAllData')).toBeTruthy();
  });

  it('signs out to the sign-in screen without the wipe, and the library stays on the phone', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await render(<AccountScreen />);

      fireEvent.press(screen.getByTestId('settings-logout-button'));
      const buttons = alert.mock.calls[0][2];
      await act(async () => {
        buttons?.find((b) => b.style === 'destructive')?.onPress?.();
      });

      await waitFor(() =>
        expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null })
      );
      expect(clearAccountData).not.toHaveBeenCalled();
    } finally {
      alert.mockRestore();
    }
  });

  it('starts the intervals.icu sign-in from the row and stays in the files library until it resolves', async () => {
    await render(<AccountScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('settings-connect-intervals'));
    });

    expect(mockHandleOAuthLogin).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, authMethod: 'files' });
  });

  it('opens the sources screen from its row, so a library with no account can add a device source', async () => {
    await render(<AccountScreen />);

    fireEvent.press(screen.getByTestId('settings-nav-sources'));

    expect(navigateTo).toHaveBeenCalledWith('/sources');
  });

  it('opens the sign-in screen on the Garmin key field from Connect Garmin', async () => {
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
    const account = await render(<AccountScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('settings-connect-garmin'));
    });
    account.unmount();
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: false, authMethod: null });

    await render(<LoginScreen />);
    expect(screen.getByTestId('login-garmin-input')).toBeTruthy();
  });

  it('opens the Garmin section collapsed when the sign-in screen is reached any other way', async () => {
    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
    await render(<LoginScreen />);

    expect(screen.queryByTestId('login-garmin-input')).toBeNull();
  });

  it('offers Connect Garmin only while Garmin is switched on', async () => {
    const off = await render(<AccountScreen />);
    expect(off.queryByTestId('settings-connect-garmin')).toBeNull();
    off.unmount();

    useDebugStore.setState({ experimentalFeatures: { garminUpdate: true } });
    await render(<AccountScreen />);
    expect(screen.getByTestId('settings-connect-garmin')).toBeTruthy();
  });

  it('keeps every other account its plain sign-out', async () => {
    useAuthStore.setState({ authMethod: 'apiKey', isAuthenticated: true, athleteId: 'i1' });
    await render(<AccountScreen />);

    expect(screen.getByTestId('settings-logout-button')).toBeTruthy();
    expect(screen.queryByTestId('settings-connect-intervals')).toBeNull();
  });
});
