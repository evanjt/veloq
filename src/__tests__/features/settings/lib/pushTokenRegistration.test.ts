import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ensurePushTokenRegistered,
  getExpoPushToken,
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
    }),
    () => ({
      ...jest.requireActual('expo-notifications'),
      getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[abc]' })),
      getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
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

  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    tokenIs('ExponentPushToken[aaa]');
    global.fetch = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
  });

  it('registers the first time, when the server has been told nothing', async () => {
    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  vaultIt('makes no call on the next open with the same token', async () => {
    await ensurePushTokenRegistered(ATHLETE);
    (global.fetch as jest.Mock).mockClear();

    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).not.toHaveBeenCalled();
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

  it('writes nothing down when the registration is refused', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 401 })) as unknown as typeof fetch;
    await ensurePushTokenRegistered(ATHLETE);
    (global.fetch as jest.Mock).mockClear();

    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  vaultIt('does nothing at all when the device has no token to offer', async () => {
    (Notifications.getExpoPushTokenAsync as jest.Mock).mockRejectedValue(new Error('no token'));
    await ensurePushTokenRegistered(ATHLETE);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(await getExpoPushToken()).toBeNull();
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
