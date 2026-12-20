import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import {
  initialiseNotifications,
  presentActivityNotification,
} from '@/features/settings/lib/notifications/notificationService';
import { ACTIVITY_CHANNEL_NAME_KEYS } from '@/features/settings/lib/notifications/activityChannels';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-notifications', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-notifications', [
    () => ({
      ...jest.requireActual('expo-notifications'),
      setNotificationHandler: jest.fn(),
      setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      deleteNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
    }),
    () => ({
      ...jest.requireActual('expo-notifications'),
      scheduleNotificationAsync: jest.fn().mockResolvedValue('sync-progress'),
      dismissNotificationAsync: jest.fn().mockResolvedValue(undefined),
      setNotificationHandler: jest.fn(),
      setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
      AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2 },
      getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
      addNotificationResponseReceivedListener: jest.fn().mockReturnValue({ remove: jest.fn() }),
    }),
  ])
);

const mockEnsure = jest.fn().mockResolvedValue(undefined);

jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) =>
    name === 'VeloqPush' ? { ensureActivityChannels: (...a: unknown[]) => mockEnsure(...a) } : null,
}));

jest.mock('@/features/insights', () => jest.requireActual('@/features/insights/lib/pushPayload'));

jest.mock('@/theme', () => ({
  ...jest.requireActual('@/theme'),
  nativeColours: { notificationAccent: '#2F6699' },
}));

const channelsWith = (id: string) =>
  (Notifications.setNotificationChannelAsync as jest.Mock).mock.calls
    .filter(([channelId]) => channelId === id)
    .map(([, channel]) => channel);

const channelNames = (id: string) => channelsWith(id).map((channel) => channel.name);

const ensureActivityChannels = mockEnsure;
const lastNames = (): Record<string, string> => ensureActivityChannels.mock.calls.at(-1)?.[0];

const originalOS = Platform.OS;

const lastCall = () => {
  const calls = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls;
  return calls[calls.length - 1][0];
};

async function onPlatform(os: string, run: () => Promise<void>) {
  const original = Platform.OS;
  (Platform as { OS: string }).OS = os;
  try {
    await run();
  } finally {
    (Platform as { OS: string }).OS = original;
  }
}

afterAll(settleVariants);

describe('insightsChannelName', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 0);
  });

  /**
   * Scenario: Android lists the insights channel by name in the system's
   * notification settings, and the app created it with an English name whatever
   * language the athlete reads. The channel is created on mount, before the
   * launch has loaded any locale bundle.
   *
   * Expected behaviour: the channel is named in the app's language once the
   * bundles load, renamed when the language changes, and never named with an
   * unresolved key.
   */

  beforeAll(() => {
    (Platform as { OS: string }).OS = 'android';
  });

  afterAll(() => {
    (Platform as { OS: string }).OS = originalOS;
  });

  describe('the activity channel names', () => {
    it('waits for the bundles, names every kind in their language, and follows a change', async () => {
      expect(i18n.isInitialized).toBeFalsy();
      initialiseNotifications();
      expect(ensureActivityChannels).not.toHaveBeenCalled();

      await initialiseI18n('de-DE');
      expect(Object.keys(lastNames()).sort()).toEqual(
        Object.keys(ACTIVITY_CHANNEL_NAME_KEYS).sort()
      );
      expect(lastNames().sectionPr).toBe(i18n.t('notifications.settings.sectionPr'));
      expect(lastNames().recorded).toBe(i18n.t('notifications.activityRecorded.title'));

      await changeLanguage('fr');
      expect(lastNames().sectionPr).toBe(i18n.t('notifications.settings.sectionPr'));
      expect(lastNames().sectionPr).not.toBe(
        i18n.getFixedT('de-DE')('notifications.settings.sectionPr')
      );

      for (const call of ensureActivityChannels.mock.calls) {
        for (const name of Object.values<string>(call[0]))
          expect(name).not.toMatch(/^notifications\./);
      }
    });

    it('names the link channel in the same language, once the bundles are loaded', () => {
      expect(channelNames('veloq-link').at(-1)).toBe(i18n.t('remoteLink.wakeChannelName'));
      for (const name of channelNames('veloq-link')) expect(name).not.toMatch(/^remoteLink\./);
    });
  });

  /**
   * Scenario: a new PR or fitness milestone is informational, and a channel at
   * IMPORTANCE_HIGH turns each one into a heads-up banner over whatever app is
   * open. The channels are created natively, one per kind, and JavaScript only
   * names them.
   */

  describe('the activity channels', () => {
    beforeEach(() => jest.clearAllMocks());

    it('creates no channel of its own for activity entries', async () => {
      await changeLanguage('en-GB');

      const calls = (Notifications.setNotificationChannelAsync as jest.Mock).mock.calls;
      expect(calls.map(([id]) => id)).toEqual(['veloq-link']);
      expect(ensureActivityChannels).toHaveBeenCalled();
    });

    vaultIt('touches no channel on iOS', () => {
      (Platform as { OS: string }).OS = 'ios';
      try {
        initialiseNotifications();
      } finally {
        (Platform as { OS: string }).OS = 'android';
      }

      expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
      expect(ensureActivityChannels).not.toHaveBeenCalled();
    });
  });
});

