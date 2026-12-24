import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import {
  cancelLinkNotice,
  initialiseNotifications,
  keepLinkNotices,
  presentActivityNotification,
  LINK_NOTICE_EVENT,
  routeFromNotificationData,
  scheduleLinkNotice,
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
      cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
      getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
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
  });
});

describe('the link notice', () => {
  beforeAll(() => {
    useVariant('expo-notifications', 1);
  });

  beforeEach(() => jest.clearAllMocks());

  /**
   * Scenario: a computer is linked while the phone is unlocked, and the person
   * who linked it has the phone back a day later. The only later cue is a
   * notice that names the computer, posted a day after the link.
   *
   * Expected behaviour: one notice per link, a day ahead, under an identifier
   * kept for the device. Removing the device, or the list no longer showing it,
   * takes its notice down. A tap on the notice opens that device's page.
   */
  it('posts one notice a day after the link, on the link channel, under the device id', async () => {
    await onPlatform('android', () =>
      scheduleLinkNotice('7', {
        title: 'Firefox on Linux is still linked',
        body: 'Linked on 1 Jan.',
      })
    );

    expect(lastCall()).toEqual(
      expect.objectContaining({
        identifier: 'link-notice-7',
        content: expect.objectContaining({
          title: 'Firefox on Linux is still linked',
          body: 'Linked on 1 Jan.',
        }),
        trigger: { type: 'timeInterval', seconds: 86400, channelId: 'veloq-link' },
      })
    );
  });

  it('takes the notice of a removed device down, under its identifier', async () => {
    await cancelLinkNotice('7');

    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('link-notice-7');
  });

  it('keeps the notices of listed devices and takes the others down, leaving every other entry', async () => {
    (Notifications.getAllScheduledNotificationsAsync as jest.Mock).mockResolvedValueOnce([
      { identifier: 'link-notice-1' },
      { identifier: 'link-notice-2' },
      { identifier: 'link-wake-2' },
      { identifier: 'activity-a' },
    ]);

    await keepLinkNotices(['1']);

    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);
    expect(Notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('link-notice-2');
  });

  it('opens the device page on a tap on the notice', () => {
    const { router } = require('expo-router') as { router: { navigate: jest.Mock } };

    routeFromNotificationData({ event_type: LINK_NOTICE_EVENT, device: '7' });

    expect(router.navigate).toHaveBeenCalledWith('/linked-devices/7');
  });

  it('opens the ride from an entry the background Garmin check posted under the open library', () => {
    const { router } = require('expo-router') as { router: { push: jest.Mock } };

    routeFromNotificationData(
      { route: '/activity/src-garmin-7001', activityId: 'src-garmin-7001', libraryId: 'lib-1' },
      'lib-1'
    );

    expect(router.push).toHaveBeenCalledWith('/activity/src-garmin-7001');
  });

  it('opens the backup screen on a tap on the recovery key reminder', () => {
    const { router } = require('expo-router') as { router: { navigate: jest.Mock } };

    routeFromNotificationData({ event_type: 'BACKUP_KEY_REMINDER' });

    expect(router.navigate).toHaveBeenCalledWith('/backup-settings');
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

    it("posts on the channel of the entry's kind, and on recorded for none or an unknown one", async () => {
      await onPlatform('android', () =>
        presentActivityNotification('a1', 'PR', 'Hill', undefined, undefined, 'sectionPr')
      );
      expect(lastCall().trigger).toEqual({ channelId: 'veloq-activity-sectionPr' });

      await onPlatform('android', () =>
        presentActivityNotification('a1', 'New', 'Lane', undefined, 20, 'newSection')
      );
      expect(lastCall().trigger).toEqual({
        type: 'timeInterval',
        seconds: 20,
        channelId: 'veloq-activity-newSection',
      });

      for (const kind of [undefined, 'recorded', 'from-a-later-build']) {
        await onPlatform('android', () =>
          presentActivityNotification('a1', 'Ride', 'Done', undefined, undefined, kind)
        );
        expect(lastCall().trigger).toEqual({ channelId: 'veloq-activity-recorded' });
      }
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
  });

  describe('notification handler differentiation', () => {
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

    const tapWithRoute = async (data: Record<string, unknown>) => {
      setupNotificationResponseHandler();
      addListenerMock.mock.calls[0][0]({
        notification: {
          request: { identifier: `tap-${JSON.stringify(data)}`, content: { data } },
        },
      });
      await settle();
    };

    it('opens nothing for a route the app does not write into its notifications', async () => {
      await tapWithRoute({ route: '/debug', athleteId: 'i1' });
      await tapWithRoute({ route: '/dev-gallery', athleteId: 'i1' });
      await tapWithRoute({ route: '/login', athleteId: 'i1' });
      expect(router.navigate).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
    });

    it('opens a listed route with its query dropped', async () => {
      await tapWithRoute({ route: '/linked-devices?code=x', athleteId: 'i1' });
      expect(router.navigate).toHaveBeenCalledWith('/linked-devices');
    });

    it('encodes the activity and section ids written into the path', async () => {
      await tapWithRoute({ activityId: '../x', athleteId: 'i1' });
      expect(router.push).toHaveBeenCalledWith('/activity/..%2Fx');
      await tapWithRoute({ sectionId: 'a/b?c', athleteId: 'i1' });
      expect(router.push).toHaveBeenCalledWith('/section/a%2Fb%3Fc');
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
  });
});
