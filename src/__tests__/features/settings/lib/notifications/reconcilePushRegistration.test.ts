import {
  reconcilePushRegistrationAfterRestore,
  reconcilePushRegistrationOnForeground,
} from '@/features/settings/lib/notifications/reconcilePushRegistration';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => ({
        ensurePushTokenRegistered: (...a: unknown[]) => mockEnsure(...a),
        unregisterPushToken: (...a: unknown[]) => mockUnregister(...a),
        refreshPushTokenRegistration: jest.fn(),
        registerPushToken: jest.fn(),
      }),
      () => ({
        refreshPushTokenRegistration: (...a: unknown[]) => mockRefresh(...a),
        ensurePushTokenRegistered: jest.fn(),
        unregisterPushToken: jest.fn().mockResolvedValue(true),
        registerPushToken: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/features/settings/stores/NotificationPreferencesStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/stores/NotificationPreferencesStore',
    [
      () => ({
        getNotificationPreferences: () => mockPrefs(),
        resolvePendingUnregisterAthleteId: () => mockPendingFor(),
        retryPendingUnregister: (id: string) => mockRetry(id),
        initialiseNotificationPreferences: jest.fn(),
        useNotificationPreferences: { getState: () => ({ markPendingUnregister: mockMark }) },
      }),
      () => jest.requireActual('@/features/settings/stores/NotificationPreferencesStore'),
    ]
  )
);

jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: { getState: () => mockAuth() },
}));

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-notifications',
    [
      () => jest.requireActual('expo-notifications'),
      () => ({
        ...jest.requireActual('expo-notifications'),
        getPermissionsAsync: () => mockGetPermissions(),
        requestPermissionsAsync: jest.fn(),
      }),
    ],
    1
  )
);

const mockEnsure = jest.fn().mockResolvedValue(undefined);

const mockUnregister = jest.fn().mockResolvedValue(true);

const mockPrefs = jest.fn();

const mockPendingFor = jest.fn();

const mockRetry = jest.fn();

const mockMark = jest.fn();

const mockAuth = jest.fn();

const mockRefresh = jest.fn().mockResolvedValue(undefined);

const mockGetPermissions = jest.fn();

function given(enabled: boolean) {
  useNotificationPreferences.setState({
    enabled,
    privacyAccepted: true,
    pendingUnregister: false,
    pendingUnregisterAthleteId: null,
  });
}

afterAll(settleVariants);

describe('reconcilePushRegistration', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
    useVariant('expo-notifications', 0);
  });

  // Scenario: the root layout reconciles push registration on launch through the
  // settings barrel. Expected behaviour: the barrel exports every name the launch
  // path needs, and each branch runs without throwing.

  describe('reconcilePushRegistrationOnLaunch', () => {
    beforeEach(() => jest.clearAllMocks());

    vaultIt('is exported by the settings barrel', () => {
      const barrel = require('@/features/settings');
      expect(typeof barrel.reconcilePushRegistrationOnLaunch).toBe('function');
    });

    it('registers when notifications are on for a real session', () => {
      mockPrefs.mockReturnValue({ enabled: true });
      mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: false });
      const {
        reconcilePushRegistrationOnLaunch,
      } = require('@/features/settings/lib/notifications/reconcilePushRegistration');
      expect(() => reconcilePushRegistrationOnLaunch()).not.toThrow();
      expect(mockEnsure).toHaveBeenCalledWith('i1');
      expect(mockRetry).not.toHaveBeenCalled();
    });

    it('retries a pending unregister for the recorded athlete when notifications are off', () => {
      mockPrefs.mockReturnValue({ enabled: false });
      mockAuth.mockReturnValue({ athleteId: null, isDemoMode: false });
      mockPendingFor.mockReturnValue('i9');
      const {
        reconcilePushRegistrationOnLaunch,
      } = require('@/features/settings/lib/notifications/reconcilePushRegistration');
      expect(() => reconcilePushRegistrationOnLaunch()).not.toThrow();
      expect(mockRetry).toHaveBeenCalledWith('i9');
      expect(mockEnsure).not.toHaveBeenCalled();
    });

    vaultIt('does nothing when notifications are off and nothing is pending', () => {
      mockPrefs.mockReturnValue({ enabled: false });
      mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: false });
      mockPendingFor.mockReturnValue(null);
      const {
        reconcilePushRegistrationOnLaunch,
      } = require('@/features/settings/lib/notifications/reconcilePushRegistration');
      reconcilePushRegistrationOnLaunch();
      expect(mockRetry).not.toHaveBeenCalled();
      expect(mockEnsure).not.toHaveBeenCalled();
    });

    it('treats demo mode as signed out', () => {
      mockPrefs.mockReturnValue({ enabled: true });
      mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: true });
      mockPendingFor.mockReturnValue(null);
      const {
        reconcilePushRegistrationOnLaunch,
      } = require('@/features/settings/lib/notifications/reconcilePushRegistration');
      reconcilePushRegistrationOnLaunch();
      expect(mockEnsure).not.toHaveBeenCalled();
    });
  });
});

