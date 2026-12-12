import { renderHook, act } from '@testing-library/react-native';
import { FfiCallKind, validateCredentials, GarminKeyStatus, checkGarminKey } from 'veloqrs';
import { useApiKeyLogin } from '@/features/auth/hooks/useApiKeyLogin';
import { formatClockOrDate } from '@/shared/format/format';
import { useAuthStore } from '@/shared/app/AuthStore';
import { readPendingApiKey, signInPlan } from '@/features/auth/lib/pendingSignIn';
import * as WebBrowser from 'expo-web-browser';
import { useGarminLogin } from '@/features/auth/hooks/useGarminLogin';
import { useOAuthLogin } from '@/features/auth/hooks/useOAuthLogin';
import { handleOAuthCallback } from '@/features/auth/lib/oauth';
import { clearAccountData } from '@/shared/storage';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => ({
      ...require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      validateCredentials: jest.fn(),
    }),
    () => ({
      ...require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      validateCredentials: jest.fn(),
      checkGarminKey: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      clearAccountData: jest.fn(async () => undefined),
      clearAuthOnly: jest.fn(async () => undefined),
    }),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
      removeSetting: jest.fn().mockResolvedValue(undefined),
      clearAccountData: jest.fn(),
      clearAuthOnly: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('@/features/auth/lib/accountChange', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/auth/lib/accountChange', [
    () => ({
      getLibraryId: jest.fn(async () => null),
      accountChangeAction: jest.fn(() => 'keep'),
      settleBeforeNamingLibrary: jest.fn(async () => undefined),
      confirmAccountChange: jest.fn(async () => true),
      getCachedAthleteId: jest.fn(async () => null),
    }),
    () => ({
      getLibraryId: jest.fn(async () => null),
      getCachedAthleteId: jest.fn().mockResolvedValue('i-first'),
      accountChangeAction: jest.fn().mockReturnValue('wipe'),
      confirmAccountChange: jest.fn().mockResolvedValue(true),
      settleBeforeNamingLibrary: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('@/features/auth/lib/storedActivityCount', () => ({
  resolveStoredActivityCount: jest.fn(async () => 0),
}));

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => ({}),
}));

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useNetwork: () => ({ isOnline: true }),
      useIsOnline: () => true,
    }),
    () => ({
      useNetwork: () => ({ isOnline: mockIsOnline(), hasReading: mockHasReading() }),
      useIsOnline: () => mockIsOnline(),
    }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
  ])
);

jest.mock('@/features/auth/lib/pendingSignIn', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/auth/lib/pendingSignIn', [
    () => jest.requireActual('@/features/auth/lib/pendingSignIn'),
    () => {
      const actual = jest.requireActual('@/features/auth/lib/pendingSignIn');
      return {
        ...actual,
        savePendingApiKey: jest.fn(async (key: string) => {
          held.key = key;
        }),
        readPendingApiKey: jest.fn(async () => held.key),
        clearPendingApiKey: jest.fn(async () => {
          held.key = null;
        }),
      };
    },
    () => ({
      ...jest.requireActual('@/features/auth/lib/pendingSignIn'),
      readPendingApiKey: jest.fn(async () => null),
      clearPendingApiKey: jest.fn(async () => undefined),
    }),
  ])
);

jest.mock('expo-web-browser', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-web-browser', [
    () => jest.requireActual('expo-web-browser'),
    () => ({
      ...jest.requireActual('expo-web-browser'),
      openAuthSessionAsync: jest.fn(),
    }),
  ])
);

jest.mock('expo-crypto', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-crypto', [
    () => jest.requireActual('expo-crypto'),
    () => ({
      ...jest.requireActual('expo-crypto'),
      getRandomBytes: (length: number) => new Uint8Array(length),
      digestStringAsync: jest.fn().mockResolvedValue('fake-challenge'),
      CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
      CryptoEncoding: { BASE64: 'base64' },
    }),
  ])
);

jest.mock('@/shared/app/SyncDateRangeStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SyncDateRangeStore', [
    () => jest.requireActual('@/shared/app/SyncDateRangeStore'),
    () => ({
      useSyncDateRange: () => jest.fn(),
    }),
  ])
);

