import React from 'react';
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
import { useAuthStore, type AuthMethod } from '@/shared/app/AuthStore';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';
import { Alert, Linking, type AlertButton, AppState, type AppStateStatus } from 'react-native';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import * as fs from 'fs';
import * as path from 'path';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { ProfileAccountSection } from '@/features/settings/components/ProfileAccountSection';
import {
  notificationAvailability,
  notificationLine,
} from '@/features/settings/lib/notifications/notificationAvailability';
import {
  FfiNotifyTiming,
  FfiSportFamily,
  Preset,
  settings,
  type FfiSportFamilyChoice,
} from 'veloqrs';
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

const LOCALES_DIR = path.join(__dirname, '../../../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

const NO_PERSONAL_DATA = [
  /no personal data/i,
  /ingen personlige data/i,
  /kei persönlichi date/i,
  /keine persönlichen daten/i,
  /no se almacenan datos personales/i,
  /aucune donnée personnelle/i,
  /nessun dato personale/i,
  /個人データは保存されません/,
  /geen persoonlijke gegevens/i,
  /żadne dane osobowe/i,
  /nenhum dado pessoal/i,
  /不存储个人数据/,
];

function briefOf(locale: string): string {
  const notifications = resolvedLocale(locale).notifications as unknown as {
    privacy: { brief: string };
  };
  return notifications.privacy.brief;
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
      vaultIt('offers one for each flag once notifications are on', async () => {
        givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
        const { getByTestId } = await render(<NotificationSection />);
        expect(getByTestId('settings-notifications-sectionPr')).toBeTruthy();
        expect(getByTestId('settings-notifications-fitnessMilestone')).toBeTruthy();
        expect(getByTestId('settings-notifications-fasterThanUsual')).toBeTruthy();
        expect(getByTestId('settings-notifications-strengthSession')).toBeTruthy();
        expect(getByTestId('settings-notifications-footnote')).toBeTruthy();
      });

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

      vaultIt('reads the flags rather than holding its own copy', async () => {
        givenPreferences(true, { sectionPr: false, fitnessMilestone: true });
        const { getByTestId } = await render(<NotificationSection />);
        expect(getByTestId('settings-notifications-sectionPr')).not.toBeChecked();
        expect(getByTestId('settings-notifications-fitnessMilestone')).toBeChecked();
      });

      vaultIt('names every switch, the two categories apart', async () => {
        givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
        const { getAllByRole, getByRole } = await render(<NotificationSection />);

        expect(getAllByRole('switch')).toHaveLength(5);
        expect(getByRole('switch', { name: 'notifications.settings.enable' })).toBeTruthy();
        expect(getByRole('switch', { name: 'notifications.settings.sectionPr' })).toBeTruthy();
        expect(
          getByRole('switch', { name: 'notifications.settings.fitnessMilestone' })
        ).toBeTruthy();
      });

      vaultIt('turns a category off from a tap on its name', async () => {
        givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
        const { getByText } = await render(<NotificationSection />);

        await fireEvent.press(getByText('notifications.settings.sectionPr'));

        expect(setCategoryEnabled).toHaveBeenCalledTimes(1);
        expect(setCategoryEnabled).toHaveBeenCalledWith('sectionPr', false);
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

      vaultIt(
        'is not drawn while notifications are off, so a switch cannot promise a push',
        async () => {
          givenPreferences(false, { sectionPr: true, fitnessMilestone: true });
          const { queryByTestId } = await render(<NotificationSection />);
          expect(queryByTestId('settings-notifications-sectionPr')).toBeNull();
          expect(queryByTestId('settings-notifications-fitnessMilestone')).toBeNull();
        }
      );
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
      vaultIt('is an alert with the privacy strings and the decline button first', async () => {
        await turnOn(await render(<NotificationSection />));

        expect(alertSpy).toHaveBeenCalledTimes(1);
        const { title, body, buttons } = lastAlert();
        expect(title).toBe('notifications.privacy.title');
        expect(body).toBe('notifications.privacy.brief');
        expect(buttons.map((b) => b.text)).toEqual([
          'common.cancel',
          'notifications.privacy.accept',
        ]);
        expect(buttons[0].style).toBe('cancel');
      });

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

    /**
     * The notification privacy notice is the consent given before a push token
     * leaves the device. It says the athlete ID and the token are kept on the
     * server, so it must not also claim that no personal data is kept: an
     * identifier stored to route a push is personal data.
     */

    /** Each language's form of the claim, so a locale that has the notice cannot carry it. */

    vaultDescribe('notification privacy notice', () => {
      it.each(locales)('%s does not claim that no personal data is stored', (locale) => {
        const brief = briefOf(locale);
        expect(brief).toBeTruthy();
        for (const claim of NO_PERSONAL_DATA) {
          expect(brief).not.toMatch(claim);
        }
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

    vaultIt('offers the dialog while the system will still show it', async () => {
      mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: true });
      const { getByTestId } = await render(<NotificationSection />);
      await flush();

      expect(useNotificationPreferences.getState().enabled).toBe(true);
      expect(getByTestId('settings-notifications-blocked-allow')).toBeTruthy();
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

    vaultIt('shows no notice while both are on', async () => {
      mockGetPermissions.mockResolvedValue({ status: 'granted', canAskAgain: true });
      const { queryByTestId } = await render(<NotificationSection />);
      await flush();

      expect(queryByTestId('settings-notifications-blocked')).toBeNull();
    });

    vaultIt('shows no notice before the athlete has asked when notifications are off', async () => {
      useNotificationPreferences.setState({ enabled: false });
      mockGetPermissions.mockResolvedValue({ status: 'denied', canAskAgain: false });
      const { queryByTestId } = await render(<NotificationSection />);
      await flush();

      expect(queryByTestId('settings-notifications-blocked')).toBeNull();
    });
  });
});

vaultDescribe('sourceScreens', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/AuthStore', 2);
    useVariant('expo-notifications', 3);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engineStatus', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: the notification switch and the account card read the auth state
   * to say which source the athlete is signed in to.
   *
   * Expected behaviour: the switch is live for an OAuth session alone, and the
   * card names a demo and no other sign-in method.
   */

  beforeEach(() => {
    useNotificationPreferences.setState({ enabled: false, isLoaded: true });
  });

  describe.each<[AuthMethod, boolean, boolean, string | null]>([
    ['oauth', false, true, null],
    ['apiKey', false, false, null],
    ['demo', true, false, 'settings.authDemo'],
    [null, false, false, null],
    ['oauth', true, false, null],
  ])('%s, demo flag %s', (authMethod, isDemoMode, toggleEnabled, cardLine) => {
    beforeEach(() => {
      useAuthStore.setState({ authMethod, isDemoMode, athleteId: 'i1' });
    });

    it('enables the notification switch only for a live OAuth session', async () => {
      const tree = await render(<NotificationSection />);
      const toggle = tree.getByTestId('settings-notifications-toggle');
      if (toggleEnabled) expect(toggle).toBeEnabled();
      else expect(toggle).toBeDisabled();
    });

    it('names no sign-in method on the profile card', async () => {
      const tree = await render(<ProfileAccountSection athlete={{ name: 'Rider' }} />);
      if (cardLine) expect(tree.getByText(cardLine)).toBeTruthy();
      else expect(tree.queryByText(/settings\.auth|intervals\.icu/)).toBeNull();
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

  vaultIt('says beneath the Garmin switch that alerts come when the app opens', async () => {
    useAuthStore.setState({ authMethod: 'garmin', isDemoMode: false, athleteId: 'g1' });
    const { getByTestId, getByText } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-timing')).toBeTruthy();
    expect(getByText('login.compareNotifyOnOpen')).toBeTruthy();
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

vaultDescribe('notificationAvailability', () => {
  /**
   * Scenario: the settings card asks whether push is possible for the source it
   * is signed in to, and why not when it is not.
   *
   * Expected behaviour: demo gets the sign-in reason with its one action, a
   * personal API key gets the OAuth reason with no action, and the categories
   * are drawn only when push is possible and notifications are on.
   */

  vaultIt('gives the sign-in reason and its action in demo, and no categories', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: null, isDemoMode: true }),
        canEnable: false,
        enabled: false,
        intervalsOrigin: true,
      })
    ).toEqual({
      notice: 'notifications.settings.requiresSignIn',
      action: 'signIn',
      showCategories: false,
    });
  });

  vaultIt('gives the OAuth reason with no action for a personal API key', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: 'apiKey' }),
        canEnable: false,
        enabled: true,
        intervalsOrigin: true,
      })
    ).toEqual({
      notice: 'notifications.settings.requiresOAuth',
      action: null,
      showCategories: false,
    });
  });

  vaultIt('gives the OAuth reason for a personal API key whatever the library reads', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: 'apiKey' }),
        canEnable: false,
        enabled: false,
        intervalsOrigin: false,
      })
    ).toMatchObject({ notice: 'notifications.settings.requiresOAuth' });
  });

  vaultIt('says a library with no intervals.icu account needs one to be connected', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: null }),
        canEnable: false,
        enabled: false,
        intervalsOrigin: false,
      })
    ).toEqual({
      notice: 'notifications.settings.requiresIntervals',
      action: null,
      showCategories: false,
    });
  });

  vaultIt('draws no reason and no categories when push is possible but off', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: 'oauth' }),
        canEnable: true,
        enabled: false,
        intervalsOrigin: true,
      })
    ).toEqual({ notice: null, action: null, showCategories: false });
  });

  vaultIt('draws the categories and no reason once push is possible and on', () => {
    expect(
      notificationAvailability({
        source: sourceFor({ authMethod: 'oauth' }),
        canEnable: true,
        enabled: true,
        intervalsOrigin: true,
      })
    ).toEqual({ notice: null, action: null, showCategories: true });
  });
});

