import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { nativeColours } from '@/theme';
import { debug } from '@/shared/debug/debug';
import { linkWakeOf, pushDataAthleteId, tapTargetFromPushData } from '@/features/insights/light';
import { isForSignedInAthlete, routeFromData } from '@/shared/app/entryRoutes';
import { ensureCredentialsHydrated, getStoredCredentials } from '@/shared/app/AuthStore';
import { isRestAlertData, REST_ALERT_ID } from '@/shared/app/restAlert';
import {
  readNotificationPermission,
  requestNotificationPermissionOutcome,
} from '@/shared/app/permissions/notifications';
import { i18n } from '@/i18n';
import type { PermissionOutcome } from '@/shared/app/permissions';

const log = debug.create('Notification');
/**
 * A ride's PRs and milestones are informational, so their channel is at
 * default importance: it sounds and sits in the tray rather than dropping a
 * heads-up banner over whatever app is open. Android keeps a channel's
 * importance once created, so the quieter channel has its own id and the
 * high-importance one it replaces is deleted. The native poster in
 * `modules/veloqrs` creates the same channel when a push beats the launch.
 */
const CHANNEL_ID = 'veloq-activity';
const RETIRED_CHANNEL_ID = 'veloq-insights';

/** The channel a linked browser's fallback notification posts on, named in the app's language. */
const LINK_CHANNEL_ID = 'veloq-link';

/** One tray entry per link: a repeat wake replaces it under the same identifier. */
const LINK_WAKE_PREFIX = 'link-wake-';

/** The route a tap on a link wake opens, which joins every linked room as it comes to front. */
const LINKED_DEVICES_ROUTE = '/linked-devices';

/** The record entry, which leads to the workout the rest belongs to. */
const RECORD_ROUTE = '/record';

/**
 * expo-notifications reads the Android channel from the trigger and nowhere
 * else. A `channelId` in `content` is dropped, and a null trigger falls back to
 * expo's own channel, whose importance is hardcoded HIGH, so a notification
 * that means to be quiet has to name its channel here. iOS has no channels, so
 * the trigger stays null and the notification is still immediate.
 */
const immediatelyOn = (channelId: string) => (Platform.OS === 'android' ? { channelId } : null);

/** A post held back by `seconds`, still on its channel on Android. */
const afterSeconds = (channelId: string, seconds: number) => ({
  type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL as const,
  seconds,
  ...(Platform.OS === 'android' ? { channelId } : {}),
});

/** Set up notification handlers and channels. Call once at app startup. */
export function initialiseNotifications(): void {
  // Configure how notifications appear when app is in foreground
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      // A wake that reaches the handler is one delivered while Veloq is in
      // front: nothing is shown and the app rejoins the link's room.
      const wake = linkWakeOf(notification.request.content.data);
      if (wake) {
        const { runLinkWake } =
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- the wake path loads the relay controller only when a wake arrives.
          require('../deviceLink/linkWakeRuntime') as typeof import('../deviceLink/linkWakeRuntime');
        void runLinkWake(wake);
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }
      return {
        shouldShowBanner: true,
        shouldShowList: true,
        // The end of a rest is heard and felt with the app in front too.
        shouldPlaySound: notification.request.identifier === REST_ALERT_ID,
        shouldSetBadge: false,
      };
    },
  });

  if (Platform.OS === 'android') {
    Notifications.deleteNotificationChannelAsync(RETIRED_CHANNEL_ID).catch((e: unknown) =>
      log.warn('could not delete the retired insights channel', e)
    );
    nameInsightsChannel();
    i18n.off('languageChanged', nameInsightsChannel);
    i18n.on('languageChanged', nameInsightsChannel);
    nameLinkChannel();
    i18n.off('languageChanged', nameLinkChannel);
    i18n.on('languageChanged', nameLinkChannel);
  }
}

const LINK_CHANNEL_NAME_KEY = 'remoteLink.wakeChannelName';
const LINK_CHANNEL_DESCRIPTION_KEY = 'remoteLink.wakeChannelDescription';

/** Create the link channel, named in the app's language, as `nameInsightsChannel` does. */
function nameLinkChannel(): void {
  const name = i18n.t(LINK_CHANNEL_NAME_KEY);
  if (!name || name === LINK_CHANNEL_NAME_KEY) return;
  Notifications.setNotificationChannelAsync(LINK_CHANNEL_ID, {
    name,
    description: i18n.t(LINK_CHANNEL_DESCRIPTION_KEY),
    importance: AndroidImportance.DEFAULT,
    lightColor: nativeColours.notificationAccent,
  }).catch((e: unknown) => log.warn('could not create the link channel', e));
}

const CHANNEL_NAME_KEY = 'notifications.channel.insightsName';
const CHANNEL_DESCRIPTION_KEY = 'notifications.channel.insightsDescription';

