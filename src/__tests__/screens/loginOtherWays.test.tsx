/**
 * Scenario: a signed-out athlete opens the sign-in screen for the first time.
 *
 * Expected behaviour: OAuth, Start without an account and Try demo are the sign-in buttons on
 * first paint. Restore, the API key and Garmin sit behind one row and mount only once it is pressed.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import LoginScreen from '@/app/login';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { initialiseI18n } from '@/i18n';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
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
  useQueryClient: () => ({ clear: jest.fn() }),
}));
jest.mock('@/features/auth/hooks/useApiKeyLogin', () => ({
  useApiKeyLogin: () => ({ handleApiKeyLogin: jest.fn(), isApiKeyLoading: false }),
}));
// The engine is closed on the login screen, so no record can be placed yet.
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => null,
  isEngineReady: () => false,
  getNativeModule: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
jest.mock('@/shared/storage/cacheFiles', () => ({
  ...jest.requireActual('@/shared/storage/cacheFiles'),
  restoreCopyUri: async (name: string) => `file:///cache/restores/${name}`,
}));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  useDebugStore.setState({ experimentalFeatures: {} });
});

describe('the sign-in screen', () => {
  vaultIt(
    'shows OAuth, the files start and demo on first paint, with the other ways behind one row',
    async () => {
      render(<LoginScreen />);

      expect(screen.getByTestId('login-oauth-button')).toBeTruthy();
      expect(screen.getByTestId('login-start-without-account-button')).toBeTruthy();
      expect(screen.getByTestId('login-demo-button')).toBeTruthy();
      expect(screen.getByTestId('login-other-ways-button')).toBeTruthy();
      expect(screen.queryByTestId('login-restore-button')).toBeNull();
      expect(screen.queryByTestId('login-apikey-section')).toBeNull();
      expect(screen.queryByTestId('login-apikey-input')).toBeNull();
    }
  );

  vaultIt('mounts the other ways once the row is pressed', async () => {
    render(<LoginScreen />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('login-other-ways-button'));
    });

    expect(screen.getByTestId('login-restore-button')).toBeTruthy();
    expect(screen.getByTestId('login-apikey-input')).toBeTruthy();
  });
});
