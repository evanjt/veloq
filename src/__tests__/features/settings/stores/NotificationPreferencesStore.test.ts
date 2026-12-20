import {
  useNotificationPreferences,
  getNotificationPreferences,
  resolvePendingUnregisterAthleteId,
} from '@/features/settings/stores/NotificationPreferencesStore';
import { PrSource, Preset } from '@/__tests__/__shared__/veloqrsStub';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn(() => Promise.resolve(stored.value)),
      setSettingThroughEngine: (key: string, value: string, store: () => string | null) =>
        mockSetSetting(key, store() ?? value),
    }),
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSettingThroughEngine: jest.fn().mockResolvedValue(true),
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

const ALL_FAMILIES = { ftp: true, runPace: true, swimPace: true };
const TODAYS_SIGNIFICANCE = { fasterPercent: 2, ftpStepWatts: 5, strengthRecordWeeks: 8 };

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
      categories: {
        sectionPr: true,
        fitnessMilestone: true,
        slowerThanUsual: true,
        fasterThanUsual: true,
        strengthSession: true,
      },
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
      categories: {
        sectionPr: true,
        fitnessMilestone: true,
        slowerThanUsual: true,
        fasterThanUsual: true,
        strengthSession: true,
      },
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

describe('NotificationPreferencesStore.engineOwnsTheRow', () => {
  const { settings } = require('veloqrs') as typeof import('veloqrs');
  const engineRow = {
    enabled: true,
    privacyAccepted: true,
    pendingUnregister: false,
    pendingUnregisterAthleteId: undefined,
    types: { sectionPr: false, fitnessMilestone: true, slowerThanUsual: true },
    options: {
      prSource: PrSource.Both,
      milestoneFamilies: ALL_FAMILIES,
      significance: TODAYS_SIGNIFICANCE,
      prSports: [],
      fasterSports: [],
    },
    preset: Preset.Everything,
  };

  beforeAll(() => {
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/lib/notifications/pushTokenRegistration', 1);
    useVariant('@/shared/app/AuthStore', 0);
  });

  /**
   * Scenario: the engine is open and holds the row, and the athlete turns one
   * kind of entry off.
   *
   * Expected behaviour: the store hydrates from the engine's read rather than
   * parsing the row itself, the switch is handed to the engine as the typed
   * choices, and the AsyncStorage copy is the row the engine stored.
   */
  beforeEach(() => {
    stored.value = null;
    mockSetSetting.mockClear();
    (settings.getNotificationPreferences as jest.Mock).mockReturnValue(engineRow);
    (settings.setNotificationPreferences as jest.Mock).mockImplementation((choices) => choices);
  });

  afterEach(() => {
    (settings.getNotificationPreferences as jest.Mock).mockReturnValue(null);
    (settings.setNotificationPreferences as jest.Mock).mockReturnValue(null);
  });

  it('hydrates from the engine read', async () => {
    stored.value = JSON.stringify({ enabled: false });
    await useNotificationPreferences.getState().initialise();

    const state = useNotificationPreferences.getState();
    expect(state.enabled).toBe(true);
    expect(state.categories).toEqual({
      sectionPr: false,
      fitnessMilestone: true,
      slowerThanUsual: true,
    });
    expect(state.pendingUnregisterAthleteId).toBeNull();
  });

  it('writes a switch through the engine and mirrors what it stored', async () => {
    await useNotificationPreferences.getState().initialise();
    useNotificationPreferences.getState().setCategoryEnabled('fitnessMilestone', false);
    await Promise.resolve();

    expect(settings.setNotificationPreferences).toHaveBeenLastCalledWith({
      enabled: true,
      privacyAccepted: true,
      pendingUnregister: false,
      types: { sectionPr: false, fitnessMilestone: false, slowerThanUsual: true },
      options: {
        prSource: PrSource.Both,
        milestoneFamilies: ALL_FAMILIES,
        significance: TODAYS_SIGNIFICANCE,
        prSports: [],
        fasterSports: [],
      },
      preset: Preset.Custom,
    });
    const [key, mirrored] = mockSetSetting.mock.calls.at(-1)!;
    expect(key).toBe('veloq-notification-preferences');
    expect(JSON.parse(mirrored)).toEqual({
      enabled: true,
      privacyAccepted: true,
      pendingUnregister: false,
      pendingUnregisterAthleteId: null,
      categories: { sectionPr: false, fitnessMilestone: false, slowerThanUsual: true },
      options: {
        prSource: PrSource.Both,
        milestoneFamilies: ALL_FAMILIES,
        significance: TODAYS_SIGNIFICANCE,
        prSports: [],
        fasterSports: [],
      },
      preset: 'custom',
    });
  });

  it('shows a switch edit as Custom until the engine answers', async () => {
    await useNotificationPreferences.getState().initialise();
    useNotificationPreferences.getState().setCategoryEnabled('fitnessMilestone', false);
    await Promise.resolve();

    expect(useNotificationPreferences.getState().preset).toBe(Preset.Custom);
  });

  it('shows a sport family switched off as Custom, and writes the family into its list', async () => {
    const { FfiSportFamily } = require('veloqrs') as typeof import('veloqrs');
    await useNotificationPreferences.getState().initialise();

    useNotificationPreferences
      .getState()
      .setOptions({ ...engineRow.options, prSports: [FfiSportFamily.Foot] });
    await Promise.resolve();

    const state = useNotificationPreferences.getState();
    expect(state.preset).toBe(Preset.Custom);
    expect(state.options.prSports).toEqual([FfiSportFamily.Foot]);
    expect(settings.setNotificationPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({
        preset: Preset.Custom,
        options: expect.objectContaining({ prSports: [FfiSportFamily.Foot] }),
      })
    );
  });

  it('applies a preset through the engine and takes the row it answers', async () => {
    const answered = {
      ...engineRow,
      types: { sectionPr: true, fitnessMilestone: true, slowerThanUsual: true },
      preset: Preset.BigNewsOnly,
    };
    (settings.applyNotificationPreset as jest.Mock).mockReturnValue(answered);
    await useNotificationPreferences.getState().initialise();

    useNotificationPreferences.getState().applyPreset(Preset.BigNewsOnly);

    expect(settings.applyNotificationPreset).toHaveBeenLastCalledWith(Preset.BigNewsOnly);
    const state = useNotificationPreferences.getState();
    expect(state.preset).toBe(Preset.BigNewsOnly);
    expect(state.categories).toEqual(answered.types);
    const [key, mirrored] = mockSetSetting.mock.calls.at(-1)!;
    expect(key).toBe('veloq-notification-preferences');
    expect(JSON.parse(mirrored).preset).toBe('bigNewsOnly');
    (settings.applyNotificationPreset as jest.Mock).mockReturnValue(null);
  });

  it('keeps what it holds when the engine refuses a preset', async () => {
    (settings.applyNotificationPreset as jest.Mock).mockImplementation(() => {
      throw new Error('refused');
    });
    await useNotificationPreferences.getState().initialise();
    const before = useNotificationPreferences.getState();

    useNotificationPreferences.getState().applyPreset(Preset.BigNewsOnly);

    expect(useNotificationPreferences.getState().categories).toEqual(before.categories);
    expect(useNotificationPreferences.getState().preset).toBe(before.preset);
    (settings.applyNotificationPreset as jest.Mock).mockReset();
    (settings.applyNotificationPreset as jest.Mock).mockReturnValue(null);
  });

  it('keeps the options the engine read when a switch is written', async () => {
    const options = {
      prSource: PrSource.Sections,
      milestoneFamilies: { ftp: false, runPace: true, swimPace: true },
      significance: { fasterPercent: 5, ftpStepWatts: 10, strengthRecordWeeks: 12 },
      prSports: [],
      fasterSports: [],
    };
    (settings.getNotificationPreferences as jest.Mock).mockReturnValue({
      ...engineRow,
      options,
    });
    await useNotificationPreferences.getState().initialise();
    useNotificationPreferences.getState().setCategoryEnabled('sectionPr', true);
    await Promise.resolve();

    expect(settings.setNotificationPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ options })
    );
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
      slowerThanUsual: true,
      fasterThanUsual: true,
      strengthSession: true,
    });
  });

  it("reads a row without significance as today's figures", () => {
    expect(parseNotificationPreferences('{"enabled":true}').options.significance).toEqual(
      TODAYS_SIGNIFICANCE
    );
    expect(
      parseNotificationPreferences('{"options":{"significance":{"fasterPercent":5}}}').options
        .significance
    ).toEqual({ ...TODAYS_SIGNIFICANCE, fasterPercent: 5 });
  });

  it('returns null for an absent or unparsable row', () => {
    expect(parseNotificationPreferences(null)).toBeNull();
    expect(parseNotificationPreferences('{nope')).toBeNull();
  });

  it('carries an enabled row with no privacy flag as accepted', () => {
    expect(parseNotificationPreferences('{"enabled":true}').privacyAccepted).toBe(true);
  });

  it('reads a row with no preset as Everything while its switches are the defaults', () => {
    expect(parseNotificationPreferences('{"enabled":true}').preset).toBe(Preset.Everything);
  });

  it('reads a row with no preset as Custom once a switch is off', () => {
    expect(
      parseNotificationPreferences('{"enabled":true,"categories":{"sectionPr":false}}').preset
    ).toBe(Preset.Custom);
  });

  it('reads the preset a row names under its stored key', () => {
    expect(parseNotificationPreferences('{"preset":"bigNewsOnly"}').preset).toBe(
      Preset.BigNewsOnly
    );
  });
});
