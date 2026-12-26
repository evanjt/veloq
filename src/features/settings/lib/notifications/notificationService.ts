import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { nativeColours } from '@/theme';
import { debug } from '@/shared/debug/debug';
import {
  linkWakeOf,
  openTappedPush,
  pushDataAthleteId,
  pushDataLibraryId,
  tapTargetFromPushData,
} from '@/features/insights/light';
import { getLibraryId } from '@/features/auth/light';
import {
  isForOpenLibrary,
  isForSignedInAthlete,
  pushTapRoute,
  routeFromData,
} from '@/shared/app/entryRoutes';
import { ensureCredentialsHydrated, getStoredCredentials } from '@/shared/app/AuthStore';
import { isRestAlertData, REST_ALERT_ID } from '@/shared/app/restAlert';
import {
  readNotificationPermission,
  requestNotificationPermissionOutcome,
} from '@/shared/app/permissions/notifications';
import { i18n } from '@/i18n';
import {
  ACTIVITY_CHANNEL_NAME_KEYS,
  activityChannelId,
  ensureActivityChannels,
} from './activityChannels';
import { isBackupKeyReminderData } from './backupKeyReminderEvent';
import { useDebugStore } from '../../stores/DebugStore';
import { isPlanExchangeNoticeData, PLAN_SETTINGS_ROUTE } from './planExchangeNotice';
import { isWatchCableOfferData } from './watchCableNotice';
import { planReminderDay } from './planReminderEvent';
import type { PermissionOutcome } from '@/shared/app/permissions';

const log = debug.create('Notification');
/** The channel a linked browser's fallback notification posts on, named in the app's language. */
const LINK_CHANNEL_ID = 'veloq-link';

/** One tray entry per link: a repeat wake replaces it under the same identifier. */
const LINK_WAKE_PREFIX = 'link-wake-';

/** The event a link notice carries, which a tap opens the linked device's page for. */
export const LINK_NOTICE_EVENT = 'LINK_NOTICE';

/** One notice per linked device, under its id, scheduled a day after the link. */
const LINK_NOTICE_PREFIX = 'link-notice-';

const LINK_NOTICE_DELAY_SECONDS = 24 * 60 * 60;

/** The route a tap on a link wake opens, which joins every linked room as it comes to front. */
const LINKED_DEVICES_ROUTE = '/linked-devices';

/** The route a tap on the recovery key reminder opens, where the lead action is saving the key. */
const BACKUP_ROUTE = '/backup-settings';
const WATCH_IMPORT_ROUTE = '/watch-import';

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
    nameActivityChannels();
    i18n.off('languageChanged', nameActivityChannels);
    i18n.on('languageChanged', nameActivityChannels);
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

/**
 * Create the activity channels, named in the app's language. Android lists the
 * names in the system's notification settings.
 *
 * A name that resolves as its key means the bundles are not loaded yet, which
 * is the case on mount, so nothing is created until they are. Nothing posts on
 * the channels before then: insights wait for the launch, and a push that beats
 * it is posted natively, which creates them under the generated strings.
 */
function nameActivityChannels(): void {
  const names: Record<string, string> = {};
  for (const [type, key] of Object.entries(ACTIVITY_CHANNEL_NAME_KEYS)) {
    const name = i18n.t(key as never) as string;
    if (!name || name === key) return;
    names[type] = name;
  }
  ensureActivityChannels(names);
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
 * The entry's data stamped with the id of the library open now, which is what
 * it is about. A files library that adds Garmin has no athlete to stamp, so the
 * athlete cannot name it. A wipe mints a new id, so an entry that outlives it
 * opens nothing.
 */
async function forOpenLibrary(data?: InsightNotificationData): Promise<Record<string, unknown>> {
  return { ...data, libraryId: await getLibraryId() };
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
  delaySeconds?: number,
  kind?: string
): Promise<void> {
  const channel = activityChannelId(kind);
  await Notifications.scheduleNotificationAsync({
    identifier: `activity-${activityId}`,
    content: {
      title,
      body,
      data: await forOpenLibrary(data),
      priority: 'default',
    },
    trigger: delaySeconds ? afterSeconds(channel, delaySeconds) : immediatelyOn(channel),
  });
}

/** Whether the tray still holds the entry for the activity, which only Android can tell. */
export async function isActivityInTray(activityId: string): Promise<boolean> {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    return shown.some((n) => n.request.identifier === `activity-${activityId}`);
  } catch {
    return false;
  }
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

/** The device a link notice is about, none for any other entry. */
function linkNoticeDevice(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const { event_type: event, device } = data as Record<string, unknown>;
  return event === LINK_NOTICE_EVENT && typeof device === 'string' ? device : null;
}

/**
 * Schedule the notice for a device the athlete has just linked or renewed: one
 * local post, a day ahead, on the link channel. Its identifier is the device's,
 * so a renewal replaces the notice already waiting. Nothing is scheduled unless
 * notifications are allowed, as for the wake fallback.
 */
export async function scheduleLinkNotice(
  deviceId: string,
  words: { title: string; body: string }
): Promise<void> {
  if ((await readNotificationPermission()) !== 'granted') return;
  await Notifications.scheduleNotificationAsync({
    identifier: `${LINK_NOTICE_PREFIX}${deviceId}`,
    content: {
      title: words.title,
      body: words.body,
      data: { event_type: LINK_NOTICE_EVENT, device: deviceId },
      priority: 'default',
    },
    trigger: afterSeconds(LINK_CHANNEL_ID, LINK_NOTICE_DELAY_SECONDS),
  });
}

/** Take one device's link notice out of the schedule, when the device is removed. */
export async function cancelLinkNotice(deviceId: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(`${LINK_NOTICE_PREFIX}${deviceId}`);
  } catch (error) {
    log.warn('Could not cancel the link notice:', error);
  }
}

