import { Alert } from 'react-native';
import { initialiseI18n } from '@/i18n';
import { act, renderHook } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { useOAuthLogin } from '@/features/auth/hooks/useOAuthLogin';
import { NET_DEADLINE_MS } from '@/shared/net/fetchWithDeadline';
import { handleOAuthCallback } from '@/features/auth/lib/oauth';
import { clearAccountData, clearAuthOnly } from '@/shared/storage';
import { useAuthStore } from '@/shared/app/AuthStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => require('@/__tests__/__shared__/i18nMock').fallbackOrKey(),
  ])
);

jest.mock('expo-web-browser', () => ({
  ...jest.requireActual('expo-web-browser'),
  openAuthSessionAsync: jest.fn(),
}));

jest.mock('expo-crypto', () => ({
  ...jest.requireActual('expo-crypto'),
  getRandomBytes: (length: number) => new Uint8Array(length),
  digestStringAsync: jest.fn().mockResolvedValue('fake-challenge'),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  CryptoEncoding: { BASE64: 'base64' },
}));

jest.mock('expo-linking', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-linking', [
    () => ({
      ...jest.requireActual('expo-linking'),
      parse: (url: string) => ({
        queryParams: Object.fromEntries(new URL(url).searchParams.entries()),
      }),
    }),
    () => jest.requireActual('expo-linking'),
  ])
);

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({}),
}));

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: () => jest.fn(),
}));

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      clearAccountData: jest.fn().mockResolvedValue(undefined),
      clearAuthOnly: jest.fn().mockResolvedValue(undefined),
    }),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
      removeSetting: jest.fn().mockResolvedValue(undefined),
      wipeListText: jest.fn(() => ''),
      clearAccountData: jest.fn().mockResolvedValue(undefined),
      clearAuthOnly: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('@/features/auth/lib/accountChange', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/auth/lib/accountChange', [
    () => ({
      getCachedAthleteId: jest.fn().mockResolvedValue(null),
      accountChangeAction: jest.fn().mockReturnValue('wipe'),
    }),
    () => ({
      getLibraryId: jest.fn(async () => null),
      getCachedAthleteId: jest.fn().mockResolvedValue(null),
      accountChangeAction: jest.fn().mockReturnValue('confirm-then-wipe'),
    }),
  ])
);

jest.mock('@/features/auth/lib/storedActivityCount', () => ({
  resolveStoredActivityCount: jest.fn(async () => 0),
}));

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useNetwork: () => ({ isOnline: mockIsOnline() }),
      useIsOnline: () => mockIsOnline(),
    }),
    () => ({
      useNetwork: () => ({ isOnline: true }),
      useIsOnline: () => true,
    }),
  ])
);

