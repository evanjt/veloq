import { FfiNotifyTiming } from 'veloqrs';
import type { Source } from '@/shared/app/source';

/**
 * The one action a notice offers, or none. `signIn` starts the demo sign-in;
 * `switchConnection` starts the intervals.icu OAuth flow in place, as the
 * Sources screen does, and keeps the library and its sources.
 */
type NotificationAction = 'signIn' | 'switchConnection';

/** The copy keys that say why push is not possible. */
type NotificationNoticeKey =
  | 'notifications.settings.requiresSignIn'
  | 'notifications.settings.requiresOAuth'
  | 'notifications.settings.requiresGarminKey'
  | 'notifications.settings.requiresIntervals'
  | 'notifications.settings.requiresRideSource';

interface NotificationAvailability {
  /** The i18n key of the reason push is not possible, or null when it is possible. */
  notice: NotificationNoticeKey | null;
  /** The action that clears the reason, or null. */
  action: NotificationAction | null;
  /** Whether the category switches are drawn. */
  showCategories: boolean;
}

/**
 * Whether notifications can be turned on for the signed-in source, and why not.
 * `canEnable` is whether anything in the library can announce a ride, so no
 * second rule about that lives here. The reason copy follows the sign-in and the
 * library: a personal API key is told to switch to the full intervals.icu
 * connection, a library with an intervals.icu account connected is told the
 * same, a files library is told alerts come with a source that sends rides, and
 * any other library is told to connect an account. A reason that names the
 * intervals.icu connection is offered the switch that starts it in place. Demo
 * is not signed in to an account at all, so its reason is the sign-in itself,
 * with the action that starts it.
 */
export function notificationAvailability({
  source,
  canEnable,
  enabled,
  intervalsOrigin,
  garminKeyLost = false,
}: {
  source: Source | null;
  canEnable: boolean;
  enabled: boolean;
  intervalsOrigin: boolean;
  /** A Garmin source is held but its key is lost, so the key is the reason. */
  garminKeyLost?: boolean;
}): NotificationAvailability {
  if (source?.id === 'demo') {
    return {
      notice: 'notifications.settings.requiresSignIn',
      action: 'signIn',
      showCategories: false,
    };
  }
  if (!canEnable) {
    // A lost key is its own reason: the API-key copy would tell the athlete
    // they use a key when the key that matters is the Garmin one.
    if (garminKeyLost) {
      return {
        notice: 'notifications.settings.requiresGarminKey',
        action: null,
        showCategories: false,
      };
    }
    const personalKey = source?.scheme === 'apiKey';
    if (personalKey || intervalsOrigin) {
      return {
        notice: 'notifications.settings.requiresOAuth',
        action: 'switchConnection',
        showCategories: false,
      };
    }
    return {
      notice:
        source?.scheme === 'files'
          ? 'notifications.settings.requiresRideSource'
          : 'notifications.settings.requiresIntervals',
      action: null,
      showCategories: false,
    };
  }
  return { notice: null, action: null, showCategories: enabled };
}

/**
 * The one line a notification surface shows about when alerts come, or why they
 * cannot. The library answers whether anything in it can announce a ride and
 * how the athlete hears of it; the sign-in method only decides the reason when
 * nothing can. The tour slide, the settings row and the feed card all draw from
 * here, so they cannot disagree about a library.
 */

export type NotificationLine =
  | 'needsSignIn'
  | 'needsOAuth'
  | 'needsSource'
  | 'garminKeyLost'
  | 'push'
  | 'onOpen'
  | 'garminOnOpen';

/** The copy each line is drawn with, reused from the strings the login comparison and the settings row already draw. */
export const NOTIFICATION_LINE_KEY = {
  needsSignIn: 'whatsNew.tutorial.notificationsNeedSignIn',
  needsOAuth: 'notifications.settings.requiresOAuth',
  needsSource: 'notifications.settings.requiresRideSource',
  garminKeyLost: 'notifications.settings.requiresGarminKey',
  push: 'login.compareNotifyPush',
  onOpen: 'login.compareNotifyOnOpen',
  garminOnOpen: 'notifications.settings.garminOnOpen',
} as const satisfies Record<NotificationLine, string>;

/**
 * The line for a session. Demo and a signed-out session are told to sign in.
 * Where the library cannot announce, a personal API key is told to switch to the
 * full intervals.icu connection, and any other source is told it needs one that
 * sends activities. Where it can, the library's timing says whether the alert
 * comes as the change happens or when the app next opens.
 */
export function notificationLine({
  source,
  canNotify,
  timing,
  garminSupplies = false,
  garminKeyLost = false,
}: {
  source: Source | null;
  canNotify: boolean;
  timing: FfiNotifyTiming;
  /** A connected Garmin source supplies the alerts, which come when the pull runs on open. */
  garminSupplies?: boolean;
  /** A Garmin source is held but its key is lost, which is the reason nothing can announce. */
  garminKeyLost?: boolean;
}): NotificationLine {
  if (!source || source.id === 'demo') return 'needsSignIn';
  if (!canNotify && garminKeyLost) return 'garminKeyLost';
  if (!canNotify) return source.scheme === 'apiKey' ? 'needsOAuth' : 'needsSource';
  if (timing === FfiNotifyTiming.Push) return 'push';
  return garminSupplies ? 'garminOnOpen' : 'onOpen';
}

/**
 * The library's timing where the engine has answered, else the signed-in
 * source's own descriptor, as the answer for whether it can announce does.
 */
export function timingFor(
  source: Source | null,
  library: FfiNotifyTiming | undefined
): FfiNotifyTiming {
  if (library !== undefined) return library;
  if (!source || source.id === 'demo') return FfiNotifyTiming.None;
  if (source.can.remotePush) return FfiNotifyTiming.Push;
  if (source.can.localNotify) return FfiNotifyTiming.OnOpen;
  return FfiNotifyTiming.None;
}
