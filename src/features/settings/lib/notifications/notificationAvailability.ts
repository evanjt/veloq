import type { Source } from '@/shared/app/source';

/** The one action a notice offers, or none. */
type NotificationAction = 'signIn';

/** The copy keys that say why push is not possible. */
type NotificationNoticeKey =
  | 'notifications.settings.requiresSignIn'
  | 'notifications.settings.requiresOAuth'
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
 * library: a personal API key is told to sign in with OAuth, a library with an
 * intervals.icu account connected is told the same, a files library is told
 * alerts come with a source that sends rides, and any other library is told to
 * connect an account. Demo is not signed in to an account at all, so its reason
 * is the sign-in itself, with the action that starts it.
 */
export function notificationAvailability({
  source,
  canEnable,
  enabled,
  intervalsOrigin,
}: {
  source: Source | null;
  canEnable: boolean;
  enabled: boolean;
  intervalsOrigin: boolean;
}): NotificationAvailability {
  if (source?.id === 'demo') {
    return {
      notice: 'notifications.settings.requiresSignIn',
      action: 'signIn',
      showCategories: false,
    };
  }
  if (!canEnable) {
    const personalKey = source?.scheme === 'apiKey';
    return {
      notice:
        personalKey || intervalsOrigin
          ? 'notifications.settings.requiresOAuth'
          : source?.scheme === 'files'
            ? 'notifications.settings.requiresRideSource'
            : 'notifications.settings.requiresIntervals',
      action: null,
      showCategories: false,
    };
  }
  return { notice: null, action: null, showCategories: enabled };
}
