import '@/composition/lifecycleRegistrations';
// Mock split: @/shared/native/engine, the push token registration and veloqrs differ at load from the variants authStore.test.ts already switches between
/**
 * Scenario: an athlete with notifications on, or with an unregister left
 * pending, signs out. The sign-out deletes the credential the unregister
 * proves the athlete with.
 *
 * Expected behaviour: the DELETE reaches the server carrying the credential
 * that was live when sign-out began. When it does not land, the request stays
 * pending and the next launch sends it with the install's release key, which
 * outlives the credential. An install holding no release key has nothing to
 * retry with, so the request is cleared and the athlete told once.
 */

import { Alert } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useAuthStore } from '@/shared/app/AuthStore';
import * as SecureStore from 'expo-secure-store';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { reconcilePushRegistrationOnLaunch } from '@/features/settings/lib/notifications/reconcilePushRegistration';

jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  getExpoPushTokenAsync: jest.fn(),
}));

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => null,
}));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
  setSettingThroughEngine: jest.fn().mockResolvedValue(true),
  removeSetting: jest.fn().mockResolvedValue(undefined),
}));

const mockPostNotice = jest.fn();
jest.mock('@/features/settings/lib/notifications/panelNotice', () => ({
  postPanelNotice: (...args: unknown[]) => mockPostNotice(...args),
}));

const mockFetch = jest.fn();
const realFetch = global.fetch;

const RELEASE_KEY = 'kiln-release-key';
let keychain: Map<string, string>;

beforeEach(() => {
  mockFetch.mockReset();
  mockPostNotice.mockReset();
  global.fetch = mockFetch as unknown as typeof fetch;
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  keychain = new Map([['veloq_push_release_key', RELEASE_KEY]]);
  (SecureStore.getItemAsync as jest.Mock).mockImplementation(
    async (key: string) => keychain.get(key) ?? null
  );
  (Notifications.getExpoPushTokenAsync as jest.Mock).mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve({ data: 'ExponentPushToken[abc]' }), 5))
  );
  useAuthStore.setState({
    athleteId: 'i12345',
    accessToken: 'live-token',
    apiKey: null,
    authMethod: 'oauth',
    isAuthenticated: true,
  });
  useNotificationPreferences.setState({
    enabled: true,
    privacyAccepted: true,
    pendingUnregister: false,
    pendingUnregisterAthleteId: null,
  });
});

afterEach(() => {
  global.fetch = realFetch;
  jest.restoreAllMocks();
});

function deleteCalls() {
  return mockFetch.mock.calls.filter(([, init]) => init?.method === 'DELETE');
}

describe('sign-out with notifications on', () => {
  it('sends the unregister with the credential that was live when it began', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    await useAuthStore.getState().clearCredentials();

    expect(deleteCalls()).toHaveLength(1);
    const [url, init] = deleteCalls()[0];
    expect(url).toContain('/devices/unregister');
    expect(init.headers.Authorization).toContain('live-token');
    expect(JSON.parse(init.body)).toEqual({
      athleteId: 'i12345',
      token: 'ExponentPushToken[abc]',
      releaseKey: RELEASE_KEY,
    });
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('retries a failed unregister at the next launch with the release key', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));

    await useAuthStore.getState().clearCredentials();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i12345');
    expect(Alert.alert).not.toHaveBeenCalled();

    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ ok: true, status: 200 });
    reconcilePushRegistrationOnLaunch();
    await waitForPendingToClear();

    expect(deleteCalls()).toHaveLength(1);
    const [, init] = deleteCalls()[0];
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({
      athleteId: 'i12345',
      token: 'ExponentPushToken[abc]',
      releaseKey: RELEASE_KEY,
    });
    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBeNull();
  });

  it('keeps the request pending when the launch retry is refused', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));
    await useAuthStore.getState().clearCredentials();

    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ ok: false, status: 503 });
    reconcilePushRegistrationOnLaunch();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(deleteCalls()).toHaveLength(1);
    expect(useNotificationPreferences.getState().pendingUnregister).toBe(true);
    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i12345');
  });

  it('clears the request and tells the athlete once when the install holds no release key', async () => {
    keychain.clear();
    mockFetch.mockRejectedValue(new Error('offline'));

    await useAuthStore.getState().clearCredentials();

    const prefs = useNotificationPreferences.getState();
    expect(prefs.pendingUnregister).toBe(false);
    expect(prefs.pendingUnregisterAthleteId).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(mockPostNotice).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});

describe('sign-out with an unregister already pending', () => {
  beforeEach(() => {
    useNotificationPreferences.setState({
      enabled: false,
      pendingUnregister: true,
      pendingUnregisterAthleteId: 'i12345',
    });
  });

  it('sends the pending unregister before the credential is deleted', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    await useAuthStore.getState().clearCredentials();

    expect(deleteCalls()).toHaveLength(1);
    expect(deleteCalls()[0][1].headers.Authorization).toContain('live-token');
    expect(useNotificationPreferences.getState().pendingUnregister).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('keeps it pending for the launch retry when it cannot land', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 503 });

    await useAuthStore.getState().clearCredentials();

    expect(useNotificationPreferences.getState().pendingUnregister).toBe(true);
    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i12345');
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('sign-out with a request pending for another athlete', () => {
  beforeEach(() => {
    useAuthStore.setState({ athleteId: 'i999' });
    useNotificationPreferences.setState({
      enabled: true,
      pendingUnregister: true,
      pendingUnregisterAthleteId: 'i12345',
    });
  });

  it('releases the athlete signing out, and the pending one beside it', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    await useAuthStore.getState().clearCredentials();

    const named = deleteCalls().map(([, init]) => JSON.parse(init.body).athleteId);
    expect(named).toEqual(['i999', 'i12345']);
    expect(useNotificationPreferences.getState().pendingUnregister).toBe(false);
  });

  it('keeps the signing-out athlete pending when its own release fails', async () => {
    mockFetch.mockRejectedValue(new Error('offline'));

    await useAuthStore.getState().clearCredentials();

    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i999');
  });
});

describe('sign-out with nothing registered', () => {
  it('makes no request and says nothing', async () => {
    useNotificationPreferences.setState({ enabled: false, pendingUnregister: false });

    await useAuthStore.getState().clearCredentials();

    expect(mockFetch).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

describe('sign-out while the push token lookup never settles', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('finishes within the interactive deadline and keeps the request for the launch retry', async () => {
    (Notifications.getExpoPushTokenAsync as jest.Mock).mockImplementation(
      () => new Promise(() => {})
    );

    let settled = false;
    const signingOut = useAuthStore
      .getState()
      .clearCredentials()
      .then(() => {
        settled = true;
      });
    await jest.advanceTimersByTimeAsync(11_000);
    await signingOut;

    expect(settled).toBe(true);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(deleteCalls()).toHaveLength(0);
    expect(useNotificationPreferences.getState().pendingUnregisterAthleteId).toBe('i12345');
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('sends no late unregister when the token arrives after the deadline', async () => {
    let deliverToken: (value: { data: string }) => void = () => {};
    (Notifications.getExpoPushTokenAsync as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          deliverToken = resolve;
        })
    );
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    const signingOut = useAuthStore.getState().clearCredentials();
    await jest.advanceTimersByTimeAsync(11_000);
    await signingOut;
    deliverToken({ data: 'ExponentPushToken[late]' });
    await jest.advanceTimersByTimeAsync(1_000);

    expect(mockFetch).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

async function waitForPendingToClear(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (!useNotificationPreferences.getState().pendingUnregister) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
