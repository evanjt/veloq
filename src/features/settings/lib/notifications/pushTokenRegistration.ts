import * as Notifications from 'expo-notifications';
import { NET_DEADLINE_MS, fetchWithDeadline } from '@/shared/net/fetchWithDeadline';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { engine, remote } from 'veloqrs';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { debug } from '@/shared/debug/debug';
import { getStoredCredentials } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { OAUTH } from '@/features/auth/light';
import { TIME } from '@/shared/app/time';
import { ensurePushKey } from '@/shared/app/pushKey';
import { ensurePushReleaseKey, readPushReleaseKey } from './pushReleaseKey';
import {
  getNotificationPreferences,
  useNotificationPreferences,
} from '../../stores/NotificationPreferencesStore';

const log = debug.create('PushToken');

/** Last successful registration refresh (ms epoch). Internal bookkeeping, not a user setting. */
const TOKEN_REFRESHED_AT_KEY = 'veloq-push-token-refreshed-at';

/**
 * How long the server keeps a verified row without a write, and how far into
 * that life it writes one: a renewal inside the first half answers 200 and
 * changes nothing. So a 200 stamped on the phone proves the row is no more
 * than half its life old, and its life reaches at least half a life past the
 * stamp. A renewal that carries the release key alone is only attempted inside
 * that, less a day for a request in flight; past it the credential goes too,
 * since the row may have lapsed and a key cannot recreate it.
 */
const SERVER_ROW_LIFE_MS = 30 * TIME.DAY;
const KEY_ONLY_RENEWAL_WINDOW_MS = SERVER_ROW_LIFE_MS / 2 - TIME.DAY;

/** The token the server was last told about, for the same bookkeeping. */
const TOKEN_REGISTERED_KEY = 'veloq-push-token-registered';

/**
 * `'1'` once the push key held has gone to the server with the credential. A
 * renewal on the release key alone leaves the row as it was, so until then the
 * credential goes too, or the server would never learn the key.
 */
const PUSH_KEY_SENT_KEY = 'veloq-push-key-sent';

/**
 * Server-side tokens expire after 30 days and are otherwise only re-registered
 * on app open, login, or opt-in. Refresh at most daily from the paths that
 * prove the pipeline is alive (app foreground, silent-push task) so a user who
 * rarely opens the app does not silently fall off the notification list.
 */
const TOKEN_REFRESH_INTERVAL_MS = TIME.DAY;

/**
 * The refresh record is `<ms epoch>:<athlete id>`. A bare number is a record
 * kept before the athlete was written down, and reads as no athlete.
 */
function refreshRecord(raw: string | null): { at: number; athleteId: string | null } {
  if (!raw) return { at: 0, athleteId: null };
  const split = raw.indexOf(':');
  const at = Number(split < 0 ? raw : raw.slice(0, split));
  return {
    at: Number.isFinite(at) ? at : 0,
    athleteId: split < 0 ? null : raw.slice(split + 1) || null,
  };
}

/**
 * Whether a registration for this token and athlete may leave the credential
 * at home: the server was told this same token for this same athlete, and the
 * last success is inside the life of the row it holds. The phone decides this
 * from its own record. A refusal inside that life never sends the credential,
 * since a server that answers 401 to every key-only renewal would then collect
 * it anyway.
 */
async function renewsOnKeyAlone(
  athleteId: string,
  token: string,
  pushKeyHeld: boolean
): Promise<boolean> {
  const [registered, raw, pushKeySent] = await Promise.all([
    AsyncStorage.getItem(TOKEN_REGISTERED_KEY),
    AsyncStorage.getItem(TOKEN_REFRESHED_AT_KEY),
    AsyncStorage.getItem(PUSH_KEY_SENT_KEY),
  ]);
  if (registered !== token) return false;
  if (pushKeyHeld && pushKeySent !== '1') return false;
  const record = refreshRecord(raw);
  return (
    record.athleteId === athleteId &&
    record.at > 0 &&
    Date.now() - record.at < KEY_ONLY_RENEWAL_WINDOW_MS
  );
}

/**
 * Re-register the push token if the last successful registration is older
 * than a day. Safe to call from background (headless) contexts. Callers are
 * responsible for checking that notifications are enabled.
 */