/**
 * Create the insights channel, named in the app's language. Android lists the
 * name in the system's notification settings, and creating a channel again
 * renames it without touching what the athlete set, so this runs again when
 * the language changes.
 *
 * A name that resolves as its key means the bundles are not loaded yet, which
 * is the case on mount, so nothing is created until they are. Nothing posts on
 * the channel before then: insights wait for the launch, and a push that beats
 * it is posted natively, which creates the channel under the generated strings.
 */
function nameInsightsChannel(): void {
  const name = i18n.t(CHANNEL_NAME_KEY);
  if (!name || name === CHANNEL_NAME_KEY) return;
  Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name,
    description: i18n.t(CHANNEL_DESCRIPTION_KEY),
    importance: AndroidImportance.DEFAULT,
    lightColor: nativeColours.notificationAccent,
  }).catch((e: unknown) => log.warn('could not create the insights channel', e));
}

/**
 * Request notification permissions from the OS, raising the dialog only while
 * the system will still show it. `blocked` means only system settings can turn
 * them on.
 */
export async function requestNotificationPermission(): Promise<PermissionOutcome> {
  return requestNotificationPermissionOutcome();
}

export interface InsightNotificationData {
  /** Route to navigate to when notification is tapped */
  route: string;
  /** Optional insight ID for highlighting */
  insightId?: string | undefined;
  /** Optional activity ID for deep linking */
  activityId?: string | undefined;
  /** Optional section ID for deep linking */
  sectionId?: string | undefined;
  [key: string]: unknown;
}

/**
 * The entry's data with the athlete signed in now, which is who it is about.
 * A tap reads it back, so an entry that outlives a wipe opens nothing in the
 * next athlete's library.
 */
function forSignedInAthlete(data?: InsightNotificationData): Record<string, unknown> {
  return { ...data, athleteId: getStoredCredentials().athleteId };
}

/**
 * Schedule (or replace) a per-activity notification using a stable identifier.
 * Repeated calls with the same activityId update the existing tray entry in
 * place rather than stacking duplicates - used by the background task to fire
 * a placeholder immediately and then enrich it once GPS + insights are ready.
 */
export async function presentActivityNotification(
  activityId: string,
  title: string,
  body: string,
  data?: InsightNotificationData,
  delaySeconds?: number
): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: `activity-${activityId}`,
    content: {
      title,
      body,
      data: forSignedInAthlete(data),
      priority: 'default',
    },
    trigger: delaySeconds ? afterSeconds(CHANNEL_ID, delaySeconds) : immediatelyOn(CHANNEL_ID),
  });
}

/**
 * Post the fallback notification for one link: a browser asked this phone to
 * open Veloq and it was not in front. The identifier is fixed per link, so a
 * repeat replaces the entry. Nothing is posted unless notifications are
 * allowed, and the athlete is never asked from here: the ask is made when a
 * browser is linked.
 */
export async function presentLinkWakeNotification(
  room: string,
  words: { title: string; body: string },
  data: Record<string, unknown>
): Promise<void> {
  if ((await readNotificationPermission()) !== 'granted') return;
  await Notifications.scheduleNotificationAsync({
    identifier: `${LINK_WAKE_PREFIX}${room}`,
    content: { title: words.title, body: words.body, data, priority: 'default' },
    trigger: immediatelyOn(LINK_CHANNEL_ID),
  });
}

/**
 * Take the link wake entries out of the tray: one link's, or every link's when
 * no room is named, which is what coming to front does. Other entries stay.
 */
export async function dismissLinkWakeNotifications(room?: string): Promise<void> {
  try {
    if (room !== undefined) {
      await Notifications.dismissNotificationAsync(`${LINK_WAKE_PREFIX}${room}`);
      return;
    }
    const presented = await Notifications.getPresentedNotificationsAsync();
    await Promise.all(
      presented
        .filter((n) => n.request.identifier.startsWith(LINK_WAKE_PREFIX))
        .map((n) => Notifications.dismissNotificationAsync(n.request.identifier))
    );
  } catch (error) {
    log.warn('Could not take the link wake entries down:', error);
  }
}

/**
 * Take every entry out of the tray and every one out of the schedule, the
 * server's pushes and the app's own alike.
 *
 * Best-effort, so a wipe that cannot reach the tray still empties the library.
 * An entry that survives opens nothing, because a tap routes only for the
 * athlete signed in now.
 */
export async function dismissAllNotifications(): Promise<void> {
  await Promise.all([
    Notifications.dismissAllNotificationsAsync().catch((error: unknown) => {
      log.warn('Could not clear the tray:', error);
    }),
    Notifications.cancelAllScheduledNotificationsAsync().catch((error: unknown) => {
      log.warn('Could not clear the schedule:', error);
    }),
  ]);
}