jest.mock('@/features/auth/lib/oauth', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/auth/lib/oauth', [
    () => jest.requireActual('@/features/auth/lib/oauth'),
    () => ({
      ...jest.requireActual('@/features/auth/lib/oauth'),
      isOAuthConfigured: () => true,
      handleOAuthCallback: jest.fn(),
    }),
  ])
);

const mockValidateCredentials = validateCredentials as jest.Mock;

const mockIsOnline = jest.fn(() => true);

const mockHasReading = jest.fn(() => true);

const held: { key: string | null } = { key: null };

const originalFetch = global.fetch;

const busy = Object.assign(new Error('busy'), { tag: 'Busy' });

afterAll(settleVariants);

describe('useApiKeyLogin.apiKeySignInWithoutEngine', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/auth/lib/accountChange', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/auth/lib/pendingSignIn', 0);
    useVariant('expo-web-browser', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/features/auth/lib/oauth', 0);
  });

  /**
   * Scenario: a fresh install. The layout opens the engine only once the athlete
   * is authenticated, so at the sign-in screen there is no engine at all. The
   * athlete pastes a valid API key.
   *
   * Expected behaviour: the key is checked against intervals.icu and the sign-in
   * succeeds. Checking it needs no database, so a closed engine must not turn a
   * good key into "Failed to connect", which it did on every fresh install since
   * the engine guard landed.
   */

  // The hook asks whether the radio is up before it asks the server, and this
  // case is about what happens when it is.

  // Declared after the mocks, not before: the factory is hoisted above every
  // `const` in this file, so a mock named up there is still undefined when it
  // runs and the module gets `undefined` where the function should be.

  describe('API key sign-in with no engine open', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Ok, id: '900001' });
      useAuthStore.setState({ setCredentials: jest.fn(async () => undefined) } as never);
    });

    async function signIn(key = 'a-valid-key') {
      const setError = jest.fn();
      const { result } = await renderHook(() => useApiKeyLogin({ setError }));
      await act(async () => {
        await result.current.handleApiKeyLogin(key);
      });
      return setError;
    }

    vaultIt('checks the key without an engine handle', async () => {
      await signIn();

      expect(mockValidateCredentials).toHaveBeenCalledWith('api_key', 'a-valid-key');
    });

    it('does not report a connection failure for a key the server accepted', async () => {
      const setError = await signIn();

      expect(setError).not.toHaveBeenCalledWith('login.connectionFailed');
    });

    it('signs the athlete in with the key', async () => {
      await signIn();

      expect(useAuthStore.getState().setCredentials).toHaveBeenCalledWith('a-valid-key', '900001');
    });

    it('still names a rejected key as invalid rather than as a connection failure', async () => {
      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Http, status: 401 });

      const setError = await signIn();

      expect(setError).toHaveBeenCalledWith('login.invalidApiKey');
    });

    it('says the service is busy until the refusal lifts, and keeps the key', async () => {
      const liftsAt = Date.UTC(2026, 10, 18, 15, 20);
      mockValidateCredentials.mockResolvedValue({
        kind: FfiCallKind.RateLimited,
        status: 429,
        retryAtMs: liftsAt,
      });

      const setError = await signIn();

      expect(setError).toHaveBeenCalledWith(
        `login.intervalsBusy:${JSON.stringify({ time: formatClockOrDate(liftsAt) })}`
      );
      expect(setError).not.toHaveBeenCalledWith('login.connectionFailed');
      expect(useAuthStore.getState().setCredentials).not.toHaveBeenCalled();
    });

    it('says the service is busy without a time when the refusal names none', async () => {
      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.RateLimited, status: 429 });

      const setError = await signIn();

      expect(setError).toHaveBeenCalledWith('login.intervalsBusyShortly');
      expect(setError).not.toHaveBeenCalledWith('login.connectionFailed');
    });

    it('says the service is busy for a deferral from the request budget', async () => {
      mockValidateCredentials.mockResolvedValue({
        kind: FfiCallKind.RateLimited,
        retryAtMs: Date.UTC(2026, 10, 18, 15, 20),
      });

      const setError = await signIn();

      expect(setError).toHaveBeenCalledWith(expect.stringContaining('login.intervalsBusy:'));
    });
  });
});

