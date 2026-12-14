import {
  useNotificationPreferences,
  getNotificationPreferences,
  resolvePendingUnregisterAthleteId,
} from '@/features/settings/stores/NotificationPreferencesStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(() => Promise.resolve(stored.value)),
      setSetting: (key: string, value: string) => mockSetSetting(key, value),
    }),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
    }),
  ])
);

jest.mock('@/features/settings/lib/notifications/pushTokenRegistration', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/notifications/pushTokenRegistration',
    [
      () => ({
        registerPushToken: (id: string) => mockRegister(id),
        unregisterPushToken: jest.fn().mockResolvedValue(true),
        ensurePushTokenRegistered: jest.fn(),
      }),
      () => ({
        registerPushToken: jest.fn(),
        unregisterPushToken: (id: string) => mockUnregister(id),
        ensurePushTokenRegistered: jest.fn(),
      }),
      () => ({
        registerPushToken: jest.fn(),
        unregisterPushToken: (id: string) =>
          mockUnregisterNotificationPreferencesStorePendingUnregisterSurvivesSignOut(id),
        ensurePushTokenRegistered: jest.fn(),
      }),
    ]
  )
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: { getState: () => ({ athleteId: 'i12345', authMethod: 'oauth' }) },
    }),
    () => ({
      useAuthStore: { getState: () => mockAuth },
    }),
  ])
);

const stored: { value: string | null } = { value: null };

const mockSetSetting = jest.fn().mockResolvedValue(undefined);

const mockRegister = jest.fn();

function lastPersisted(): Record<string, unknown> | null {
  const calls = mockSetSetting.mock.calls;
  if (calls.length === 0) return null;
  return JSON.parse(calls[calls.length - 1][1]);
}

const mockUnregister = jest.fn().mockResolvedValue(true);

function hydrate(pair: object) {
  stored.value = JSON.stringify(pair);
  return useNotificationPreferences.getState().initialise();
}

const mockUnregisterNotificationPreferencesStorePendingUnregisterSurvivesSignOut = jest
  .fn()
  .mockResolvedValue(false);

const mockAuth: { athleteId: string | null; authMethod: string } = {
  athleteId: 'i12345',
  authMethod: 'oauth',
};

function signOut() {
  mockAuth.athleteId = null;
}

afterAll(settleVariants);

describe('NotificationPreferencesStore.notificationConsentBeforeToken', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 0);
    useVariant('@/shared/app/AuthStore', 0);
  });

  /**
   * Scenario: the home card's "Enable" registers a push token. Its copy is "Stay
   * in the loop. Get notified about new activities, sync progress, and when your
   * data is ready to explore." The privacy notice, which says the athlete id and
   * the token are stored on a server and routed through Expo, is shown only by
   * the settings toggle.
   *
   * Expected behaviour: nothing registers a token until the notice has been
   * accepted. A dev build was found holding `{"enabled":true,"privacyAccepted":false}`,
   * a pair no screen can write.
   */

  /** What the last persist wrote, parsed. */

  beforeEach(() => {
    stored.value = null;
    mockSetSetting.mockClear();
    mockRegister.mockClear();
    useNotificationPreferences.setState({
      enabled: false,
      privacyAccepted: false,
      pendingUnregister: false,
      pendingUnregisterAthleteId: null,
      categories: { sectionPr: true, fitnessMilestone: true },
      isLoaded: true,
    });
  });

  describe('enabling without the privacy notice', () => {
    it('registers no token and enables nothing', () => {
      useNotificationPreferences.getState().setEnabled(true);

      expect(mockRegister).not.toHaveBeenCalled();
      expect(getNotificationPreferences().enabled).toBe(false);
    });

    it('never persists the pair the device was found holding', () => {
      useNotificationPreferences.getState().setEnabled(true);

      const written = lastPersisted();
      expect(
        written === null || written.enabled === false || written.privacyAccepted === true
      ).toBe(true);
    });

    it('still enables once the notice is accepted', () => {
      useNotificationPreferences.getState().acceptPrivacy();
      useNotificationPreferences.getState().setEnabled(true);

      expect(mockRegister).toHaveBeenCalledWith('i12345');
      expect(getNotificationPreferences().enabled).toBe(true);
      expect(lastPersisted()).toMatchObject({ enabled: true, privacyAccepted: true });
    });

    it('turns off without asking for consent, since off needs none', () => {
      useNotificationPreferences.setState({ enabled: true, privacyAccepted: true });
      useNotificationPreferences.getState().setEnabled(false);

      expect(getNotificationPreferences().enabled).toBe(false);
    });
  });
});