vaultDescribe('notification card with push impossible', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/AuthStore', 2);
    useVariant('expo-notifications', 3);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/native/engineStatus', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/TopSafeAreaContext', 1);
    useVariant('@tanstack/react-query', 1);
  });

  /**
   * Scenario: a demo session opens notification settings with the categories
   * still stored as the athlete left them.
   *
   * Expected behaviour: the reason and its Sign in action are the card's first
   * line, no category switch is drawn, and the stored choices are not rewritten,
   * so turning notifications on later shows them as they were.
   */

  it('shows the sign-in reason and its action in demo, and draws no category switch', async () => {
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true, athleteId: 'demo' });
    givenPreferences(true, { sectionPr: true, fitnessMilestone: true });
    const { getByTestId, queryByTestId } = await render(<NotificationSection />);

    expect(getByTestId('settings-notifications-unavailable')).toBeTruthy();
    expect(getByTestId('settings-notifications-sign-in')).toBeTruthy();
    expect(queryByTestId('settings-notifications-sectionPr')).toBeNull();
    expect(queryByTestId('settings-notifications-fitnessMilestone')).toBeNull();
  });

  it('keeps the stored choices and shows them once notifications can be on', async () => {
    useAuthStore.setState({ authMethod: 'demo', isDemoMode: true, athleteId: 'demo' });
    givenPreferences(false, { sectionPr: false, fitnessMilestone: true });
    const tree = await render(<NotificationSection />);
    expect(tree.queryByTestId('settings-notifications-sectionPr')).toBeNull();

    await act(async () => {
      useAuthStore.setState({ authMethod: 'oauth', isDemoMode: false, athleteId: 'i1' });
      useNotificationPreferences.setState({ enabled: true } as never);
    });

    expect(useNotificationPreferences.getState().categories).toEqual({
      sectionPr: false,
      fitnessMilestone: true,
    });
    expect(tree.getByTestId('settings-notifications-sectionPr')).not.toBeChecked();
    expect(tree.getByTestId('settings-notifications-fitnessMilestone')).toBeChecked();
    expect(tree.queryByTestId('settings-notifications-unavailable')).toBeNull();
  });
});