describe('useApiKeyLogin.offlineApiKeySignIn', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/auth/lib/accountChange', 0);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/auth/lib/pendingSignIn', 1);
    useVariant('expo-web-browser', 0);
    useVariant('expo-crypto', 0);
    useVariant('@/shared/app/SyncDateRangeStore', 0);
    useVariant('@/features/auth/lib/oauth', 0);
  });

  /**
   * Scenario: the athlete signs out on a plane. Both login paths make an
   * unconditional network round trip, so there is no way back into a device full
   * of their own data.
   *
   * Expected behaviour: the typed key is held, the screen says it will sign in
   * when the radio comes back, and nothing is marked authenticated on trust. The
   * real validation and the athlete-identity check run on the reconnect edge.
   */

  describe('what a sign-in attempt should do', () => {
    vaultIt('validates a key while the radio is up', () => {
      expect(signInPlan(true, 'a-key')).toBe('validate');
    });

    vaultIt('queues a key while the radio is down', () => {
      expect(signInPlan(false, 'a-key')).toBe('queue');
    });

    vaultIt('refuses an empty key either way', () => {
      expect(signInPlan(true, '   ')).toBe('empty');
      expect(signInPlan(false, '')).toBe('empty');
    });
  });

  describe('signing in with no network', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      held.key = null;
      mockIsOnline.mockReturnValue(true);
      mockHasReading.mockReturnValue(true);
      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Ok, id: '900001' });
      useAuthStore.setState({ setCredentials: jest.fn(async () => undefined) } as never);
    });

    async function login() {
      const setError = jest.fn();
      const { result } = await renderHook(() => useApiKeyLogin({ setError }));
      return { setError, result };
    }

    it('asks the network for nothing and signs nobody in', async () => {
      mockIsOnline.mockReturnValue(false);
      const { result } = await login();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-valid-key');
      });

      expect(mockValidateCredentials).not.toHaveBeenCalled();
      expect(useAuthStore.getState().setCredentials).not.toHaveBeenCalled();
    });

    it('holds the key and says it will sign in when the radio is back', async () => {
      mockIsOnline.mockReturnValue(false);
      const { result } = await login();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-valid-key');
      });

      expect(held.key).toBe('a-valid-key');
      expect(result.current.queuedMessage).toBe('login.queuedOffline');
    });

    it('runs the real check and signs in when the radio comes back', async () => {
      mockIsOnline.mockReturnValue(false);
      const { result, rerender } = await renderHookWithNetwork();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-valid-key');
      });

      mockIsOnline.mockReturnValue(true);
      await act(async () => {
        await rerender({});
      });

      expect(mockValidateCredentials).toHaveBeenCalledWith('api_key', 'a-valid-key');
      expect(useAuthStore.getState().setCredentials).toHaveBeenCalledWith('a-valid-key', '900001');
      expect(held.key).toBeNull();
    });

    it('drops a held key the server rejects, rather than retrying it for ever', async () => {
      mockIsOnline.mockReturnValue(false);
      const { setError, result, rerender } = await renderHookWithNetwork();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-stale-key');
      });

      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Http, status: 401 });
      mockIsOnline.mockReturnValue(true);
      await act(async () => {
        await rerender({});
      });

      expect(setError).toHaveBeenCalledWith('login.invalidApiKey');
      expect(held.key).toBeNull();
      expect(useAuthStore.getState().setCredentials).not.toHaveBeenCalled();
    });

    it('holds the key when the radio comes back and the server cannot be reached', async () => {
      mockIsOnline.mockReturnValue(false);
      const { result, rerender } = await renderHookWithNetwork();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-valid-key');
      });

      mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Http, status: 503 });
      mockIsOnline.mockReturnValue(true);
      await act(async () => {
        await rerender({});
      });

      expect(held.key).toBe('a-valid-key');
    });

    it('still validates straight away while the radio is up', async () => {
      const { result } = await login();

      await act(async () => {
        await result.current.handleApiKeyLogin('a-valid-key');
      });

      expect(mockValidateCredentials).toHaveBeenCalledWith('api_key', 'a-valid-key');
      expect(useAuthStore.getState().setCredentials).toHaveBeenCalledWith('a-valid-key', '900001');
      expect(held.key).toBeNull();
    });

    describe('before the network has been read', () => {
      beforeEach(() => {
        mockHasReading.mockReturnValue(false);
        mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Network });
      });

      it('holds a key whose check cannot reach the server, since online is only a seed', async () => {
        const { result } = await login();

        await act(async () => {
          await result.current.handleApiKeyLogin('a-valid-key');
        });

        expect(held.key).toBe('a-valid-key');
        expect(result.current.queuedMessage).toBe('login.queuedOffline');
      });

      it('does not hold a key the server refused', async () => {
        mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Http, status: 401 });
        const { result } = await login();

        await act(async () => {
          await result.current.handleApiKeyLogin('a-bad-key');
        });

        expect(held.key).toBeNull();
        expect(result.current.queuedMessage).toBeNull();
      });

      it('checks the held key when the first reading says online', async () => {
        const { result, rerender } = await renderHookWithNetwork();
        await act(async () => {
          await result.current.handleApiKeyLogin('a-valid-key');
        });

        mockValidateCredentials.mockResolvedValue({ kind: FfiCallKind.Ok, id: '900001' });
        mockHasReading.mockReturnValue(true);
        await act(async () => {
          await rerender({});
        });

        expect(useAuthStore.getState().setCredentials).toHaveBeenCalledWith(
          'a-valid-key',
          '900001'
        );
        expect(held.key).toBeNull();
      });
    });

    it('validates a held key once on an online relaunch', async () => {
      held.key = 'held-key';
      await login();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockValidateCredentials).toHaveBeenCalledTimes(1);
      expect(mockValidateCredentials).toHaveBeenCalledWith('api_key', 'held-key');
      expect(held.key).toBeNull();
    });

    it('shows a held key on an offline relaunch and lets the athlete discard it', async () => {
      held.key = 'held-key';
      mockIsOnline.mockReturnValue(false);
      const { result } = await login();
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.queuedMessage).toBe('login.queuedOffline');
      await act(async () => {
        await result.current.discardQueuedKey();
      });
      expect(held.key).toBeNull();
      expect(result.current.queuedMessage).toBeNull();
    });

    it('validates a held key when reconnection overlaps the first storage read', async () => {
      held.key = 'held-key';
      mockIsOnline.mockReturnValue(false);
      let finishRead: (value: string | null) => void = () => {};
      jest.mocked(readPendingApiKey).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          })
      );
      const { rerender } = await renderHookWithNetwork();
      mockIsOnline.mockReturnValue(true);
      await act(async () => {
        await rerender({});
      });
      await act(async () => {
        finishRead('held-key');
        await Promise.resolve();
      });
      expect(mockValidateCredentials).toHaveBeenCalledWith('api_key', 'held-key');
      expect(held.key).toBeNull();
    });

    it('does not validate a queued key discarded during its storage read', async () => {
      mockIsOnline.mockReturnValue(false);
      const { result, rerender } = await renderHookWithNetwork();
      await act(async () => {
        await result.current.handleApiKeyLogin('held-key');
      });
      let finishRead: (value: string | null) => void = () => {};
      jest.mocked(readPendingApiKey).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          })
      );
      mockIsOnline.mockReturnValue(true);
      await act(async () => {
        await rerender({});
      });
      await act(async () => {
        await result.current.discardQueuedKey();
        finishRead('held-key');
      });
      expect(mockValidateCredentials).not.toHaveBeenCalled();
      expect(held.key).toBeNull();
    });

    async function renderHookWithNetwork() {
      const setError = jest.fn();
      const { result, rerender } = await renderHook(() => useApiKeyLogin({ setError }), {
        initialProps: {},
      });
      return { setError, result, rerender };
    }
  });
});