/**
 * Take the link notices of every device not in `listed` out of the schedule.
 * A device unlinked by its own computer, or lapsed, is seen only when the list
 * is read again, so the list calls this each time it reads.
 */
export async function keepLinkNotices(listed: readonly string[]): Promise<void> {
  try {
    const keep = new Set(listed.map((id) => `${LINK_NOTICE_PREFIX}${id}`));
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      scheduled
        .map((request) => request.identifier)
        .filter((id) => id.startsWith(LINK_NOTICE_PREFIX) && !keep.has(id))
        .map((id) => Notifications.cancelScheduledNotificationAsync(id))
    );
  } catch (error) {
    log.warn('Could not take the link notices of removed devices down:', error);
  }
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
 * library or the athlete open now.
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
 * A tap routes only when the entry belongs to the library open now, or names the
 * athlete signed in now. The app's own entries name their library, and a server
 * push names its athlete. The tray can outlive the library it came from, when a
 * wipe's dismissal fails or a push arrives before the previous athlete's token
 * is unregistered, and an entry that names nobody predates the stamp. Either
 * opens the app where it is rather than another athlete's activity in this
 * library.
 *
 * The open library is passed in because reading it is async: the engine may be
 * closed on a cold start, when the mirror answers.
 *
 * Exported so the four shapes can be tested against it.
 */
export function routeFromNotificationData(data: unknown, openLibrary?: string | null): void {
  const noticed = linkNoticeDevice(data);
  if (noticed !== null) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate(`${LINKED_DEVICES_ROUTE}/${encodeURIComponent(noticed)}`);
    return;
  }
  // The offer names nothing of the athlete's: its tap turns watch import on and opens the screen.
  if (isWatchCableOfferData(data)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    // The store reads the saved switches first, so turning one on never drops the others.
    const debugStore = useDebugStore.getState();
    void debugStore.initialise().then(() => debugStore.setExperimentalFeature('usbWatch', true));
    router.navigate(WATCH_IMPORT_ROUTE);
    return;
  }
  // The entries name nothing of the athlete's: a tap opens the Training plan page.
  if (isPlanExchangeNoticeData(data)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate(PLAN_SETTINGS_ROUTE);
    return;
  }
  // The reminder names nothing of the athlete's: a tap opens the backup screen.
  if (isBackupKeyReminderData(data)) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate(BACKUP_ROUTE);
    return;
  }
  // The reminder names entries of the athlete's own plan on one day: a tap opens Plan on it.
  const plannedDay = planReminderDay(data);
  if (plannedDay !== null) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const { router } = require('expo-router') as typeof import('expo-router');
    router.navigate({ pathname: '/plan', params: { day: plannedDay } });
    return;
  }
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
  if (target.mode === 'navigate') {
    const allowed = pushTapRoute(target.path);
    if (!allowed) {
      log.log('Tap names a route the app does not publish for a push, opening the app where it is');
      return;
    }
    target.path = allowed;
  }
  const libraryNamed = pushDataLibraryId(data);
  const owned =
    libraryNamed !== undefined
      ? isForOpenLibrary(libraryNamed, openLibrary)
      : isForSignedInAthlete(pushDataAthleteId(data), getStoredCredentials().athleteId);
  if (!owned) {
    log.log('Tap is not for the library or athlete open now, opening the app where it is');
    return;
  }
  log.log('Notification tap routing to:', target.path);
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
  const { router } = require('expo-router') as typeof import('expo-router');
  if (target.mode === 'navigate') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- A background push only posts a notification and never loads navigation.
    const nav = require('@/shared/app/navigation') as typeof import('@/shared/app/navigation');
    nav.navigateTab(routeFromData(target.path));
    return;
  }
  // The root layout seats the tab group under every stack screen, a cold start's
  // included, so back from the pushed screen lands on the feed.
  router.push(routeFromData(target.path));
}

/**
 * Route a tap whose entry may carry a sealed push: it is opened under the
 * install's push key first, and one that will not open routes nowhere. A
 * plain entry routes at once, with nothing to await.
 */
async function routeTappedPush(data: unknown): Promise<void> {
  const opened = await openTappedPush(data);
  if (opened === null) {
    log.log('Tap carries a sealed push that does not open, opening the app where it is');
    return;
  }
  routeFromNotificationData(opened, await getLibraryId());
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
    // The checks read the library and the credential, which a tap can beat to memory.
    void ensureCredentialsHydrated().then(() => routeTappedPush(data));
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
    await routeTappedPush(data);
  } catch (e) {
    log.warn('Could not read initial response:', e);
  }
}
