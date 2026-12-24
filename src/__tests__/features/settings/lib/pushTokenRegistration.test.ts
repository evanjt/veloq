import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { engine, remote } from 'veloqrs';
import {
  endPushRegistrationUnlessNeeded,
  ensurePushTokenRegistered,
  registerPushToken,
  unregisterPushToken,
} from '@/features/settings/lib/notifications/pushTokenRegistration';
import { testWebdavConnection } from '@/features/settings/lib/autobackup/backends/webdavBackend';
import { NET_DEADLINE_MS } from '@/shared/net/fetchWithDeadline';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-notifications', [
    () => ({
      ...jest.requireActual('expo-notifications'),
      getExpoPushTokenAsync: jest.fn(),
      setAutoServerRegistrationEnabledAsync: jest.fn(async () => undefined),
      unregisterForNotificationsAsync: jest.fn(async () => undefined),
    }),
    () => ({
      ...jest.requireActual('expo-notifications'),
      getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[abc]' })),
      getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
      setAutoServerRegistrationEnabledAsync: jest.fn(async () => undefined),
      unregisterForNotificationsAsync: jest.fn(async () => undefined),
    }),
  ])
);

jest.mock('expo-constants', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-constants', [
    () => ({
      ...jest.requireActual('expo-constants'),
      expoConfig: { extra: { eas: { projectId: 'p' } } },
    }),
    () => jest.requireActual('expo-constants'),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      getStoredCredentials: () => ({
        authMethod: 'oauth',
        apiKey: null,
        accessToken: 'token',
        athleteId: 'i900001',
      }),
    }),
    () => ({
      useAuthStore: { getState: () => ({ authMethod: 'oauth' }) },
      getStoredCredentials: () => ({
        apiKey: null,
        accessToken: 'token',
        authMethod: 'oauth',
        athleteId: 'i1',
      }),
    }),
  ])
);

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@react-native-async-storage/async-storage',
    [
      () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
      () => ({
        multiSet: jest.fn(async () => undefined),
        multiGet: jest.fn(async () => []),
        multiRemove: jest.fn(async () => undefined),
        getItem: jest.fn(async () => null),
        setItem: jest.fn(async () => undefined),
        removeItem: jest.fn(async () => undefined),
      }),
    ]
  )
);

jest.mock('@/features/settings/lib/autobackup/webdavConfig', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/webdavConfig',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/webdavConfig'),
      () => ({
        getWebdavConfig: () => ({ url: 'https://nas.example/dav', username: 'u', password: 'p' }),
        webdavConfigProblem: () => null,
        webdavCandidates: (url: string) =>
          jest
            .requireActual('@/features/settings/lib/autobackup/webdavConfig')
            .webdavCandidates(url),
        normaliseWebdavUrl: (url: string) => url,
      }),
    ]
  )
);

const Notifications = require('expo-notifications');

const ATHLETE = 'i900001';

const DAY_MS = 24 * 60 * 60 * 1000;

function tokenIs(value: string) {
  (Notifications.getExpoPushTokenAsync as jest.Mock).mockResolvedValue({ data: value });
}

function hungFetch(): jest.Mock {
  return jest.fn(
    (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
      })
  );
}

const realFetch = global.fetch;

afterAll(settleVariants);

