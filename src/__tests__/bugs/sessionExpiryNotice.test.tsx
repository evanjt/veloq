/**
 * Scenario: an OAuth token expires or is revoked, so the athlete is dropped
 * back to the login screen with a full database still on the device.
 *
 * Expected behaviour: the expiry is not dressed as a login failure. It gets
 * its own notice, that notice says the activities, sections and settings are
 * still here, and it names the athlete a sign-in will restore. A genuine
 * login failure keeps the red error slot to itself.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react-native';

import LoginScreen from '@/app/login';
import { useAuthStore } from '@/shared/app/AuthStore';
import { rememberCachedAthleteId, forgetCachedAthleteId } from '@/shared/storage/cachedAthleteId';

// The binding registers a TurboModule at import time. A hook on this screen's
// import path compares against one of its generated enums, so the stub is the
// module here.
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

jest.mock('react-i18next', () => {
  const en = jest.requireActual('@/i18n/locales/en-GB.json');
  const lookup = (key: string): unknown =>
    key
      .split('.')
      .reduce<unknown>((o, k) => (o == null ? o : (o as Record<string, unknown>)[k]), en);
  return {
    ...jest.requireActual('react-i18next'),
    useTranslation: () => ({
      t: (key: string, opts?: string | Record<string, unknown>) => {
        const raw = lookup(key);
        const options = typeof opts === 'object' && opts !== null ? opts : {};
        const fallback = typeof opts === 'string' ? opts : (options.defaultValue as string);
        let out = typeof raw === 'string' ? raw : (fallback ?? key);
        for (const [name, value] of Object.entries(options)) {
          out = out.replace(`{{${name}}}`, String(value));
        }
        return out;
      },
    }),
  };
});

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

jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));

// The engine is closed at the login screen on a cold start, so identity comes
// from the AsyncStorage mirror. That is the shape SB10 left behind.
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => null,
  isEngineReady: () => false,
}));

jest.mock('@/features/auth/hooks/useApiKeyLogin', () => ({
  useApiKeyLogin: () => ({ handleApiKeyLogin: jest.fn(), isApiKeyLoading: false }),
}));

let reportLoginError: ((message: string | null) => void) | null = null;
jest.mock('@/features/auth/hooks/useOAuthLogin', () => ({
  useOAuthLogin: ({ setError }: { setError: (message: string | null) => void }) => {
    reportLoginError = setError;
    return { handleOAuthLogin: jest.fn(), isLoading: false };
  },
}));

const ATHLETE = 'i123456';

beforeEach(async () => {
  reportLoginError = null;
  useAuthStore.setState({ sessionExpired: null });
  await forgetCachedAthleteId();
});

/**
 * The screen reads the cached athlete id before it can name anyone, so the
 * notice arrives on the microtask that read resolves on. Flushing it is
 * deterministic; polling for it with `waitFor` made the assertion a race
 * against however busy the machine was.
 */
async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function showExpiry() {
  useAuthStore.setState({ sessionExpired: 'signed_out' });
  await render(<LoginScreen />);
  await settle();
  expect(screen.getByTestId('login-session-notice')).toBeTruthy();
}

describe('a signed-out session', () => {
  it('does not use the login failure slot', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    expect(screen.queryByTestId('login-error-text')).toBeNull();
  });

  vaultIt('says the library is still on the device', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    expect(
      screen.getByText('Your activities, sections and settings are still on this device.')
    ).toBeTruthy();
  });

  vaultIt('names the athlete a sign-in restores', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    expect(screen.getByText(`Sign in again as ${ATHLETE} to get them back.`)).toBeTruthy();
  });

  vaultIt('still reassures when the mirror holds no athlete', async () => {
    await showExpiry();

    expect(
      screen.getByText('Your activities, sections and settings are still on this device.')
    ).toBeTruthy();
    expect(screen.getByText('Sign in again to get them back.')).toBeTruthy();
    expect(screen.queryByText(/as i/)).toBeNull();
  });

  /// A 401 is all the app has. It cannot tell an expiry from another device
  /// taking the credential, so it claims neither.
  vaultIt('claims neither an expiry nor a revocation the server never signalled', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    expect(screen.getByText('You have been signed out.')).toBeTruthy();
    expect(screen.queryByText(/expired/i)).toBeNull();
    expect(screen.queryByText(/revoked/i)).toBeNull();
  });

  it('clears the flag so a later visit to the screen is clean', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    expect(useAuthStore.getState().sessionExpired).toBeNull();

    await screen.unmount();
    await render(<LoginScreen />);
    await settle();
    expect(screen.queryByTestId('login-session-notice')).toBeNull();
  });
});

describe('a rejected API key', () => {
  async function showKeyRejected() {
    useAuthStore.setState({ sessionExpired: 'key_rejected' });
    await render(<LoginScreen />);
    await settle();
    expect(screen.getByTestId('login-session-notice')).toBeTruthy();
  }

  vaultIt('says the key was rejected rather than talking about a token', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showKeyRejected();

    expect(screen.getByText('Your API key was rejected.')).toBeTruthy();
    expect(screen.queryByText('You have been signed out.')).toBeNull();
  });

  vaultIt('keeps the reassurance the signed-out notice gives', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showKeyRejected();

    expect(
      screen.getByText('Your activities, sections and settings are still on this device.')
    ).toBeTruthy();
    expect(screen.getByText(`Sign in again as ${ATHLETE} to get them back.`)).toBeTruthy();
  });
});

describe('a login failure', () => {
  it('keeps the red error slot to itself', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await render(<LoginScreen />);

    await act(() => reportLoginError?.('Sign in failed. Please try again.'));

    expect(screen.getByTestId('login-error-text')).toHaveTextContent(
      'Sign in failed. Please try again.'
    );
    expect(screen.queryByTestId('login-session-notice')).toBeNull();
  });

  it('takes the slot back from a notice that came first', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await showExpiry();

    await act(() => reportLoginError?.('Sign in failed. Please try again.'));

    expect(screen.queryByTestId('login-session-notice')).toBeNull();
    expect(screen.getByTestId('login-error-text')).toHaveTextContent(
      'Sign in failed. Please try again.'
    );
  });

  it('does not survive an expiry that arrives after it', async () => {
    await rememberCachedAthleteId(ATHLETE);
    await render(<LoginScreen />);
    await act(() => reportLoginError?.('Sign in failed. Please try again.'));

    await act(() => useAuthStore.setState({ sessionExpired: 'signed_out' }));
    await settle();

    expect(screen.getByTestId('login-session-notice')).toBeTruthy();
    expect(screen.queryByTestId('login-error-text')).toBeNull();
  });
});
