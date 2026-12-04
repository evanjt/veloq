/**
 * Scenario: the athlete opens the other ways to sign in, taps connect with an API key and the
 * server refuses the key. A failed OAuth or demo start is a card-level error.
 *
 * Expected behaviour: an API key refusal sits beside its own field, where the athlete is
 * looking, and the card does not scroll. A card-level error sits at the top of the card, so
 * the screen scrolls back to it. An error above the fold is an error nobody sees.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import LoginScreen from '@/app/login';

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

let reportApiKeyError: ((message: string | null) => void) | null = null;
jest.mock('@/features/auth/hooks/useApiKeyLogin', () => ({
  useApiKeyLogin: ({ setError }: { setError: (message: string | null) => void }) => {
    reportApiKeyError = setError;
    return { handleApiKeyLogin: jest.fn(), isApiKeyLoading: false };
  },
}));

let reportCardError: ((message: string | null) => void) | null = null;
jest.mock('@/features/auth/hooks/useOAuthLogin', () => ({
  useOAuthLogin: ({ setError }: { setError: (message: string | null) => void }) => {
    reportCardError = setError;
    return { handleOAuthLogin: jest.fn(), isLoading: false };
  },
}));

const scrollTo = jest.fn();

beforeEach(() => {
  scrollTo.mockClear();
  jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
});

describe('a card-level login error', () => {
  it('scrolls the screen back to the top so the error is in view', async () => {
    await render(<LoginScreen />);

    await act(() => reportCardError?.('Sign in failed. Please try again.'));

    expect(screen.getByTestId('login-error-text')).toBeTruthy();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
  });

  it('does not scroll when there is no error', async () => {
    await render(<LoginScreen />);

    await act(() => reportCardError?.('Sign in failed. Please try again.'));
    scrollTo.mockClear();
    await act(() => reportCardError?.(null));

    expect(scrollTo).not.toHaveBeenCalled();
  });
});

describe('an API key refusal', () => {
  it('shows beside the API key field and leaves the card top alone', async () => {
    await render(<LoginScreen />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('login-other-ways-button'));
    });

    await act(() => reportApiKeyError?.('Invalid API key'));

    expect(screen.getByTestId('login-apikey-error')).toBeTruthy();
    expect(screen.queryByTestId('login-error-text')).toBeNull();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
