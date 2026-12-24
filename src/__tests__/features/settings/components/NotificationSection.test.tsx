import { fireEvent, render, act } from '@testing-library/react-native';
import { NotificationSection } from '@/features/settings/components/NotificationSection';
import { NotificationRecordsPage } from '@/features/settings/components/NotificationRecordsPage';
import { NotificationFasterPage } from '@/features/settings/components/NotificationFasterPage';
import { NotificationMilestonesPage } from '@/features/settings/components/NotificationMilestonesPage';
import { NotificationKindLink } from '@/features/settings/components/NotificationKindLink';
import { InsightCategoryPage } from '@/features/settings/components/InsightCategoryPage';
import {
  kindHasPage,
  milestoneFamilyRows,
  notificationKindFor,
  sportFamilyRows,
} from '@/features/settings/lib/notifications/notificationPages';
import { PrSource } from '@/__tests__/__shared__/veloqrsStub';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { NotificationsCard } from '@/features/settings/components/NotificationsCard';
import { useNotificationPrompt } from '@/features/settings/stores/NotificationPromptStore';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';
import { Alert, Linking, type AlertButton, AppState, type AppStateStatus } from 'react-native';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { notificationAvailability } from '@/features/settings/lib/notifications/notificationAvailability';
import { FfiSportFamily, Preset, settings, type FfiSportFamilyChoice } from 'veloqrs';
import { sourceFor } from '@/shared/app/source';
import {
  isActivityChannelBlocked,
  openActivityChannelSettings,
} from '@/features/settings/lib/notifications/activityChannels';

jest.mock('@/features/settings/lib/notifications/activityChannels', () => ({
  ...jest.requireActual('@/features/settings/lib/notifications/activityChannels'),
  isActivityChannelBlocked: jest.fn(async () => false),
  openActivityChannelSettings: jest.fn(),
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: Object.assign(
        (select: (s: unknown) => unknown) =>
          select({ authMethod: 'garmin', isDemoMode: false, athleteId: null }),
        { getState: () => ({ athleteId: null }) }
      ),
    }),
    () => ({
      useAuthStore: (select: (s: unknown) => unknown) =>
        select({ authMethod: 'oauth', isDemoMode: false }),
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
    () => ({
      useAuthStore: Object.assign(
        (select: (s: unknown) => unknown) =>
          select({ authMethod: 'oauth', isDemoMode: false, athleteId: null }),
        { getState: () => ({ athleteId: null }) }
      ),
    }),
  ])
);

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-notifications', [
    () => ({
      ...jest.requireActual('expo-notifications'),
      getPermissionsAsync: () => Promise.resolve({ status: 'granted', canAskAgain: true }),
    }),
    () => ({
      ...jest.requireActual('expo-notifications'),
      getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', canAskAgain: true }),
      requestPermissionsAsync: jest
        .fn()
        .mockResolvedValue({ status: 'granted', canAskAgain: true }),
    }),
    () => ({
      ...jest.requireActual('expo-notifications'),
      getPermissionsAsync: () => mockGetPermissions(),
      requestPermissionsAsync: () => mockRequestPermissions(),
    }),
    () => jest.requireActual('expo-notifications'),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn(async () => null),
        setSetting: jest.fn(async () => undefined),
        removeSetting: jest.fn(async () => undefined),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engineStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engineStatus',
    [
      () => jest.requireActual('@/shared/native/engineStatus'),
      () => ({
        useEngineStatus: (select: (state: { quarantineReport: null }) => unknown) =>
          select({ quarantineReport: null }),
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/TopSafeAreaContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/TopSafeAreaContext',
    [
      () => jest.requireActual('@/shared/app/TopSafeAreaContext'),
      () => ({
        ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
        useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
        useScreenSafeAreaEdges: () => [],
      }),
    ],
    1
  )
);

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@tanstack/react-query',
    [
      () => jest.requireActual('@tanstack/react-query'),
      () => ({
        ...jest.requireActual('@tanstack/react-query'),
        useQueryClient: () => ({ cancelQueries: jest.fn(async () => {}), clear: jest.fn() }),
      }),
    ],
    1
  )
);

const setCategoryEnabled = jest.fn();

const applyPreset = jest.fn();

function givenPreferences(
  enabled: boolean,
  categories: Record<string, boolean>,
  preset: Preset = Preset.Everything
) {
  useNotificationPreferences.setState({
    enabled,
    privacyAccepted: true,
    pendingUnregister: false,
    categories: { fasterThanUsual: true, strengthSession: true, ...categories } as never,
    preset,
    setCategoryEnabled,
    applyPreset,
  } as never);
}

const mockGetPermissions = jest.fn();

const mockRequestPermissions = jest.fn();

const unhandled: unknown[] = [];

const recordUnhandled = (reason: unknown) => {
  unhandled.push(reason);
};

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const setEnabled = jest.fn();

const acceptPrivacy = jest.fn();

let alertSpy: jest.SpyInstance;

const realSetEnabled = useNotificationPreferences.getState().setEnabled;

function givenFirstRun() {
  useNotificationPreferences.setState({
    enabled: false,
    privacyAccepted: false,
    pendingUnregister: false,
    setEnabled,
    acceptPrivacy,
  } as never);
}

async function turnOn(tree: Awaited<ReturnType<typeof render>>) {
  await fireEvent.press(tree.getByTestId('settings-notifications-toggle'));
}