jest.mock('@/features/auth/lib/oauth', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/auth/lib/oauth',
    [
      () => jest.requireActual('@/features/auth/lib/oauth'),
      () => ({
        ...jest.requireActual('@/features/auth/lib/oauth'),
        isOAuthConfigured: () => true,
        handleOAuthCallback: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/features/auth/lib/pendingSignIn', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/auth/lib/pendingSignIn',
    [
      () => jest.requireActual('@/features/auth/lib/pendingSignIn'),
      () => ({
        ...jest.requireActual('@/features/auth/lib/pendingSignIn'),
        readPendingApiKey: jest.fn(async () => held.key),
        clearPendingApiKey: jest.fn(async () => {
          held.key = null;
        }),
      }),
    ],
    1
  )
);

const mockIsOnline = jest.fn(() => true);

const mockBrowser = jest.mocked(WebBrowser.openAuthSessionAsync);

const originalFetch = global.fetch;

const setError = jest.fn();

async function signIn() {
  const { result } = await renderHook(() => useOAuthLogin({ setError }));
  return result.current.handleOAuthLogin;
}

function shown(): string | null {
  const calls = setError.mock.calls;
  return calls.length === 0 ? null : calls[calls.length - 1][0];
}

function lastState(): string {
  const call = (global.fetch as jest.Mock).mock.calls[0];
  return JSON.parse(call[1].body).state;
}

const held: { key: string | null } = { key: null };

afterAll(settleVariants);

describe('useOAuthLogin.oauthSignInOffline', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('expo-linking', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/auth/lib/accountChange', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/features/auth/lib/oauth', 0);
    useVariant('@/features/auth/lib/pendingSignIn', 0);
  });

  /**
   * Scenario: signed out, in aeroplane mode, with the app in German, the athlete
   * taps the intervals.icu sign-in button. The proxy registration is a fetch, and
   * its failure reached the error slot as the platform's English text: "Network
   * request failed", or "Request timed out after 10s" on a connection that takes
   * the handshake and answers nothing.
   *
   * Expected behaviour: offline, nothing is asked and the slot says sign-in needs
   * a network. A fetch that fails, one that times out and a proxy that refuses
   * each show a translated message, never the error's own text.
   */

  // The parse only has to read query parameters off the callback URL.

  /** The last message the error slot was handed. */

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsOnline.mockReturnValue(true);
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    mockBrowser.mockResolvedValue({ type: 'cancel' } as WebBrowser.WebBrowserAuthSessionResult);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('asks nothing offline and says sign-in needs a network', async () => {
    mockIsOnline.mockReturnValue(false);
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockBrowser).not.toHaveBeenCalled();
    expect(shown()).toBe('login.oauthNeedsNetwork');
  });

  it('shows translated text when the proxy fetch fails in transport', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Network request failed'));
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe('login.oauthUnreachable');
    expect(mockBrowser).not.toHaveBeenCalled();
  });

  it('shows translated text when the proxy fetch runs out its deadline', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        })
    ) as unknown as typeof fetch;
    const handleOAuthLogin = await signIn();

    await act(async () => {
      const attempt = handleOAuthLogin();
      await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.interactive);
      await attempt;
    });

    expect(shown()).toBe('login.oauthUnreachable');
    expect(mockBrowser).not.toHaveBeenCalled();
  });

  vaultIt('shows translated text when the proxy refuses to register the state', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe('login.oauthProxyRefused');
    expect(mockBrowser).not.toHaveBeenCalled();
  });

  vaultIt('shows translated text when the proxy refuses to redeem the code', async () => {
    mockBrowser.mockImplementation(async () => ({
      type: 'success',
      url: `veloq://oauth/callback?success=true&code=fake&state=${lastState()}`,
    }));
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, status: 502 });
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe('login.oauthProxyRefused');
  });

  vaultIt('does not name the API key for a failure with no message', async () => {
    global.fetch = jest.fn().mockRejectedValue('dropped');
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe('login.oauthFailed');
  });

  vaultIt.each([
    ['access is denied', 'success=false&error=access_denied', 'login.oauthAccessDenied'],
    ['the proxy reports another error', 'success=false&error=invalid_request', 'login.oauthFailed'],
    ['the callback has no token or code', 'success=true', 'login.oauthInvalidCallback'],
    ['the callback omits its state', 'success=true&code=fake', 'login.oauthStateValidationFailed'],
    [
      'the callback has the wrong state',
      'success=true&code=fake&state=wrong',
      'login.oauthStateValidationFailed',
    ],
  ])('shows translated text when %s', async (_case, query, key) => {
    mockBrowser.mockResolvedValue({
      type: 'success',
      url: `veloq://oauth/callback?${query}`,
    });
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe(key);
  });

  vaultIt('shows translated text when the code exchange returns no token', async () => {
    mockBrowser.mockImplementation(async () => ({
      type: 'success',
      url: `veloq://oauth/callback?success=true&code=fake&state=${lastState()}`,
    }));
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true }),
      });
    const handleOAuthLogin = await signIn();

    await act(async () => {
      await handleOAuthLogin();
    });

    expect(shown()).toBe('login.oauthCodeExchangeFailed');
  });

  /** The state the flow registered with the proxy, read back off the request. */
});

describe('useOAuthLogin.refusedSignInDropsQueuedKey', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('expo-linking', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/auth/lib/accountChange', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/features/auth/lib/oauth', 1);
    useVariant('@/features/auth/lib/pendingSignIn', 1);
  });

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  /**
   * Scenario: a key typed offline is still queued when the athlete tries OAuth
   * over a library the device cannot name, and cancels the question about it.
   *
   * Expected behaviour: the refusal drops the queued key, as the API-key path's
   * own refusal does, so the next reconnect has nothing to sign its owner in with.
   */

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    held.key = 'queued-key';
    jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
      buttons?.find((button) => button.style === 'cancel')?.onPress?.();
    });
    useAuthStore.setState({ setOAuthCredentials: jest.fn().mockResolvedValue(undefined) });
    jest.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue({
      type: 'success',
      url: 'veloq://oauth/callback?code=fake',
    });
    jest.mocked(handleOAuthCallback).mockResolvedValue({
      access_token: 'token',
      token_type: 'Bearer',
      athlete_id: 'i-second',
    } as Awaited<ReturnType<typeof handleOAuthCallback>>);
  });

  it('drops the queued key when the athlete cancels the question about an unnamed library', async () => {
    const { result } = await renderHook(() => useOAuthLogin({ setError: jest.fn() }));

    await act(() => result.current.handleOAuthLogin());

    expect(held.key).toBeNull();
    expect(clearAccountData).not.toHaveBeenCalled();
    expect(clearAuthOnly).not.toHaveBeenCalled();
    expect(useAuthStore.getState().setOAuthCredentials).not.toHaveBeenCalled();
  });

  it('hands the refusal to the screen, so the queued banner goes with the key', async () => {
    const discardQueuedKey = jest.fn(async () => {
      held.key = null;
    });
    const { result } = await renderHook(() =>
      useOAuthLogin({ setError: jest.fn(), discardQueuedKey })
    );

    await act(() => result.current.handleOAuthLogin());

    expect(discardQueuedKey).toHaveBeenCalledTimes(1);
    expect(held.key).toBeNull();
  });
});
