import { useAuthStore } from '@/shared/app/AuthStore';
import { sourceFor } from '@/shared/app/source';
import { registersToken } from '@/shared/app/source/sessionNotify';
import { readNotificationPermission } from '@/shared/app/permissions/notifications';
import {
  getNotificationPreferences,
  useNotificationPreferences,
  resolvePendingUnregisterAthleteId,
  retryPendingUnregister,
} from '../../stores/NotificationPreferencesStore';
import {
  endPushRegistrationUnlessNeeded,
  ensurePushTokenRegistered,
  refreshPushTokenRegistration,
} from './pushTokenRegistration';

/**
 * On app open, register the push token when notifications are on for a real
 * session, which also refreshes its server-side life. Otherwise retry any
 * unregister a previous session left pending.
 */
export function reconcilePushRegistrationOnLaunch(): void {
  const prefs = getNotificationPreferences();
  const { athleteId, authMethod, isDemoMode } = useAuthStore.getState();
  const source = sourceFor({ authMethod, isDemoMode });
  if (prefs.enabled && athleteId && (!source || registersToken(source))) {
    void ensurePushTokenRegistered(athleteId);
    return;
  }
  // The id comes from the request, not the session: a sign-out between the
  // two deletes the credential and the retry never fires again.
  const pendingFor = resolvePendingUnregisterAthleteId();
  if (pendingFor) void retryPendingUnregister(pendingFor);
  else void endPushRegistrationUnlessNeeded({ pushOn: prefs.enabled });
}

/**
 * On a return to the foreground, refresh the push token while notifications
 * are on in Veloq and allowed by the system. A system setting turned off leaves
 * the athlete's own choice standing, so turning it back on there brings
 * notifications back without a visit to the switch; the settings screen names
 * the system setting meanwhile.
 */
export async function reconcilePushRegistrationOnForeground(): Promise<void> {
  if (!getNotificationPreferences().enabled) return;
  const outcome = await readNotificationPermission().catch(() => null);
  if (outcome !== 'granted') return;
  const { athleteId } = useAuthStore.getState();
  if (athleteId) await refreshPushTokenRegistration(athleteId).catch(() => {});
}

/**
 * After a restore, release the token when the restored switch reads off. The
 * restore replaces the switch without a toggle, so the server may still hold a
 * token for this device and keep sending. The request is recorded first, so a
 * failed one is retried at launch.
 */
export async function reconcilePushRegistrationAfterRestore(): Promise<void> {
  if (getNotificationPreferences().enabled) return;
  const { athleteId, authMethod, isDemoMode } = useAuthStore.getState();
  if (!athleteId) return;
  const source = sourceFor({ authMethod, isDemoMode });
  if (source && !registersToken(source)) return;
  useNotificationPreferences.getState().markPendingUnregister(athleteId);
  await retryPendingUnregister(athleteId);
}