describe('pushTokenRegistration.pushTokenRegistersOnChange', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('expo-constants', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: launch POSTed the same push token to auth.veloq.fit on every app
   * open. The record lives 30 days and a refresh path already throttles to once a
   * day, so every open past the first was a wasted network write.
   *
   * Expected behaviour: a token the server has not been told about goes up at
   * once; an unchanged one falls through to the daily refresh.
   */

  /** The keychain as the device holds it: what was written reads back. */
  const keychain = new Map<string, string>();

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    keychain.clear();
    jest
      .mocked(SecureStore.getItemAsync)
      .mockImplementation(async (key: string) => keychain.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key: string, value: string) => {
      keychain.set(key, value);
    });
    tokenIs('ExponentPushToken[aaa]');
    global.fetch = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
  });

  afterAll(() => {
    jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null);
    jest.mocked(SecureStore.setItemAsync).mockResolvedValue(undefined);
  });

  describe('the push key activity pushes are sealed under', () => {
    /**
     * Scenario: the worker seals an activity push for a row holding a push
     * key, and the native handlers and the task open it with the key the app
     * stored. The key reaches the worker only with the credential, since a
     * renewal on the release key alone leaves the row as it was.
     *
     * Expected behaviour: a random 32-byte key is written to the shared group
     * after first unlock and sent with the credential beside the release key;
     * the credential goes again while the key held has not gone with it; and a
     * registration that carried the credential lets plain pushes in again.
     */
    const bodyOf = (call: number) =>
      JSON.parse((global.fetch as jest.Mock).mock.calls[call][1].body);
    const headerOf = (call: number) => (global.fetch as jest.Mock).mock.calls[call][1].headers;

    async function dayLater(days = 1) {
      (global.fetch as jest.Mock).mockClear();
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + days * DAY_MS + 1);
      await ensurePushTokenRegistered(ATHLETE);
      jest.spyOn(Date, 'now').mockRestore();
    }

    it('sends a 32-byte key with the credential, kept in the shared group after first unlock', async () => {
      await ensurePushTokenRegistered(ATHLETE);

      const body = bodyOf(0);
      expect(body.pushKey).toMatch(/^[0-9a-f]{64}$/);
      expect(headerOf(0).Authorization).toBe('Bearer token');
      expect(SecureStore.setItemAsync).toHaveBeenCalledWith('veloq_push_key', body.pushKey, {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        accessGroup: 'group.com.veloq.app',
      });
    });

    it('keeps the key it holds through later registrations', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      const first = bodyOf(0).pushKey;
      (global.fetch as jest.Mock).mockClear();
      tokenIs('ExponentPushToken[ddd]');

      await ensurePushTokenRegistered(ATHLETE);

      expect(bodyOf(0).pushKey).toBe(first);
    });

    it('sends the credential again until the key held has gone with it', async () => {
      const write = jest.mocked(SecureStore.setItemAsync);
      write.mockImplementation(async (key: string, value: string) => {
        if (key === 'veloq_push_key') throw new Error('keychain refused');
        keychain.set(key, value);
      });
      await ensurePushTokenRegistered(ATHLETE);
      expect(bodyOf(0).pushKey).toBeUndefined();

      write.mockImplementation(async (key: string, value: string) => {
        keychain.set(key, value);
      });
      await dayLater();
      expect(headerOf(0).Authorization).toBe('Bearer token');
      expect(bodyOf(0).pushKey).toMatch(/^[0-9a-f]{64}$/);

      await dayLater(2);
      expect(headerOf(0).Authorization).toBeUndefined();
    });

    it('takes plain pushes again after each registration that carried the credential', async () => {
      const registered = jest.spyOn(engine, 'pushRegistered');
      try {
        await ensurePushTokenRegistered(ATHLETE);
        expect(registered).toHaveBeenCalledTimes(1);

        await dayLater();
        expect(headerOf(0).Authorization).toBeUndefined();
        expect(registered).toHaveBeenCalledTimes(1);

        global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as unknown as typeof fetch;
        tokenIs('ExponentPushToken[eee]');
        await ensurePushTokenRegistered(ATHLETE);
        expect(registered).toHaveBeenCalledTimes(1);
      } finally {
        registered.mockRestore();
      }
    });
  });

  it('registers the first time, when the server has been told nothing', async () => {
    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('registers again when the device token has changed', async () => {
    await ensurePushTokenRegistered(ATHLETE);
    (global.fetch as jest.Mock).mockClear();

    tokenIs('ExponentPushToken[bbb]');
    await ensurePushTokenRegistered(ATHLETE);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
    expect(body.token).toBe('ExponentPushToken[bbb]');
  });

  it('still refreshes an unchanged token once the day is up', async () => {
    await ensurePushTokenRegistered(ATHLETE);
    (global.fetch as jest.Mock).mockClear();

    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + DAY_MS + 1);
    await ensurePushTokenRegistered(ATHLETE);
    jest.spyOn(Date, 'now').mockRestore();

    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  describe('the credential goes only when the server holds no verified row', () => {
    /**
     * Scenario: the daily renewal re-sent the intervals.icu token although the
     * install's release key already proves its row.
     *
     * Expected behaviour: the first registration, a changed token or athlete, a
     * lapsed record and a record that predates the athlete bookkeeping carry the
     * credential; a renewal inside the row's life carries the key alone, and a
     * refusal does not make the phone fall back to the credential.
     */
    const headerOf = (call: number) => (global.fetch as jest.Mock).mock.calls[call][1].headers;
    const bodyOf = (call: number) =>
      JSON.parse((global.fetch as jest.Mock).mock.calls[call][1].body);

    async function dayLater(days = 1) {
      (global.fetch as jest.Mock).mockClear();
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + days * DAY_MS + 1);
      await ensurePushTokenRegistered(ATHLETE);
      jest.spyOn(Date, 'now').mockRestore();
    }

    it('sends the credential on the first registration', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });

    it('renews a day later with the release key and no credential', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      const firstKey = bodyOf(0).releaseKey;
      expect(firstKey).toEqual(expect.any(String));

      await dayLater();

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(headerOf(0).Authorization).toBeUndefined();
      expect(bodyOf(0).releaseKey).toBe(firstKey);
    });

    it('does not fall back to the credential when the server refuses the renewal', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as unknown as typeof fetch;

      await dayLater();
      await dayLater(2);

      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(headerOf(0).Authorization).toBeUndefined();
    });

    it('sends the credential again once the record is older than the row life', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      await dayLater(30);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });

    it('sends the credential once the last answer is past half the row life, since a renewal inside it writes nothing', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      await dayLater(13);
      expect(headerOf(0).Authorization).toBeUndefined();
      await dayLater(31);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });

    it('sends the credential on the day the row may already have lapsed after a long break', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 14 * DAY_MS);
      await ensurePushTokenRegistered(ATHLETE);
      jest.spyOn(Date, 'now').mockRestore();
      await dayLater(14 + 17);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });

    it('sends the credential when the token changed', async () => {
      await ensurePushTokenRegistered(ATHLETE);
      (global.fetch as jest.Mock).mockClear();
      tokenIs('ExponentPushToken[ccc]');
      await ensurePushTokenRegistered(ATHLETE);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });

    it('sends the credential for a record kept before athletes were recorded', async () => {
      await AsyncStorage.multiSet([
        ['veloq-push-token-registered', 'ExponentPushToken[aaa]'],
        ['veloq-push-token-refreshed-at', String(Date.now() - DAY_MS - 1)],
      ]);
      await ensurePushTokenRegistered(ATHLETE);
      expect(headerOf(0).Authorization).toBe('Bearer token');
    });
  });

  it('writes nothing down when the registration is refused', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as unknown as typeof fetch;
    await ensurePushTokenRegistered(ATHLETE);
    (global.fetch as jest.Mock).mockClear();

    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('pushTokenRegistration.unboundedTsFetches', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 1);
    useVariant('expo-constants', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@react-native-async-storage/async-storage', 1);
    useVariant('@/features/settings/lib/autobackup/webdavConfig', 1);
  });

  /**
   * Scenario: a connection that accepts the handshake and answers nothing. The
   * requests that stay in TypeScript had no deadline, so sign-in, the push token
   * registration and a WebDAV backup waited on the platform socket timeout.
   *
   * Expected behaviour: each one gives up at its ceiling and says what happened.
   * Asserted with fake timers, so the test measures the deadline rather than
   * waiting on it.
   */

  /** A socket that is open and silent: it answers only the abort. */

  afterEach(() => {
    global.fetch = realFetch;
    jest.useRealTimers();
  });

  describe('a request that never answers', () => {
    it('does not hold the push token registration open', async () => {
      const send = hungFetch();
      global.fetch = send as never;
      jest.useFakeTimers();

      const registered = registerPushToken('i1');
      await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.interactive);

      await expect(registered).resolves.toBe(false);
      expect(send).toHaveBeenCalled();
    });

    it('does not hold the unregister open either, which every sign-out waits on', async () => {
      const send = hungFetch();
      global.fetch = send as never;
      jest.useFakeTimers();

      const unregistered = unregisterPushToken('i1');
      await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.interactive);

      await expect(unregistered).resolves.toBe(false);
      expect(send).toHaveBeenCalled();
    });

    it('answers the WebDAV connection test with a failure rather than a spinner', async () => {
      global.fetch = hungFetch() as never;
      jest.useFakeTimers();

      const tested = testWebdavConnection();
      await jest.advanceTimersByTimeAsync(NET_DEADLINE_MS.interactive);

      await expect(tested).resolves.toEqual({ kind: 'transport' });
    });
  });
});