function lastAlert() {
  const [title, body, buttons, options] = alertSpy.mock.calls[alertSpy.mock.calls.length - 1] as [
    string,
    string,
    AlertButton[],
    { cancelable?: boolean; onDismiss?: () => void },
  ];
  return { title, body, buttons, options };
}

const changeListeners: ((state: AppStateStatus) => void)[] = [];

async function flush() {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
}

afterAll(settleVariants);

describe('NotificationSection', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('expo-notifications', 0);
    useVariant('@/shared/storage', 1);
    useVariant('@/shared/native/engineStatus', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 0);
    useVariant('@tanstack/react-query', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('NotificationSection', () => {
    beforeAll(() => {
      useVariant('@/shared/app/AuthStore', 0);
      useVariant('expo-notifications', 0);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/native/engineStatus', 0);
    });

    /**
     * Scenario: notifications were on under an OAuth session, then the athlete
     * signed in with a source that cannot push.
     *
     * Expected behaviour: the switch can be turned off, and no token release is
     * owed because the session never held one.
     */

    it('turns a carried-over switch off without owing an unregister', async () => {
      useNotificationPreferences.setState({
        enabled: true,
        privacyAccepted: true,
        pendingUnregister: false,
        pendingUnregisterAthleteId: null,
      });
      const { getByTestId } = await render(<NotificationSection />);

      fireEvent(getByTestId('settings-notifications-toggle'), 'valueChange', false);

      const state = useNotificationPreferences.getState();
      expect(state.enabled).toBe(false);
      expect(state.pendingUnregister).toBe(false);
    });
  });

  describe('notificationCategories', () => {
    beforeAll(() => {
      useVariant('@/shared/app/AuthStore', 1);
      useVariant('expo-notifications', 1);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/native/engineStatus', 0);
    });

    /**
     * Scenario: two category flags shipped in the preferences store, defaulting on,
     * with no screen able to set either. An athlete who wanted fitness milestones
     * and not section PRs had no way to say so.
     *
     * Expected behaviour: a switch each, under the main one, drawn only once
     * notifications are on, each writing only its own flag.
     */

    beforeEach(() => {
      setCategoryEnabled.mockReset();
      applyPreset.mockReset();
    });

    describe('the notification category switches', () => {
      describe('a kind muted in the system settings', () => {
        afterEach(() => {
          jest.mocked(isActivityChannelBlocked).mockResolvedValue(false);
          jest.mocked(openActivityChannelSettings).mockReset();
        });

        it("leads with the mute and opens that kind's channel page", async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
          jest
            .mocked(isActivityChannelBlocked)
            .mockImplementation(async (id) => id === 'sectionPr');
          const { getByTestId, queryByTestId, getByText } = await render(<NotificationSection />);
          await act(async () => {});
          expect(getByText('notifications.settings.offInSystem')).toBeTruthy();
          expect(queryByTestId('settings-notifications-fitnessMilestone-system-off')).toBeNull();
          await fireEvent.press(getByTestId('settings-notifications-sectionPr-system-off'));
          expect(openActivityChannelSettings).toHaveBeenCalledWith('sectionPr');
        });

        it('draws no lead for a kind whose channel is enabled', async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
          const { queryByTestId } = await render(<NotificationSection />);
          await act(async () => {});
          expect(queryByTestId('settings-notifications-sectionPr-system-off')).toBeNull();
        });
      });

      it('writes the faster-than-usual and strength-session flags on their own', async () => {
        givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
        const { getByTestId } = await render(<NotificationSection />);

        await fireEvent.press(getByTestId('settings-notifications-fasterThanUsual'));
        expect(setCategoryEnabled).toHaveBeenLastCalledWith('fasterThanUsual', false);
        await fireEvent.press(getByTestId('settings-notifications-strengthSession'));
        expect(setCategoryEnabled).toHaveBeenLastCalledWith('strengthSession', false);
        expect(setCategoryEnabled).toHaveBeenCalledTimes(2);
      });

      describe('the significance steppers', () => {
        const options = {
          prSource: 'routes',
          milestoneFamilies: { ftp: true, runPace: false, swimPace: true },
          significance: { fasterPercent: 2, ftpStepWatts: 5, strengthRecordWeeks: 8 },
          prSports: [],
          fasterSports: [],
        };
        const setOptions = jest.fn();

        beforeEach(() => {
          setOptions.mockReset();
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
          useNotificationPreferences.setState({ options, setOptions } as never);
        });

        it.each([
          ['fasterThanUsual', 'plus', 'fasterPercent', 3],
          ['fasterThanUsual', 'minus', 'fasterPercent', 1],
          ['fitnessMilestone', 'plus', 'ftpStepWatts', 6],
          ['strengthSession', 'minus', 'strengthRecordWeeks', 7],
        ])('%s %s moves %s to %d and leaves every other option', async (id, dir, key, next) => {
          const { getByTestId } = await render(<NotificationSection />);
          await fireEvent.press(getByTestId(`settings-notifications-${id}-significance-${dir}`));
          expect(setOptions).toHaveBeenCalledTimes(1);
          expect(setOptions).toHaveBeenCalledWith({
            ...options,
            significance: { ...options.significance, [key]: next },
          });
        });

        it('stops at the engine bounds', async () => {
          useNotificationPreferences.setState({
            options: { ...options, significance: { ...options.significance, fasterPercent: 1 } },
          } as never);
          const { getByTestId } = await render(<NotificationSection />);
          await fireEvent.press(
            getByTestId('settings-notifications-fasterThanUsual-significance-minus')
          );
          expect(setOptions).not.toHaveBeenCalled();
        });
      });

      it('writes only the flag it belongs to', async () => {
        givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
        const { getByTestId } = await render(<NotificationSection />);

        await fireEvent.press(getByTestId('settings-notifications-sectionPr'));
        expect(setCategoryEnabled).toHaveBeenCalledTimes(1);
        expect(setCategoryEnabled).toHaveBeenCalledWith('sectionPr', false);

        await fireEvent.press(getByTestId('settings-notifications-fitnessMilestone'));
        expect(setCategoryEnabled).toHaveBeenLastCalledWith('fitnessMilestone', false);
      });

      describe('the presets row', () => {
        /**
         * Scenario: the athlete picks Big news only, then edits a switch, then
         * picks Everything again.
         *
         * Expected behaviour: each choice goes to the engine as the preset it
         * names, Custom is named only while the switches hold it, and choosing
         * the preset already shown changes nothing.
         */
        it('applies the preset the athlete picks through the engine', async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
          const { getByTestId } = await render(<NotificationSection />);

          await fireEvent.press(getByTestId('settings-notifications-preset-bigNewsOnly'));
          expect(applyPreset).toHaveBeenLastCalledWith(Preset.BigNewsOnly);
        });

        it('names Custom only once the switches hold it', async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true }, Preset.Everything);
          const { queryByTestId, unmount } = await render(<NotificationSection />);
          expect(queryByTestId('settings-notifications-preset-custom')).toBeNull();
          unmount();

          givenPreferences(true, { sectionPr: true, fitnessMilestone: false }, Preset.Custom);
          const { getByTestId } = await render(<NotificationSection />);
          expect(getByTestId('settings-notifications-preset-custom')).toBeTruthy();
        });

        it('returns to Everything from Custom', async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: false }, Preset.Custom);
          const { getByTestId } = await render(<NotificationSection />);

          await fireEvent.press(getByTestId('settings-notifications-preset-everything'));
          expect(applyPreset).toHaveBeenLastCalledWith(Preset.Everything);
        });

        it('changes nothing when the preset shown is pressed again', async () => {
          givenPreferences(true, { sectionPr: true, fitnessMilestone: true }, Preset.Everything);
          const { getByTestId } = await render(<NotificationSection />);

          await fireEvent.press(getByTestId('settings-notifications-preset-everything'));
          expect(applyPreset).not.toHaveBeenCalled();
        });
      });
    });
  });

  describe('notificationPermissionRejected', () => {
    beforeAll(() => {
      useVariant('@/shared/app/AuthStore', 2);
      useVariant('expo-notifications', 2);
      useVariant('@/shared/storage', 1);
      useVariant('@/shared/native/engineStatus', 1);
    });

    /**
     * Scenario: the athlete turns notifications on and the system permission request
     * rejects instead of answering, from the settings switch or the feed card's
     * Enable button.
     *
     * Expected behaviour: the control is enabled again straight away, the rejection
     * is read as blocked and offers the way to system settings, and nothing escapes
     * as an unhandled rejection.
     */

    beforeEach(() => {
      unhandled.length = 0;
      process.on('unhandledRejection', recordUnhandled);
      mockGetPermissions.mockReset().mockResolvedValue({ status: 'denied', canAskAgain: true });
      mockRequestPermissions
        .mockReset()
        .mockRejectedValue(new Error('ERR_PERMISSIONS_REQUEST_NOTIFICATIONS'));

      openLaunchSession();
      useWhatsNewStore.setState({
        launches: 2,
        lastSeenVersion: '0.4.0',
        isLoaded: true,
        tourOffer: { declines: 0, leftover: null, answers: {} },
      });
      useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, authMethod: 'oauth' });
      useNotificationPreferences.setState({
        isLoaded: true,
        enabled: false,
        privacyAccepted: true,
      });
      useNotificationPrompt.setState({ isLoaded: true, dismissed: false });
    });

    afterEach(() => {
      process.off('unhandledRejection', recordUnhandled);
    });

    describe('a rejected notification permission request', () => {
      it('re-enables the settings switch and offers the way to system settings', async () => {
        const tree = await render(<NotificationSection />);
        await act(async () => fireEvent.press(tree.getByTestId('settings-notifications-toggle')));
        await settle();

        expect(
          tree.getByTestId('settings-notifications-toggle').props.accessibilityState
        ).toMatchObject({ disabled: false });
        expect(tree.getByTestId('settings-notifications-blocked')).toBeTruthy();
        expect(useNotificationPreferences.getState().enabled).toBe(false);
        expect(unhandled).toEqual([]);
      });

      it('re-enables the feed card Enable button and keeps the card up', async () => {
        const tree = await render(<NotificationsCard />);
        await act(async () => fireEvent.press(tree.getByTestId('notifications-card-enable')));
        await settle();

        expect(
          tree.getByTestId('notifications-card-enable').props.accessibilityState
        ).toMatchObject({
          disabled: false,
        });
        expect(tree.getByTestId('notifications-card-blocked')).toBeTruthy();
        expect(useNotificationPreferences.getState().enabled).toBe(false);
        expect(unhandled).toEqual([]);
      });
    });
  });

  describe('notificationPrivacyNotice', () => {
    beforeAll(() => {
      useVariant('@/shared/app/AuthStore', 1);
      useVariant('expo-notifications', 2);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/native/engineStatus', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: turning notifications on for the first time shows the notice that
     * names what the server stores and who routes the push.
     *
     * Expected behaviour: it is the platform alert, the decline button comes first,
     * accepting continues to the permission request, and declining or dismissing
     * leaves notifications off.
     */

    beforeEach(() => {
      setEnabled.mockReset();
      acceptPrivacy.mockReset();
      mockGetPermissions.mockReset().mockResolvedValue({ status: 'denied', canAskAgain: true });
      mockRequestPermissions
        .mockReset()
        .mockResolvedValue({ status: 'granted', canAskAgain: true });
      alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
      givenFirstRun();
    });

    afterEach(() => alertSpy.mockRestore());

    describe('the notification privacy notice', () => {
      it('is not shown again once the privacy notice has been accepted', async () => {
        useNotificationPreferences.setState({ privacyAccepted: true } as never);
        await turnOn(await render(<NotificationSection />));
        expect(alertSpy).not.toHaveBeenCalled();
      });

      it('accepting records consent and asks for the permission', async () => {
        await turnOn(await render(<NotificationSection />));
        await act(async () => {
          lastAlert().buttons[1].onPress?.();
        });

        expect(acceptPrivacy).toHaveBeenCalledTimes(1);
        expect(mockRequestPermissions).toHaveBeenCalledTimes(1);
        expect(setEnabled).toHaveBeenCalledWith(true);
      });

      it('declining and dismissing leave notifications off and consent unrecorded', async () => {
        await turnOn(await render(<NotificationSection />));
        const { buttons, options } = lastAlert();
        expect(options.cancelable).toBe(true);

        await act(async () => {
          buttons[0].onPress?.();
          options.onDismiss?.();
        });

        expect(acceptPrivacy).not.toHaveBeenCalled();
        expect(mockRequestPermissions).not.toHaveBeenCalled();
        expect(setEnabled).not.toHaveBeenCalled();
      });
    });

    describe('notifications refused for good', () => {
      beforeEach(() => {
        useNotificationPreferences.setState({ privacyAccepted: true } as never);
        mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: false });
      });

      it('leaves the switch off and says so, with the settings page one tap away', async () => {
        const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
        const tree = await render(<NotificationSection />);
        await act(async () => turnOn(tree));

        expect(setEnabled).not.toHaveBeenCalled();
        expect(tree.getByTestId('settings-notifications-blocked')).toBeTruthy();
        expect(tree.getByText('permissionNotice.notificationsOff')).toBeTruthy();
        await fireEvent.press(tree.getByText('common.openSettings'));
        expect(openSettings).toHaveBeenCalledTimes(1);
        openSettings.mockRestore();
      });
    });
  });

  describe('notificationSystemOff', () => {
    beforeAll(() => {
      useVariant('@/shared/app/AuthStore', 3);
      useVariant('expo-notifications', 2);
      useVariant('@/shared/storage', 0);
      useVariant('@/shared/native/engineStatus', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: notifications are on in Veloq and off for the app in system
     * settings, then turned back on there while Veloq is in the background.
     *
     * Expected behaviour: the settings switch keeps the athlete's choice and a
     * notice says the system setting is off; on the return after the re-grant the
     * notice goes and the switch was never moved.
     */

    beforeEach(() => {
      jest.clearAllMocks();
      changeListeners.length = 0;
      jest.spyOn(AppState, 'addEventListener').mockImplementation(((
        event: string,
        listener: (state: AppStateStatus) => void
      ) => {
        if (event === 'change') changeListeners.push(listener);
        return { remove: () => undefined };
      }) as never);
      useNotificationPreferences.setState({
        enabled: true,
        privacyAccepted: true,
        pendingUnregister: false,
        pendingUnregisterAthleteId: null,
        categories: {
          sectionPr: true,
          fitnessMilestone: true,
          slowerThanUsual: true,
          fasterThanUsual: true,
          newSection: true,
          strengthSession: true,
        },
      });
    });

    it('keeps the switch on and names the system setting while it is off', async () => {
      mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: false });
      const { getByTestId } = await render(<NotificationSection />);
      await flush();

      expect(useNotificationPreferences.getState().enabled).toBe(true);
      expect(getByTestId('settings-notifications-toggle')).toBeChecked();
      expect(getByTestId('settings-notifications-blocked')).toBeTruthy();
      expect(getByTestId('settings-notifications-blocked-settings')).toBeTruthy();
    });

    it('drops the notice on the return after a re-grant', async () => {
      mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: false });
      const { getByTestId, queryByTestId } = await render(<NotificationSection />);
      await flush();
      expect(getByTestId('settings-notifications-blocked')).toBeTruthy();

      mockGetPermissions.mockResolvedValue({ status: 'granted', canAskAgain: true });
      for (const listener of changeListeners) listener('active');
      await flush();

      expect(queryByTestId('settings-notifications-blocked')).toBeNull();
      expect(getByTestId('settings-notifications-toggle')).toBeChecked();
      expect(useNotificationPreferences.getState().enabled).toBe(true);
    });
  });
});