/**
 * Scenario: a notification surface says why alerts come when they do, read from
 * the library's sources and not from the sign-in method alone.
 *
 * Expected behaviour: a personal API key that cannot announce is told to sign in
 * with OAuth, not to sign in; a library whose alerts come when the app opens says
 * so; demo and a signed-out session are told to sign in.
 */
vaultDescribe('notificationLine', () => {
  vaultIt('tells an API key library to sign in with OAuth, not to sign in', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: 'apiKey' }),
        canNotify: false,
        timing: FfiNotifyTiming.None,
      })
    ).toBe('needsOAuth');
  });

  vaultIt('says a Garmin library alerts when the app opens', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: 'garmin' }),
        canNotify: true,
        timing: FfiNotifyTiming.OnOpen,
      })
    ).toBe('onOpen');
  });

  vaultIt('says an API key beside a Garmin connection alerts when the app opens', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: 'apiKey' }),
        canNotify: true,
        timing: FfiNotifyTiming.OnOpen,
      })
    ).toBe('onOpen');
  });

  vaultIt('says a library that pushes alerts as changes happen', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: 'oauth' }),
        canNotify: true,
        timing: FfiNotifyTiming.Push,
      })
    ).toBe('push');
  });

  vaultIt('says a files library needs a source that sends activities', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: 'files' }),
        canNotify: false,
        timing: FfiNotifyTiming.None,
      })
    ).toBe('needsSource');
  });

  vaultIt(
    'says a Garmin library with nothing announcing needs a source that sends activities',
    () => {
      expect(
        notificationLine({
          source: sourceFor({ authMethod: 'garmin' }),
          canNotify: false,
          timing: FfiNotifyTiming.None,
        })
      ).toBe('needsSource');
    }
  );

  vaultIt('says demo and a signed-out session need a sign-in', () => {
    expect(
      notificationLine({
        source: sourceFor({ authMethod: null, isDemoMode: true }),
        canNotify: false,
        timing: FfiNotifyTiming.None,
      })
    ).toBe('needsSignIn');
    expect(notificationLine({ source: null, canNotify: false, timing: FfiNotifyTiming.None })).toBe(
      'needsSignIn'
    );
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

    it('draws no switch for a family with no rung yet', () => {
      seed();
      const { queryByTestId } = render(<NotificationMilestonesPage />);
      expect(queryByTestId('notification-milestone-runPace')).toBeNull();
      expect(queryByTestId('notification-milestone-swimPace')).toBeNull();
      expect(
        milestoneFamilyRows({
          prSource: PrSource.Both,
          milestoneFamilies: ALL,
          significance: SIGNIFICANCE,
          prSports: [],
          fasterSports: [],
        })
      ).toHaveLength(1);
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