describe('reconcilePushRegistrationAfterRestore', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 0);
  });

  // Scenario: a restore brings back a switch that reads off while this device's
  // token is still registered. Expected behaviour: the token is unregistered, and
  // a failed request is recorded for the launch retry.

  beforeEach(() => {
    jest.clearAllMocks();
    mockPendingFor.mockReturnValue(null);
    mockRetry.mockResolvedValue(undefined);
  });

  it('unregisters when the restored switch is off for a signed-in athlete', async () => {
    mockPrefs.mockReturnValue({ enabled: false });
    mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: false });

    await reconcilePushRegistrationAfterRestore();

    expect(mockMark).toHaveBeenCalledWith('i1');
    expect(mockRetry).toHaveBeenCalledWith('i1');
  });

  it('leaves a restored switch that is on to the launch registration', async () => {
    mockPrefs.mockReturnValue({ enabled: true });
    mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: false });

    await reconcilePushRegistrationAfterRestore();

    expect(mockMark).not.toHaveBeenCalled();
    expect(mockRetry).not.toHaveBeenCalled();
  });

  it('does nothing without a signed-in athlete', async () => {
    mockPrefs.mockReturnValue({ enabled: false });
    mockAuth.mockReturnValue({ athleteId: null, isDemoMode: false });

    await reconcilePushRegistrationAfterRestore();

    expect(mockMark).not.toHaveBeenCalled();
    expect(mockRetry).not.toHaveBeenCalled();
  });

  it('does nothing for a session that registers no token', async () => {
    mockPrefs.mockReturnValue({ enabled: false });
    mockAuth.mockReturnValue({ athleteId: 'i1', isDemoMode: true });

    await reconcilePushRegistrationAfterRestore();

    expect(mockRetry).not.toHaveBeenCalled();
  });
});

describe('foregroundKeepsNotificationChoice', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('@/features/settings/stores/NotificationPreferencesStore', 1);
    useVariant('expo-notifications', 1);
  });

  /**
   * Scenario: the athlete has notifications on, turns them off for the app in
   * system settings, and comes back. Later they turn them on again there.
   *
   * Expected behaviour: the return leaves the athlete's own choice standing and
   * keeps the token unregistered from nothing, so a re-grant in system settings
   * brings notifications back without a visit to the switch. The token is
   * refreshed only while the system allows them.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuth.mockReturnValue({ athleteId: 'a1', isDemoMode: false });
  });

  it('keeps the choice when the system setting is off', async () => {
    given(true);
    mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: false });

    await reconcilePushRegistrationOnForeground();

    expect(useNotificationPreferences.getState().enabled).toBe(true);
    expect(useNotificationPreferences.getState().pendingUnregister).toBe(false);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('refreshes the token once the system setting is back on', async () => {
    given(true);
    mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: true });
    await reconcilePushRegistrationOnForeground();

    mockGetPermissions.mockResolvedValue({ status: 'granted', canAskAgain: true });
    await reconcilePushRegistrationOnForeground();

    expect(useNotificationPreferences.getState().enabled).toBe(true);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledWith('a1');
  });

  it('reads nothing while the athlete has notifications off', async () => {
    given(false);

    await reconcilePushRegistrationOnForeground();

    expect(mockGetPermissions).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('refreshes nothing without a signed-in athlete', async () => {
    given(true);
    mockAuth.mockReturnValue({ athleteId: null, isDemoMode: false });
    mockGetPermissions.mockResolvedValue({ status: 'granted', canAskAgain: true });

    await reconcilePushRegistrationOnForeground();

    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('leaves the choice alone when the read fails', async () => {
    given(true);
    mockGetPermissions.mockRejectedValue(new Error('no native module'));

    await expect(reconcilePushRegistrationOnForeground()).resolves.toBeUndefined();

    expect(useNotificationPreferences.getState().enabled).toBe(true);
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