describe('local notifications without a push token', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/AuthStore', 2);
    useVariant('expo-notifications', 2);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engineStatus', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: a library fed by a Garmin pull announces a ride from the device
   * alone, with no intervals.icu push. A files library receives nothing in the
   * background.
   *
   * Expected behaviour: the Garmin switch is enabled and turns on with no token
   * registered and no server privacy notice; the files switch stays disabled
   * and says why; an OAuth session still registers a token.
   */

  beforeEach(() => {
    useNotificationPreferences.setState({
      enabled: false,
      privacyAccepted: false,
      isLoaded: true,
      setEnabled: realSetEnabled,
    } as never);
    mockGetPermissions.mockReset().mockResolvedValue({ status: 'undetermined', canAskAgain: true });
    mockRequestPermissions.mockReset().mockResolvedValue({ status: 'granted', canAskAgain: true });
    // The app mounts the network provider above the screen; the switch reads it.
    jest
      .spyOn(require('@/shared/app/NetworkContext'), 'useNetwork')
      .mockReturnValue({ isOnline: true, hasReading: true } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('turns the Garmin switch on without registering a token or asking for server consent', async () => {
    const registration = require('@/features/settings/lib/notifications/pushTokenRegistration');
    const register = jest.spyOn(registration, 'registerPushToken').mockResolvedValue(true);
    useAuthStore.setState({ authMethod: 'garmin', isDemoMode: false, athleteId: 'g1' });
    const { getByTestId } = await render(<NotificationSection />);
    expect(getByTestId('settings-notifications-toggle')).toBeEnabled();

    await act(async () => {
      fireEvent(getByTestId('settings-notifications-toggle'), 'valueChange', true);
    });
    await flush();

    expect(useNotificationPreferences.getState().enabled).toBe(true);
    expect(register).not.toHaveBeenCalled();
  });

  it('leaves the files switch disabled and says alerts come with a source that sends rides', async () => {
    useAuthStore.setState({ authMethod: 'files', isDemoMode: false, athleteId: null });
    const { getByTestId } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-toggle')).toBeDisabled();
    expect(getByTestId('settings-notifications-unavailable')).toBeTruthy();
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: 'files' }),
        canEnable: false,
        enabled: false,
        intervalsOrigin: false,
      }).notice
    ).toBe('notifications.settings.requiresRideSource');
  });

  it('turns an API key switch on where another source announces rides', async () => {
    const registration = require('@/features/settings/lib/notifications/pushTokenRegistration');
    const register = jest.spyOn(registration, 'registerPushToken').mockResolvedValue(true);
    const { settings, FfiDataKind, FfiAvailability } = require('veloqrs');
    const read = jest.spyOn(settings, 'getLibraryState').mockReturnValue({
      capabilities: [{ kind: FfiDataKind.LocalNotify, availability: FfiAvailability.Supplied }],
      failed: [],
    });
    const engine = require('@/shared/native/engine');
    jest.spyOn(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
    useAuthStore.setState({ authMethod: 'apiKey', isDemoMode: false, athleteId: 'i1' });
    const { getByTestId, queryByTestId } = await render(<NotificationSection />);
    expect(getByTestId('settings-notifications-toggle')).toBeEnabled();
    expect(queryByTestId('settings-notifications-unavailable')).toBeNull();

    await act(async () => {
      fireEvent(getByTestId('settings-notifications-toggle'), 'valueChange', true);
    });
    await flush();

    expect(useNotificationPreferences.getState().enabled).toBe(true);
    expect(register).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it('offers a switch that starts OAuth in place and keeps the API key source', async () => {
    const oauth = require('@/features/auth/lib/oauth');
    jest.spyOn(oauth, 'isOAuthConfigured').mockReturnValue(true);
    const startFlow = jest
      .spyOn(oauth, 'startOAuthFlow')
      .mockResolvedValue({ outcome: 'cancelled' });
    const { settings } = require('veloqrs');
    jest.spyOn(settings, 'getLibraryState').mockReturnValue({ capabilities: [], failed: [] });
    const engine = require('@/shared/native/engine');
    jest.spyOn(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
    jest.mocked(settings.removeLibrarySource).mockClear();
    useAuthStore.setState({ authMethod: 'apiKey', isDemoMode: false, athleteId: 'i1' });
    const { getByTestId } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-toggle')).toBeDisabled();
    expect(getByTestId('settings-notifications-unavailable')).toBeTruthy();

    await fireEvent.press(getByTestId('settings-notifications-switch-connection'));
    await flush();

    expect(startFlow).toHaveBeenCalledTimes(1);
    expect(settings.removeLibrarySource).not.toHaveBeenCalled();
    expect(useAuthStore.getState()).toMatchObject({ authMethod: 'apiKey', athleteId: 'i1' });
  });

  it('names the lost Garmin key and not the API key copy', async () => {
    const { settings, FfiSourceKind, FfiProviderState, FfiNotifyTiming } = require('veloqrs');
    const { provider } = require('@/__tests__/__shared__/accountScreen');
    jest.spyOn(settings, 'getLibraryState').mockReturnValue({ capabilities: [], failed: [] });
    jest.spyOn(settings, 'getAccountScreenData').mockReturnValue({
      providers: [provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() })],
      removed: [],
      addable: [],
      compare: { now: { rows: [], notify: FfiNotifyTiming.None }, adding: [] },
      overlap: undefined,
    });
    const engine = require('@/shared/native/engine');
    jest.spyOn(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
    useAuthStore.setState({ authMethod: 'apiKey', isDemoMode: false, athleteId: 'i1' });
    const { getByTestId, queryByText, getByText } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-unavailable')).toBeTruthy();
    expect(getByText('notifications.settings.requiresGarminKey')).toBeTruthy();
    expect(queryByText('notifications.settings.requiresOAuth')).toBeNull();
  });

  it('names the refused Garmin key though the library still counts it as an alert source', async () => {
    const {
      settings,
      FfiSourceKind,
      FfiProviderState,
      FfiDataKind,
      FfiAvailability,
      FfiNotifyTiming,
    } = require('veloqrs');
    const { provider } = require('@/__tests__/__shared__/accountScreen');
    jest.spyOn(settings, 'getLibraryState').mockReturnValue({
      capabilities: [{ kind: FfiDataKind.LocalNotify, availability: FfiAvailability.Supplied }],
      failed: [],
    });
    jest
      .spyOn(settings, 'getLibrarySources')
      .mockReturnValue([{ kind: FfiSourceKind.Garmin, enabled: true }] as never);
    jest.spyOn(settings, 'getAccountScreenData').mockReturnValue({
      providers: [provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() })],
      removed: [],
      addable: [],
      compare: { now: { rows: [], notify: FfiNotifyTiming.OnOpen }, adding: [] },
    });
    const engine = require('@/shared/native/engine');
    jest.spyOn(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
    useAuthStore.setState({ authMethod: 'garmin', isDemoMode: false, athleteId: 'g1' });
    const { getByText, queryByTestId } = await render(<NotificationSection />);

    expect(getByText('notifications.settings.requiresGarminKey')).toBeTruthy();
    expect(queryByTestId('settings-notifications-timing')).toBeNull();
  });

  it('says a Garmin source alerts when Veloq opens', async () => {
    const {
      settings,
      FfiSourceKind,
      FfiDataKind,
      FfiAvailability,
      FfiNotifyTiming,
    } = require('veloqrs');
    const { provider } = require('@/__tests__/__shared__/accountScreen');
    jest.spyOn(settings, 'getLibraryState').mockReturnValue({
      capabilities: [{ kind: FfiDataKind.LocalNotify, availability: FfiAvailability.Supplied }],
      failed: [],
    });
    jest
      .spyOn(settings, 'getLibrarySources')
      .mockReturnValue([{ kind: FfiSourceKind.Garmin, enabled: true }] as never);
    jest.spyOn(settings, 'getAccountScreenData').mockReturnValue({
      providers: [provider(FfiSourceKind.Garmin)],
      removed: [],
      addable: [],
      compare: { now: { rows: [], notify: FfiNotifyTiming.OnOpen }, adding: [] },
      overlap: undefined,
    });
    const engine = require('@/shared/native/engine');
    jest.spyOn(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
    useAuthStore.setState({ authMethod: 'garmin', isDemoMode: false, athleteId: 'g1' });
    const { getByTestId } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-timing').props.children).toBe(
      'notifications.settings.garminOnOpen'
    );
  });

  it('still registers a token for an OAuth session', async () => {
    const registration = require('@/features/settings/lib/notifications/pushTokenRegistration');
    const register = jest.spyOn(registration, 'registerPushToken').mockResolvedValue(true);
    useNotificationPreferences.setState({ privacyAccepted: true });
    useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false, athleteId: 'i1' });
    const { getByTestId } = await render(<NotificationSection />);

    await act(async () => {
      fireEvent(getByTestId('settings-notifications-toggle'), 'valueChange', true);
    });
    await flush();

    expect(register).toHaveBeenCalledWith('i1');
  });
});