describe('syncNotification', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 1);
  });

  /**
   * Scenario: expo-notifications reads the Android channel from the trigger and
   * nowhere else. A channel named in `content` with `trigger: null` is dropped,
   * and the notification lands on expo's own fallback channel, which is
   * hardcoded IMPORTANCE_HIGH, so a notification that means to be quiet has to
   * name its channel in the trigger.
   *
   * Expected behaviour: the channel travels in the trigger, so it is the shape
   * the library consumes rather than the shape the code happened to produce.
   */

  describe('the activity notification names its own channel', () => {
    beforeEach(() => jest.clearAllMocks());

    vaultIt('sends an activity notification on the activity channel', async () => {
      await onPlatform('android', () => presentActivityNotification('a1', 'Ride', 'Done'));

      expect(lastCall().trigger).toEqual({ channelId: 'veloq-activity-recorded' });
    });

    it('delays the post by the seconds asked, still on the activity channel', async () => {
      await onPlatform('android', () =>
        presentActivityNotification('a1', 'Ride', 'Done', undefined, 20)
      );
      expect(lastCall().trigger).toEqual({
        type: 'timeInterval',
        seconds: 20,
        channelId: 'veloq-activity-recorded',
      });

      await onPlatform('ios', () =>
        presentActivityNotification('a1', 'Ride', 'Done', undefined, 20)
      );
      expect(lastCall().trigger).toEqual({ type: 'timeInterval', seconds: 20 });
    });

    vaultIt('leaves the trigger null on iOS', async () => {
      await onPlatform('ios', () => presentActivityNotification('a1', 'Ride', 'Done'));

      const calls = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls;
      for (const [request] of calls) expect(request.trigger).toBeNull();
    });
  });

  describe('notification handler differentiation', () => {
    vaultIt('shows banner and list for insight notifications', () => {
      initialiseNotifications();

      const handlerCall = (Notifications.setNotificationHandler as jest.Mock).mock.calls[0][0];
      const insightNotification = {
        request: {
          identifier: 'some-insight-uuid',
          content: { data: { route: '/insights' } },
        },
      } as unknown as Notifications.Notification;

      return handlerCall
        .handleNotification(insightNotification)
        .then((result: Notifications.NotificationBehavior) => {
          expect(result.shouldShowBanner).toBe(true);
          expect(result.shouldShowList).toBe(true);
          expect(result.shouldPlaySound).toBe(false);
          expect(result.shouldShowAlert).toBeUndefined();
        });
    });

    it('lets the rest-end alert sound with the app in front', async () => {
      initialiseNotifications();

      const handlerCall = (Notifications.setNotificationHandler as jest.Mock).mock.calls[0][0];
      const result = await handlerCall.handleNotification({
        request: { identifier: 'strength-rest-end', content: { data: {} } },
      });

      expect(result.shouldPlaySound).toBe(true);
    });
  });

  // ============================================================
  // NOTIFICATION TAP HANDLER (setupNotificationResponseHandler)
  // ============================================================

  describe('notification tap handler', () => {
    let { router } = require('expo-router') as {
      router: { push: jest.Mock; navigate: jest.Mock };
    };
    const {
      setupNotificationResponseHandler,
    } = require('@/features/settings/lib/notifications/notificationService');
    const { useAuthStore } = require('@/shared/app/AuthStore');
    let addListenerMock: jest.Mock;

    /** A tap routes once the credential is read, and only for the athlete it names. */
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };

    beforeEach(() => {
      jest.clearAllMocks();
      router = require('expo-router').router;
      addListenerMock = Notifications.addNotificationResponseReceivedListener as jest.Mock;
      useAuthStore.setState({ athleteId: 'i1', isAuthenticated: true, isLoading: false });
    });

    it('navigates to activity on tap with activityId', async () => {
      setupNotificationResponseHandler();

      const callback = addListenerMock.mock.calls[0][0];
      const response = {
        notification: {
          request: {
            identifier: 'tap-test-activity',
            content: {
              data: { activityId: 'act-123', route: '/routes', athleteId: 'i1' },
            },
          },
        },
      };

      callback(response);
      await settle();
      expect(router.push).toHaveBeenCalledWith('/activity/act-123');
    });

    it('opens Record on a tap on the rest-end alert, which names no athlete', async () => {
      setupNotificationResponseHandler();

      addListenerMock.mock.calls[0][0]({
        notification: {
          request: { identifier: 'strength-rest-end', content: { data: { restAlert: true } } },
        },
      });
      await settle();

      expect(router.navigate).toHaveBeenCalledWith('/record');
    });

    it('navigates to section when sectionId provided without activityId', async () => {
      setupNotificationResponseHandler();

      const callback = addListenerMock.mock.calls[0][0];
      const response = {
        notification: {
          request: {
            identifier: 'tap-test-section',
            content: {
              data: { sectionId: 'sec-456', route: '/routes', athleteId: 'i1' },
            },
          },
        },
      };

      callback(response);
      await settle();
      expect(router.push).toHaveBeenCalledWith('/section/sec-456');
    });

    it('falls back to route when no activityId or sectionId', async () => {
      setupNotificationResponseHandler();

      const callback = addListenerMock.mock.calls[0][0];
      const response = {
        notification: {
          request: {
            identifier: 'tap-test-route',
            content: {
              data: { route: '/fitness', athleteId: 'i1' },
            },
          },
        },
      };

      callback(response);
      await settle();
      expect(router.navigate).toHaveBeenCalledWith('/fitness');
    });

    it('gracefully handles missing data in notification response', async () => {
      setupNotificationResponseHandler();

      const callback = addListenerMock.mock.calls[0][0];
      const response = {
        notification: {
          request: {
            identifier: 'tap-test-missing-data',
            content: {
              data: undefined,
            },
          },
        },
      };

      // Should not throw and should not navigate
      expect(() => callback(response)).not.toThrow();
      await settle();
      expect(router.push).not.toHaveBeenCalled();
    });

    vaultIt('registers exactly one response listener per call', () => {
      setupNotificationResponseHandler();
      expect(addListenerMock).toHaveBeenCalledTimes(1);
    });
  });
});
