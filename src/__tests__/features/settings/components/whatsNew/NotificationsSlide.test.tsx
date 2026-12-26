/**
 * Scenario: the tour is where notifications are asked for. The slide draws
 * example notifications from the sentences a real one is built from, and offers
 * Turn on and Never remind me again where the account can receive pushes.
 *
 * Expected behaviour: Turn on raises the system prompt once and, granted, stores
 * consent, the preference and the slide's answer. Never remind me again stores
 * the answer and asks nothing of the system. An account that cannot receive
 * pushes sees the examples with no buttons and a line saying why.
 */

import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { NotificationsSlide } from '@/features/settings/components/whatsNew/NotificationsSlide';
import { requestNotificationPermission } from '@/features/settings/lib/notifications/notificationService';
import { NO_TOUR_OFFER } from '@/features/settings/lib/tour/tourOffer';
import { useNotificationPreferences } from '@/features/settings/stores/NotificationPreferencesStore';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { useAuthStore } from '@/shared/app/AuthStore';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());
jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  requestNotificationPermission: jest.fn(),
}));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
  setSettingThroughEngine: jest.fn().mockResolvedValue(true),
}));

const request = jest.mocked(requestNotificationPermission);
const prefs = () => useNotificationPreferences.getState();
const answer = () => useWhatsNewStore.getState().tourOffer.answers.notifications;

async function press(testID: string): Promise<void> {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
}

beforeEach(() => {
  request.mockReset().mockResolvedValue('granted');
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, authMethod: 'oauth' });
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
      newSection: true,
      strengthSession: true,
    },
    isLoaded: true,
  });
  useWhatsNewStore.setState({ tourOffer: NO_TOUR_OFFER });
});

const refusedKeySpies: jest.SpyInstance[] = [];

function refuseGarminKey(): void {
  const {
    settings,
    FfiSourceKind,
    FfiProviderState,
    FfiDataKind,
    FfiAvailability,
    FfiNotifyTiming,
  } = require('veloqrs');
  const { provider } = require('@/__tests__/__shared__/accountScreen');
  const spy = <T extends object>(target: T, method: keyof T) => {
    const s = jest.spyOn(target as never, method as never) as jest.SpyInstance;
    refusedKeySpies.push(s);
    return s;
  };
  spy(settings, 'getLibraryState').mockReturnValue({
    capabilities: [{ kind: FfiDataKind.LocalNotify, availability: FfiAvailability.Supplied }],
    failed: [],
  });
  spy(settings, 'getLibrarySources').mockReturnValue([
    { kind: FfiSourceKind.Garmin, enabled: true },
  ] as never);
  spy(settings, 'getAccountScreenData').mockReturnValue({
    providers: [provider(FfiSourceKind.Garmin, { state: FfiProviderState.KeyNeeded.new() })],
    removed: [],
    addable: [],
    compare: { now: { rows: [], notify: FfiNotifyTiming.OnOpen }, adding: [] },
  });
  const engine = require('@/shared/native/engine');
  spy(engine, 'getEngine').mockReturnValue({ subscribe: () => () => {} });
  useAuthStore.setState({ authMethod: 'garmin', isDemoMode: false, athleteId: 'g1' });
}

describe('a refused Garmin key', () => {
  // The spies would otherwise answer every later test with a library of one refused key.
  afterEach(() => {
    refusedKeySpies.splice(0).forEach((s) => s.mockRestore());
  });

  it('shows the lost-key line and no Turn on button', async () => {
    refuseGarminKey();
    await render(<NotificationsSlide />);
    expect(screen.getByText('notifications.settings.requiresGarminKey')).toBeTruthy();
    expect(screen.queryByTestId('tour-notifications-turn-on')).toBeNull();
  });
});

describe('Turn on', () => {
  it('raises the system prompt once and stores consent, the preference and the answer', async () => {
    await render(<NotificationsSlide />);
    await press('tour-notifications-turn-on');

    expect(request).toHaveBeenCalledTimes(1);
    expect(prefs().privacyAccepted).toBe(true);
    expect(prefs().enabled).toBe(true);
    expect(answer()).toBe('on');
    expect(screen.queryByTestId('tour-notifications-turn-on')).toBeNull();
  });

  it('stores nothing when the system prompt is refused, and asks again on the next tap', async () => {
    request.mockResolvedValueOnce('askable');
    await render(<NotificationsSlide />);
    await press('tour-notifications-turn-on');

    expect(prefs().enabled).toBe(false);
    expect(prefs().privacyAccepted).toBe(false);
    expect(answer()).toBeUndefined();

    await press('tour-notifications-turn-on');
    expect(request).toHaveBeenCalledTimes(2);
    expect(prefs().enabled).toBe(true);
  });
});

describe('Never remind me again', () => {
  it('stores the answer, asks nothing of the system, and offers no buttons again', async () => {
    await render(<NotificationsSlide />);
    await press('tour-notifications-never');

    expect(request).not.toHaveBeenCalled();
    expect(answer()).toBe('never');
    expect(prefs().enabled).toBe(false);
    expect(screen.queryByTestId('tour-notifications-turn-on')).toBeNull();
    expect(screen.getByText('notifications.prompt.settingsHint')).toBeTruthy();
  });
});