describe('the notification kind pages', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('veloqrs', 0);
  });

  const ALL = { ftp: true, runPace: true, swimPace: true };
  const SIGNIFICANCE = { fasterPercent: 2, ftpStepWatts: 5, strengthRecordWeeks: 8 };

  function seed(overrides: Partial<ReturnType<typeof useNotificationPreferences.getState>> = {}) {
    const setOptions = jest.fn();
    const setCategoryEnabled = jest.fn();
    useNotificationPreferences.setState({
      categories: {
        sectionPr: true,
        fitnessMilestone: true,
        slowerThanUsual: true,
        fasterThanUsual: true,
        newSection: true,
        strengthSession: true,
      },
      options: {
        prSource: PrSource.Both,
        milestoneFamilies: ALL,
        significance: SIGNIFICANCE,
        prSports: [],
        fasterSports: [],
      },
      setOptions,
      setCategoryEnabled,
      ...overrides,
    });
    return { setOptions, setCategoryEnabled };
  }

  describe('the Personal bests page', () => {
    const readFamilies = (
      prSports: FfiSportFamilyChoice[],
      fasterSports: FfiSportFamilyChoice[] = []
    ) =>
      jest.mocked(settings.notificationSportFamilies).mockReturnValue({ prSports, fasterSports });

    afterEach(() => {
      jest.mocked(settings.notificationSportFamilies).mockReset();
      jest
        .mocked(settings.notificationSportFamilies)
        .mockReturnValue({ prSports: [], fasterSports: [] });
    });

    it('draws a switch per family the library holds, in the state the engine gave', () => {
      seed();
      readFamilies([
        { family: FfiSportFamily.Run, on: true },
        { family: FfiSportFamily.Foot, on: false },
      ]);
      const { getByTestId, getByText } = render(<NotificationRecordsPage />);
      expect(getByTestId('notification-records-sport-run').props.accessibilityState).toEqual(
        expect.objectContaining({ checked: true })
      );
      expect(getByTestId('notification-records-sport-foot').props.accessibilityState).toEqual(
        expect.objectContaining({ checked: false })
      );
      expect(getByText('notifications.settings.offFootnote')).toBeTruthy();
    });

    it('draws no sports section for a library with one family', () => {
      seed();
      readFamilies([{ family: FfiSportFamily.Run, on: true }]);
      const { queryByTestId } = render(<NotificationRecordsPage />);
      expect(queryByTestId('notification-records-sport-run')).toBeNull();
    });

    it('writes a family off into the list, keeping every other choice', () => {
      const { setOptions } = seed();
      readFamilies([
        { family: FfiSportFamily.Run, on: true },
        { family: FfiSportFamily.Foot, on: true },
      ]);
      const { getByTestId } = render(<NotificationRecordsPage />);
      fireEvent.press(getByTestId('notification-records-sport-foot'));
      expect(setOptions).toHaveBeenCalledWith({
        prSource: PrSource.Both,
        milestoneFamilies: ALL,
        significance: SIGNIFICANCE,
        prSports: [FfiSportFamily.Foot],
        fasterSports: [],
      });
    });

    it('writes a family back on by taking it out of the list', () => {
      const { setOptions } = seed({
        options: {
          prSource: PrSource.Both,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [FfiSportFamily.Foot],
          fasterSports: [],
        },
      });
      readFamilies([
        { family: FfiSportFamily.Run, on: true },
        { family: FfiSportFamily.Foot, on: false },
      ]);
      const { getByTestId } = render(<NotificationRecordsPage />);
      fireEvent.press(getByTestId('notification-records-sport-foot'));
      expect(setOptions).toHaveBeenCalledWith(expect.objectContaining({ prSports: [] }));
    });

    it('writes the options with the record source the athlete picked, keeping the families', () => {
      const { setOptions } = seed();
      const { getByTestId } = render(<NotificationRecordsPage />);
      fireEvent.press(getByTestId('notification-records-sections'));
      expect(setOptions).toHaveBeenCalledWith({
        prSource: PrSource.Sections,
        milestoneFamilies: ALL,
        significance: SIGNIFICANCE,
        prSports: [],
        fasterSports: [],
      });
    });

    it('marks the stored source as the selected row', () => {
      seed({
        options: {
          prSource: PrSource.Routes,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [],
          fasterSports: [],
        },
      });
      const { getByTestId } = render(<NotificationRecordsPage />);
      expect(getByTestId('notification-records-routes').props.accessibilityState).toEqual(
        expect.objectContaining({ selected: true })
      );
      expect(getByTestId('notification-records-both').props.accessibilityState).toEqual(
        expect.objectContaining({ selected: false })
      );
    });
  });

  describe('the sports rows', () => {
    it('draws no rows for one family and one per family for two', () => {
      expect(sportFamilyRows([{ family: FfiSportFamily.Run, on: true }])).toEqual([]);
      expect(
        sportFamilyRows([
          { family: FfiSportFamily.Run, on: true },
          { family: FfiSportFamily.Foot, on: false },
        ])
      ).toEqual([
        { family: FfiSportFamily.Run, labelKey: 'sportFamilies.run', value: true },
        { family: FfiSportFamily.Foot, labelKey: 'sportFamilies.foot', value: false },
      ]);
    });
  });

  describe('the Faster than usual page', () => {
    afterEach(() => {
      jest.mocked(settings.notificationSportFamilies).mockReset();
      jest
        .mocked(settings.notificationSportFamilies)
        .mockReturnValue({ prSports: [], fasterSports: [] });
    });

    it('opens from the row of its kind', () => {
      expect(kindHasPage('fasterThanUsual')).toBe(true);
      expect(kindHasPage('slowerThanUsual')).toBe(false);
    });

    it('draws a switch per family in fasterSports, in the state the engine gave', () => {
      seed();
      jest.mocked(settings.notificationSportFamilies).mockReturnValue({
        prSports: [{ family: FfiSportFamily.Ride, on: false }],
        fasterSports: [
          { family: FfiSportFamily.Run, on: true },
          { family: FfiSportFamily.Foot, on: false },
        ],
      });
      const { getByTestId, queryByTestId } = render(<NotificationFasterPage />);
      expect(getByTestId('notification-faster-sport-run').props.accessibilityState).toEqual(
        expect.objectContaining({ checked: true })
      );
      expect(getByTestId('notification-faster-sport-foot').props.accessibilityState).toEqual(
        expect.objectContaining({ checked: false })
      );
      expect(queryByTestId('notification-faster-sport-ride')).toBeNull();
    });

    it('writes fasterSports and leaves prSports as it was', () => {
      const { setOptions } = seed({
        options: {
          prSource: PrSource.Both,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [FfiSportFamily.Ride],
          fasterSports: [],
        },
      });
      jest.mocked(settings.notificationSportFamilies).mockReturnValue({
        prSports: [],
        fasterSports: [
          { family: FfiSportFamily.Run, on: true },
          { family: FfiSportFamily.Foot, on: true },
        ],
      });
      const { getByTestId } = render(<NotificationFasterPage />);
      fireEvent.press(getByTestId('notification-faster-sport-foot'));
      expect(setOptions).toHaveBeenCalledWith({
        prSource: PrSource.Both,
        milestoneFamilies: ALL,
        significance: SIGNIFICANCE,
        prSports: [FfiSportFamily.Ride],
        fasterSports: [FfiSportFamily.Foot],
      });
    });

    it('draws no sports section for a library with one family', () => {
      seed();
      jest.mocked(settings.notificationSportFamilies).mockReturnValue({
        prSports: [],
        fasterSports: [{ family: FfiSportFamily.Run, on: true }],
      });
      const { queryByTestId } = render(<NotificationFasterPage />);
      expect(queryByTestId('notification-faster-sport-run')).toBeNull();
    });
  });

  describe('the Fitness milestones page', () => {
    it('writes the options with FTP off, keeping the record source', () => {
      const { setOptions } = seed({
        options: {
          prSource: PrSource.Routes,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [],
          fasterSports: [],
        },
      });
      const { getByTestId } = render(<NotificationMilestonesPage />);
      fireEvent.press(getByTestId('notification-milestone-ftp'));
      expect(setOptions).toHaveBeenCalledWith({
        prSource: PrSource.Routes,
        milestoneFamilies: { ftp: false, runPace: true, swimPace: true },
        significance: SIGNIFICANCE,
        prSports: [],
        fasterSports: [],
      });
    });

    it('draws a switch for every family and writes the pace switch off', () => {
      const { setOptions } = seed();
      const { getByTestId } = render(<NotificationMilestonesPage />);
      expect(getByTestId('notification-milestone-ftp')).toBeTruthy();
      expect(getByTestId('notification-milestone-swimPace')).toBeTruthy();
      fireEvent.press(getByTestId('notification-milestone-runPace'));
      expect(setOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          milestoneFamilies: { ftp: true, runPace: false, swimPace: true },
        })
      );
      expect(
        milestoneFamilyRows({
          prSource: PrSource.Both,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [],
          fasterSports: [],
        }).map((row) => row.key)
      ).toEqual(['ftp', 'runPace', 'swimPace']);
    });
  });

  describe('the cross-link row on an Insights category', () => {
    it('writes the notification kind flag, not the layout', () => {
      const { setCategoryEnabled } = seed();
      const { getByTestId } = render(<NotificationKindLink category="section_pr" />);
      fireEvent.press(getByTestId('notification-kind-link-section_pr'));
      expect(setCategoryEnabled).toHaveBeenCalledWith('sectionPr', false);
    });

    it('reads the flag of the kind the category announces under', () => {
      seed({
        categories: {
          sectionPr: true,
          fitnessMilestone: false,
          slowerThanUsual: true,
          fasterThanUsual: true,
          newSection: true,
          strengthSession: true,
        },
      });
      const { getByTestId } = render(<NotificationKindLink category="fitness_milestone" />);
      expect(
        getByTestId('notification-kind-link-fitness_milestone').props.accessibilityState
      ).toEqual(expect.objectContaining({ checked: false }));
    });

    it('draws nothing for a category that never pushes', () => {
      seed();
      const { queryByTestId } = render(<NotificationKindLink category="hrv_trend" />);
      expect(queryByTestId('notification-kind-link-hrv_trend')).toBeNull();
      expect(notificationKindFor('hrv_trend')).toBeNull();
      expect(notificationKindFor('route')).toBe('sectionPr');
    });
  });

  describe('the page an Insights category opens', () => {
    it.each(['section_pr', 'route', 'fitness_milestone'])(
      'hosts the link row for %s',
      (category) => {
        seed();
        const { getByTestId } = render(<InsightCategoryPage category={category} />);
        expect(getByTestId(`notification-kind-link-${category}`)).toBeTruthy();
      }
    );

    it('hosts no link row for a category that never pushes', () => {
      seed();
      const { queryByTestId } = render(<InsightCategoryPage category="hrv_trend" />);
      expect(queryByTestId('notification-kind-link-hrv_trend')).toBeNull();
    });

    describe('the Sports section', () => {
      const layout = (families: [number, boolean][]) => [
        ...['route', 'section_pr'].map((id) => ({
          id,
          shown: true,
          anchor: false,
          sportFamilies: families.map(([family, on]) => ({ family, on })),
        })),
        { id: 'period_comparison', shown: true, anchor: false, sportFamilies: [] },
      ];

      beforeEach(() => useVariant('veloqrs', 0));

      function withLayout(blocks: ReturnType<typeof layout>) {
        const { settings } = require('veloqrs');
        jest.spyOn(settings, 'screenLayout').mockReturnValue(blocks);
        return settings;
      }

      it('draws one switch per family the library holds, each as the engine reports it', () => {
        seed();
        const { FfiSportFamily } = require('veloqrs');
        withLayout(
          layout([
            [FfiSportFamily.Ride, true],
            [FfiSportFamily.Run, false],
          ])
        );
        const { getByTestId, queryByTestId } = render(<InsightCategoryPage category="route" />);
        expect(getByTestId('insight-sport-family-route-Ride')).toBeChecked();
        expect(getByTestId('insight-sport-family-route-Run')).not.toBeChecked();
        expect(queryByTestId('insight-sport-family-route-Water')).toBeNull();
      });

      it('draws none for a category that carries no sport', () => {
        seed();
        const { FfiSportFamily } = require('veloqrs');
        withLayout(
          layout([
            [FfiSportFamily.Ride, true],
            [FfiSportFamily.Run, true],
          ])
        );
        const { queryByTestId } = render(<InsightCategoryPage category="period_comparison" />);
        expect(queryByTestId('insight-sport-family-period_comparison-Ride')).toBeNull();
      });

      it('draws none for a library with one family', () => {
        seed();
        const { FfiSportFamily } = require('veloqrs');
        withLayout(layout([[FfiSportFamily.Ride, true]]));
        const { queryByTestId } = render(<InsightCategoryPage category="route" />);
        expect(queryByTestId('insight-sport-family-route-Ride')).toBeNull();
      });

      it('stores the families switched off when one is turned off', () => {
        seed();
        const { FfiSportFamily } = require('veloqrs');
        const settings = withLayout(
          layout([
            [FfiSportFamily.Ride, true],
            [FfiSportFamily.Run, true],
          ])
        );
        const write = jest.spyOn(settings, 'setInsightsSportFamilies').mockImplementation(() => {});
        const { getByTestId } = render(<InsightCategoryPage category="route" />);
        fireEvent(getByTestId('insight-sport-family-route-Run'), 'valueChange', false);
        expect(write).toHaveBeenCalledWith('route', [FfiSportFamily.Run]);
      });
    });
  });
});