describe('NotificationPreferencesStore.consentOnHydration', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('@/shared/app/AuthStore', 0);
  });

  /**
   * Scenario: an install updated from a release that wrote `enabled` true beside
   * `privacyAccepted` false. The athlete turned notifications on and granted the
   * OS permission, and its push token is registered.
   *
   * Expected behaviour: that pair hydrates as consented, stays enabled and
   * registered, writes the consent back so the next launch reads it, and is never
   * owed a notice; a fresh install and an install with notifications off are not
   * owed one either.
   */

  beforeEach(() => {
    stored.value = null;
    mockSetSetting.mockClear();
    mockUnregister.mockClear();
    useNotificationPreferences.setState({
      enabled: false,
      privacyAccepted: false,
      pendingUnregister: false,
      pendingUnregisterAthleteId: null,
      categories: { sectionPr: true, fitnessMilestone: true },
      isLoaded: false,
    });
  });

  describe('an install already receiving notifications', () => {
    it('hydrates as consented, and stays enabled and registered', async () => {
      await hydrate({ enabled: true, privacyAccepted: false });

      const state = useNotificationPreferences.getState();
      expect(state.privacyAccepted).toBe(true);
      expect(state.enabled).toBe(true);
      expect(mockUnregister).not.toHaveBeenCalled();
    });

    it('writes the consent back so the next launch reads it', async () => {
      await hydrate({ enabled: true, privacyAccepted: false });

      const written = JSON.parse(mockSetSetting.mock.calls.at(-1)![1]);
      expect(written).toMatchObject({ enabled: true, privacyAccepted: true });
    });

    it('can still be turned off, which unregisters the token', async () => {
      await hydrate({ enabled: true, privacyAccepted: false });
      useNotificationPreferences.getState().setEnabled(false);

      expect(useNotificationPreferences.getState().enabled).toBe(false);
      expect(mockUnregister).toHaveBeenCalledWith('i12345');
    });

    it('writes nothing on a fresh install, and keeps accepted consent', async () => {
      await useNotificationPreferences.getState().initialise();
      expect(mockSetSetting).not.toHaveBeenCalled();

      await hydrate({ enabled: true, privacyAccepted: true });
      expect(useNotificationPreferences.getState().privacyAccepted).toBe(true);

      await hydrate({ enabled: false, privacyAccepted: false });
      expect(useNotificationPreferences.getState().privacyAccepted).toBe(false);
    });
  });
});

describe('NotificationPreferencesStore.pendingUnregisterSurvivesSignOut', () => {
  beforeAll(() => {
    useVariant('@/shared/storage', 1);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 2);
    useVariant('@/shared/app/AuthStore', 1);
  });

  /**
   * Scenario: notifications turned off while offline leave the unregister
   * pending. The athlete then signs out, which deletes the athlete id, and the
   * launch retry read the id from the auth store. Its guard never passed again,
   * so the device stayed registered and kept receiving pushes.
   *
   * Expected behaviour: the id the unregister needs is recorded with the request
   * and outlives the credential.
   */

  beforeEach(() => {
    mockAuth.athleteId = 'i12345';
    mockUnregisterNotificationPreferencesStorePendingUnregisterSurvivesSignOut.mockClear();
    useNotificationPreferences.setState({
      enabled: true,
      privacyAccepted: true,
      pendingUnregister: false,
      pendingUnregisterAthleteId: null,
    });
  });

  describe('a pending unregister', () => {
    it('records the athlete it was requested for', () => {
      useNotificationPreferences.getState().setEnabled(false);

      const prefs = getNotificationPreferences();
      expect(prefs.pendingUnregister).toBe(true);
      expect(prefs.pendingUnregisterAthleteId).toBe('i12345');
    });

    it('is still retryable after the sign-out has deleted the credential', () => {
      useNotificationPreferences.getState().setEnabled(false);
      signOut();

      expect(resolvePendingUnregisterAthleteId()).toBe('i12345');
    });

    vaultIt('has nothing to retry when none is pending', () => {
      expect(resolvePendingUnregisterAthleteId()).toBeNull();
    });

    it('forgets the athlete once the unregister lands', () => {
      useNotificationPreferences.getState().setEnabled(false);
      useNotificationPreferences.getState().clearPendingUnregister();

      expect(getNotificationPreferences().pendingUnregisterAthleteId).toBeNull();
      expect(resolvePendingUnregisterAthleteId()).toBeNull();
    });

    vaultIt('forgets the athlete when notifications are turned back on', () => {
      useNotificationPreferences.getState().setEnabled(false);
      useNotificationPreferences.getState().setEnabled(true);

      expect(getNotificationPreferences().pendingUnregisterAthleteId).toBeNull();
    });

    it('falls back to the signed-in athlete for a request recorded before this fix', () => {
      useNotificationPreferences.setState({
        enabled: false,
        pendingUnregister: true,
        pendingUnregisterAthleteId: null,
      });

      expect(resolvePendingUnregisterAthleteId()).toBe('i12345');
    });
  });
});

describe('parseNotificationPreferences', () => {
  const {
    parseNotificationPreferences,
  } = require('@/features/settings/stores/NotificationPreferencesStore');

  it('fills the category defaults for a stored row without categories', () => {
    expect(parseNotificationPreferences('{"enabled":true}').categories).toEqual({
      sectionPr: true,
      fitnessMilestone: true,
    });
  });

  it('returns null for an absent or unparsable row', () => {
    expect(parseNotificationPreferences(null)).toBeNull();
    expect(parseNotificationPreferences('{nope')).toBeNull();
  });

  it('carries an enabled row with no privacy flag as accepted', () => {
    expect(parseNotificationPreferences('{"enabled":true}').privacyAccepted).toBe(true);
  });
});