/**
 * Set up the foreground notification listener.
 * Fires whenever a notification is delivered while the app is in the foreground
 * (the actual presentation is handled by setNotificationHandler). Currently
 * used for diagnostic logging only - the deep-link flow runs from the tap
 * handler below, and the background silent-push pipeline runs from the
 * TaskManager task in backgroundInsightTask.ts.
 */
export function setupNotificationReceivedHandler(): Notifications.Subscription {
  return Notifications.addNotificationReceivedListener((notification) => {
    if (__DEV__) {
      const id = notification.request.identifier;
      const data = notification.request.content.data;
      log.log(`[Notification] Received (foreground) id=${id}`, data);
    }
  });
}

// A single tap can surface through both `getLastNotificationResponseAsync`
// (cold-start path) and `addNotificationResponseReceivedListener` (live path).
// A notification keeps its identifier when it is re-posted in place, so the
// delivery date is part of the key: both paths see one delivery under one key,
// and a later tap on the re-posted notification is a new key.
const handledResponseIds = new Set<string>();

function deliveryKey(response: Notifications.NotificationResponse): string {
  return `${response.notification.request.identifier}:${response.notification.date}`;
}

/**
 * Route based on notification data, whether the tap happened while the app was
 * running or launched it cold.
 *
 * The payload is unwrapped by `tapTargetFromPushData`, which is the same
 * normalisation the background task uses. Reading `data.activityId` directly
 * was the bug: iOS wraps the object as a JSON string and Android FCM data
 * messages arrive under `body`, so the direct read was `undefined` and the tap
 * went nowhere.
 *
 * A tap routes only when the entry names the athlete signed in now. The tray
 * can outlive the library it came from, when a wipe's dismissal fails or a
 * push arrives before the previous athlete's token is unregistered, and an
 * entry that names nobody predates the stamp. Either opens the app where it
 * is rather than another athlete's activity in this library.
 *
 * Exported so the four shapes can be tested against it.
 */
export function routeFromNotificationData(data: unknown): void {
  // A wake names no athlete and no activity: the tap only opens Linked
  // devices, and coming to front joins every linked room.
  if (linkWakeOf(data)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate(LINKED_DEVICES_ROUTE);
    return;
  }
  // The alert is this phone's own and names no athlete.
  if (isRestAlertData(data)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate(RECORD_ROUTE);
    return;
  }
  const target = tapTargetFromPushData(data);
  if (!target) return;
  const signedIn = getStoredCredentials().athleteId;
  if (!isForSignedInAthlete(pushDataAthleteId(data), signedIn)) {
    log.log('Tap is not for the athlete signed in, opening the app where it is');
    return;
  }
  log.log('Notification tap routing to:', target.path);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
  const { router } = require('expo-router') as typeof import('expo-router');
  if (target.mode === 'navigate') {
    router.navigate(routeFromData(target.path));
    return;
  }
  // The root layout seats the tab group under every stack screen, a cold start's
  // included, so back from the pushed screen lands on the feed.
  router.push(routeFromData(target.path));
}

/** Clears the tap dedupe set. Tests only, so one case cannot leak into the next. */
export function __resetHandledResponseIds(): void {
  handledResponseIds.clear();
}

/** Set up the notification response handler for deep linking. Call once at app startup. */
export function setupNotificationResponseHandler(): Notifications.Subscription {
  return Notifications.addNotificationResponseReceivedListener((response) => {
    const key = deliveryKey(response);
    if (handledResponseIds.has(key)) {
      log.log('Tap already handled via cold-start path:', key);
      return;
    }
    handledResponseIds.add(key);
    const data = response.notification.request.content.data;
    log.log('Tap data:', JSON.stringify(data));
    // The athlete check reads the credential, which a tap can beat to memory.
    void ensureCredentialsHydrated().then(() => routeFromNotificationData(data));
  });
}

/**
 * Handle the notification that launched the app (cold-start tap).
 * `addNotificationResponseReceivedListener` registers too late to catch this -
 * on Android, FCM posts the tap intent before JS has booted, so we have to
 * explicitly ask expo-notifications what the launching notification was.
 * Returns a promise that resolves once routing has been attempted.
 */
export async function handleInitialNotificationResponse(): Promise<void> {
  try {
    const response = await Notifications.getLastNotificationResponseAsync();
    if (!response) return;
    const key = deliveryKey(response);
    if (handledResponseIds.has(key)) return;
    handledResponseIds.add(key);
    const data = response.notification.request.content.data;
    log.log('Cold-start tap data:', JSON.stringify(data));
    await ensureCredentialsHydrated();
    routeFromNotificationData(data);
  } catch (e) {
    log.warn('Could not read initial response:', e);
  }
}