describe('useApiKeyLogin.signInLibraryWipeFailure', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/auth/lib/accountChange', 1);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('react-i18next', 1);
    useVariant('@/features/auth/lib/pendingSignIn', 2);
    useVariant('expo-web-browser', 1);
    useVariant('expo-crypto', 1);
    useVariant('@/shared/app/SyncDateRangeStore', 1);
    useVariant('@/features/auth/lib/oauth', 1);
  });

  /**
   * Scenario: the athlete signs in as a different account, so the library on the
   * device has to be wiped first, and the wipe is refused because the database
   * is busy.
   *
   * Expected behaviour: every sign-in path says the library could not be cleared,
   * with the engine's own line for the failure. A connection or OAuth failure
   * message would send the athlete to retry the network.
   */

  afterAll(() => {
    global.fetch = originalFetch;
  });

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn().mockResolvedValue({ ok: true });
    jest.mocked(clearAccountData).mockRejectedValue(busy);
    useAuthStore.setState({
      setCredentials: jest.fn().mockResolvedValue(undefined),
      setOAuthCredentials: jest.fn().mockResolvedValue(undefined),
      setGarminCredentials: jest.fn().mockResolvedValue(undefined),
    } as never);
  });

  it('API key sign-in names the failed wipe, not a connection failure', async () => {
    jest
      .mocked(validateCredentials)
      .mockResolvedValue({ kind: FfiCallKind.Ok, id: 'i-second' } as never);
    const setError = jest.fn();
    const { result } = await renderHook(() => useApiKeyLogin({ setError }));

    await act(() => result.current.handleApiKeyLogin('a-valid-key'));

    expect(setError).toHaveBeenLastCalledWith('engine.failure.busy');
    expect(useAuthStore.getState().setCredentials).not.toHaveBeenCalled();
  });

  it('API key sign-in names a wipe failure that is not an engine error as failedToClear', async () => {
    jest
      .mocked(validateCredentials)
      .mockResolvedValue({ kind: FfiCallKind.Ok, id: 'i-second' } as never);
    jest.mocked(clearAccountData).mockRejectedValue(new Error('disk'));
    const setError = jest.fn();
    const { result } = await renderHook(() => useApiKeyLogin({ setError }));

    await act(() => result.current.handleApiKeyLogin('a-valid-key'));

    expect(setError).toHaveBeenLastCalledWith('alerts.failedToClear');
  });

  it('API key sign-in still reports an unreachable server as a connection failure', async () => {
    jest.mocked(validateCredentials).mockRejectedValue(new Error('offline'));
    const setError = jest.fn();
    const { result } = await renderHook(() => useApiKeyLogin({ setError }));

    await act(() => result.current.handleApiKeyLogin('a-valid-key'));

    expect(setError).toHaveBeenLastCalledWith('login.connectionFailed');
  });

  it('OAuth sign-in names the failed wipe, not an OAuth failure', async () => {
    jest.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValue({
      type: 'success',
      url: 'veloq://oauth/callback?code=fake',
    });
    jest.mocked(handleOAuthCallback).mockResolvedValue({
      access_token: 'token',
      token_type: 'Bearer',
      athlete_id: 'i-second',
    } as Awaited<ReturnType<typeof handleOAuthCallback>>);
    const setError = jest.fn();
    const { result } = await renderHook(() => useOAuthLogin({ setError }));

    await act(() => result.current.handleOAuthLogin());

    expect(setError).toHaveBeenLastCalledWith('engine.failure.busy');
    expect(useAuthStore.getState().setOAuthCredentials).not.toHaveBeenCalled();
  });

  it('Garmin sign-in names the failed wipe, not an unreachable key check', async () => {
    jest.mocked(checkGarminKey).mockResolvedValue({
      status: GarminKeyStatus.Connected,
      accountId: 'g-2',
    } as never);
    const setError = jest.fn();
    const { result } = await renderHook(() => useGarminLogin({ setError }));

    await act(() => result.current.handleGarminLogin('a-garmin-key'));

    expect(setError).toHaveBeenLastCalledWith('engine.failure.busy');
    expect(useAuthStore.getState().setGarminCredentials).not.toHaveBeenCalled();
  });
});
