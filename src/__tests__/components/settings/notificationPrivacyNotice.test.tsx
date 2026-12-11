/**
 * Scenario: turning notifications on for the first time shows the notice that
 * names what the server stores and who routes the push.
 *
 * Expected behaviour: it is the platform alert, the decline button comes first,
 * accepting continues to the permission request, and declining or dismissing
 * leaves notifications off.
 */

import React from 'react';
import { Alert, Linking, type AlertButton } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';

import { NotificationSection } from '@/features/settings/components/NotificationSection';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { resolvedLocale } from '../../i18n/resolvedLocale';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
const mockGetPermissions = jest.fn();
const mockRequestPermissions = jest.fn();
jest.mock('expo-notifications', () => ({
  ...jest.requireActual('expo-notifications'),
  getPermissionsAsync: () => mockGetPermissions(),
  requestPermissionsAsync: () => mockRequestPermissions(),
}));
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ authMethod: 'oauth', isDemoMode: false }),
}));

const setEnabled = jest.fn();
const acceptPrivacy = jest.fn();
let alertSpy: jest.SpyInstance;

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

beforeEach(() => {
  setEnabled.mockReset();
  acceptPrivacy.mockReset();
  mockGetPermissions.mockReset().mockResolvedValue({ status: 'denied', canAskAgain: true });
  mockRequestPermissions.mockReset().mockResolvedValue({ status: 'granted', canAskAgain: true });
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
    expect(buttons.map((b) => b.text)).toEqual(['common.cancel', 'notifications.privacy.accept']);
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

const LOCALES_DIR = path.join(__dirname, '../../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

/** Each language's form of the claim, so a locale that has the notice cannot carry it. */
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

vaultDescribe('notification privacy notice', () => {
  it.each(locales)('%s does not claim that no personal data is stored', (locale) => {
    const brief = briefOf(locale);
    expect(brief).toBeTruthy();
    for (const claim of NO_PERSONAL_DATA) {
      expect(brief).not.toMatch(claim);
    }
  });
});