describe('pushTokenRegistration.endOfPush', () => {
  /**
   * Scenario: push is turned off or the athlete signs out, and the phone stays
   * registered with the push service, which posts every later token change.
   *
   * Expected behaviour: with neither push nor a linked browser needing the
   * token, auto registration is switched off and the device unregistered; a
   * live link keeps the token. Unregistering from the worker reads the cached
   * token without asking the push service for one.
   */
  beforeAll(() => {
    useVariant('expo-notifications', 0);
    useVariant('expo-constants', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@react-native-async-storage/async-storage', 0);
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    tokenIs('ExponentPushToken[aaa]');
    (remote.linkedRooms as jest.Mock).mockReturnValue([]);
    global.fetch = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('turns auto registration off and unregisters the device when nothing needs the token', async () => {
    await endPushRegistrationUnlessNeeded({ pushOn: false });
    expect(Notifications.setAutoServerRegistrationEnabledAsync).toHaveBeenCalledWith(false);
    expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it('does neither while a browser is linked', async () => {
    (remote.linkedRooms as jest.Mock).mockReturnValue(['room']);
    await endPushRegistrationUnlessNeeded({ pushOn: false });
    expect(Notifications.setAutoServerRegistrationEnabledAsync).not.toHaveBeenCalled();
    expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it('does neither while push is on', async () => {
    await endPushRegistrationUnlessNeeded({ pushOn: true });
    expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it('ends the registration when the worker unregister completes', async () => {
    await AsyncStorage.setItem('veloq-push-token-registered', 'ExponentPushToken[aaa]');
    await unregisterPushToken(ATHLETE);
    expect(Notifications.unregisterForNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it('keeps the device registered when the worker unregister leaves a link live', async () => {
    (remote.linkedRooms as jest.Mock).mockReturnValue(['room']);
    await AsyncStorage.setItem('veloq-push-token-registered', 'ExponentPushToken[aaa]');
    await unregisterPushToken(ATHLETE);
    expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it('leaves the token a later registration sent when a slow unregister settles', async () => {
    await AsyncStorage.setItem('veloq-push-token-registered', 'ExponentPushToken[aaa]');
    let release: (value: { ok: boolean; status: number }) => void = () => undefined;
    global.fetch = jest.fn(
      (url: string) =>
        new Promise((resolve) => {
          if (String(url).endsWith('/devices/unregister')) release = resolve;
          else resolve({ ok: true, status: 200 });
        })
    ) as unknown as typeof fetch;

    const off = unregisterPushToken(ATHLETE);
    await Promise.resolve();
    await registerPushToken(ATHLETE);
    release({ ok: true, status: 200 });
    await off;

    expect(Notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it('makes no push service token request when the token is cached', async () => {
    await AsyncStorage.setItem('veloq-push-token-registered', 'ExponentPushToken[aaa]');
    await unregisterPushToken(ATHLETE);
    expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });
});