export async function refreshPushTokenRegistration(athleteId: string): Promise<void> {
  try {
    if (!authorizationHeader(getStoredCredentials())) return;
    const { at: last } = refreshRecord(await AsyncStorage.getItem(TOKEN_REFRESHED_AT_KEY));
    if (Date.now() - last < TOKEN_REFRESH_INTERVAL_MS) {
      return;
    }
    await registerPushToken(athleteId);
  } catch (e) {
    log.warn('Push token refresh failed:', e);
  }
}

/**
 * Register on app open, but only when there is something to say.
 *
 * Every launch used to POST the same token, so a user who opens the app ten
 * times a day made ten registrations of a record with a 30-day life. A token
 * the server has not seen goes up at once, because that is the one case where
 * waiting for the daily refresh loses notifications; anything else falls
 * through to the refresh and its throttle.
 */
export async function ensurePushTokenRegistered(athleteId: string): Promise<void> {
  try {
    if (!authorizationHeader(getStoredCredentials())) return;
    const token = await getExpoPushToken();
    if (!token) return;
    const registered = await AsyncStorage.getItem(TOKEN_REGISTERED_KEY);
    if (registered === token) {
      await refreshPushTokenRegistration(athleteId);
      return;
    }
    await registerPushToken(athleteId);
  } catch (e) {
    log.warn('Push token registration check failed:', e);
  }
}

/**
 * The intervals.icu credential this device holds, in the form intervals.icu
 * itself reads.
 *
 * The worker forwards it to `GET /athlete/0` and refuses a registration whose
 * athlete id is not the one that comes back, so a device speaks only for the
 * athlete it is signed in as. Push is available to OAuth sessions.
 */
export function authorizationHeader(
  credentials: Pick<
    ReturnType<typeof getStoredCredentials>,
    'apiKey' | 'accessToken' | 'authMethod'
  >
): string | null {
  const { accessToken, authMethod } = credentials;
  if (sourceFor({ authMethod })?.can.remotePush && accessToken?.trim()) {
    return `Bearer ${accessToken.trim()}`;
  }
  return null;
}

/**
 * Get the Expo push token for this device.
 * Expo handles FCM (Android) and APNs (iOS) routing transparently.
 * Returns null if unable to get token.
 */
export function getExpoPushToken(): Promise<string | null> {
  registrationEnded = false;
  const lookup = requestExpoPushToken();
  const settled = () => {
    if (registrationEnded) void switchOffRegistration();
  };
  lookup.then(settled, settled);
  return lookup;
}

/**
 * Set once the registration has been ended and cleared by the next lookup. A
 * lookup that finishes after the end switches auto registration on again, so
 * it ends the registration once more when it settles.
 */
let registrationEnded = false;

/**
 * Raised by every registration that starts. An unregister that settles after a
 * later registration began must not end the registration, or it deletes the
 * token the newer one just sent to the server.
 */
let registrationsStarted = 0;

async function switchOffRegistration(): Promise<void> {
  try {
    await Notifications.setAutoServerRegistrationEnabledAsync(false);
    await Notifications.unregisterForNotificationsAsync();
  } catch (e) {
    log.warn('Ending the push registration failed:', e);
  }
}

async function requestExpoPushToken(): Promise<string | null> {
  try {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    const token = await Notifications.getExpoPushTokenAsync({
      projectId: projectId ?? undefined,
    });
    return token.data;
  } catch (e) {
    log.error('Failed to get Expo push token:', e);
    return null;
  }
}

/**
 * End the phone's registration with the push service when neither push nor a
 * linked browser needs its token. Looking up a token switches the push
 * service's persisted auto registration on, so it is switched off and the
 * device unregistered, and again when a lookup still running settles. Unregistering
 * invalidates the token the service held; a later opt-in or link fetches a new one.
 */
export async function endPushRegistrationUnlessNeeded({
  pushOn,
}: {
  pushOn: boolean;
}): Promise<void> {
  if (pushOn) return;
  try {
    if (remote.linkedRooms().length > 0) return;
    registrationEnded = true;
    await switchOffRegistration();
  } catch (e) {
    log.warn('Ending the push registration failed:', e);
  }
}

/**
 * Register the Expo push token with auth.veloq.fit.
 * Only call after user has explicitly opted in.
 */
export async function registerPushToken(athleteId: string): Promise<boolean> {
  const credentials = getStoredCredentials();
  const authorization = authorizationHeader(credentials);
  if (!authorization || credentials.athleteId !== athleteId) return false;
  registrationsStarted += 1;
  const lookup = getExpoPushToken();
  const releaseKey = await ensurePushReleaseKey();
  const pushKey = await ensurePushKey();
  if (pushKey?.created) await AsyncStorage.removeItem(PUSH_KEY_SENT_KEY);
  const token = await lookup;
  if (!token) return false;
  const current = getStoredCredentials();
  if (current.athleteId !== athleteId || authorizationHeader(current) !== authorization)
    return false;
  const keyAlone = !!releaseKey && (await renewsOnKeyAlone(athleteId, token, !!pushKey));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (!keyAlone) headers.Authorization = authorization;

  try {
    const response = await fetchWithDeadline(
      `${OAUTH.PROXY_URL}/devices/register`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          athleteId,
          token,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          ...(releaseKey ? { releaseKey } : {}),
          ...(pushKey ? { pushKey: pushKey.key } : {}),
        }),
      },
      NET_DEADLINE_MS.interactive
    );

    if (response.ok) {
      log.log('Push token registered');
      // The server moved the row to this athlete, so a release left for another one has nothing
      // to remove.
      const { pendingUnregisterAthleteId } = getNotificationPreferences();
      if (pendingUnregisterAthleteId !== null && pendingUnregisterAthleteId !== athleteId) {
        useNotificationPreferences.getState().clearPendingUnregister();
      }
      await AsyncStorage.multiSet([
        [TOKEN_REGISTERED_KEY, token],
        [TOKEN_REFRESHED_AT_KEY, `${Date.now()}:${athleteId}`],
      ]);
      if (!keyAlone) {
        // The row was written again, and may now hold another key or none:
        // plain activity pushes are taken until a sealed one opens.
        engine.pushRegistered();
        if (pushKey) await AsyncStorage.setItem(PUSH_KEY_SENT_KEY, '1');
      }
      return true;
    }

    log.error('Push token registration failed:', response.status);
    return false;
  } catch (e) {
    log.error('Push token registration error:', e);
    return false;
  }
}

/**
 * The token to unregister: the one the server was last told about, else a
 * fresh lookup. The lookup has no deadline of its own and sign-out waits on
 * it, so it is abandoned at the interactive deadline. An abandoned lookup
 * only resolves into nothing, so it cannot start a late request.
 */
async function tokenWithinDeadline(): Promise<string | null> {
  const cached = await AsyncStorage.getItem(TOKEN_REGISTERED_KEY).catch(() => null);
  if (cached) return cached;
  const lookup = getExpoPushToken();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), NET_DEADLINE_MS.interactive);
  });
  try {
    return await Promise.race([lookup, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Unregister the Expo push token from auth.veloq.fit.
 * Called on logout, when user disables notifications, and at launch for a
 * request an earlier session left pending.
 *
 * The request carries the install's release key, which proves the row on its
 * own once a sign-out has deleted the credential, and the credential too while
 * it is held for the athlete named. The credential is read before the first
 * await, so a sign-out that starts the request and then deletes it still sends
 * it. `credential: false` sends the key alone, for a credential the server has
 * already rejected.
 */
export async function unregisterPushToken(
  athleteId: string,
  options: { credential?: boolean } = {}
): Promise<boolean> {
  const startedAt = registrationsStarted;
  try {
    return await unregisterFromWorker(athleteId, options);
  } finally {
    if (registrationsStarted === startedAt) {
      await endPushRegistrationUnlessNeeded({ pushOn: false });
    }
  }
}

async function unregisterFromWorker(
  athleteId: string,
  options: { credential?: boolean }
): Promise<boolean> {
  const credentials = getStoredCredentials();
  const authorization =
    options.credential !== false && credentials.athleteId === athleteId
      ? authorizationHeader(credentials)
      : null;
  const [releaseKey, token] = await Promise.all([readPushReleaseKey(), tokenWithinDeadline()]);
  if (!token || (!authorization && !releaseKey)) return false;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authorization) headers.Authorization = authorization;
  try {
    const response = await fetchWithDeadline(
      `${OAUTH.PROXY_URL}/devices/unregister`,
      {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ athleteId, token, ...(releaseKey ? { releaseKey } : {}) }),
      },
      NET_DEADLINE_MS.interactive
    );

    if (response.ok) {
      log.log('Push token unregistered');
      await AsyncStorage.multiRemove([TOKEN_REGISTERED_KEY, TOKEN_REFRESHED_AT_KEY]);
      return true;
    }

    log.error('Push token unregistration failed:', response.status);
    return false;
  } catch (e) {
    log.error('Push token unregistration error:', e);
    return false;
  }
}
