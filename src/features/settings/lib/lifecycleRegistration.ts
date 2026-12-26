import { lifecycle, type PushReleaseRequest } from '@/shared/app/lifecycleSteps';
import { getRouteDbPath } from '@/shared/native/engine';
import { i18n } from '@/i18n';
import { postPanelNotice } from './notifications/panelNotice';
import { cacheFilesSizeByPrefix, getFileSize } from '@/shared/storage/librarySize';

import { AUTOBACKUP_SNAPSHOT_PREFIX, SHARE_COPY_PREFIX } from './autobackup/backends/localBackend';
import { setAsideCopies } from './backup/databaseSidecars';
import {
  dismissSettingsNotifications,
  settingsAfterEngineSteps,
  settingsWipeSteps,
} from './forgetLocalState';
import { disconnectGarmin } from './garmin/garminConnector';
import { wipeUsbWatch } from '@/shared/native/usbWatch';
import { discardHeldImport } from './heldImport';
import { readPushReleaseKey } from './notifications/pushReleaseKey';
import {
  endPushRegistrationUnlessNeeded,
  registerPushToken,
  unregisterPushToken,
} from './notifications/pushTokenRegistration';
import {
  getNotificationPreferences,
  resolvePendingUnregisterAthleteId,
  useNotificationPreferences,
} from '../stores/NotificationPreferencesStore';
import { settleAll, settleSequentially } from '@/shared/app/lifecycleSteps';

/**
 * Unregister the push token for the athlete, or record that it could not be
 * and tell the athlete once when nothing can retry it. The caller has checked
 * that the source can push at all.
 */
async function releasePushToken(request: PushReleaseRequest): Promise<void> {
  const pendingFor: string | null = resolvePendingUnregisterAthleteId();
  if (!getNotificationPreferences().enabled && !pendingFor) {
    await endPushRegistrationUnlessNeeded({ pushOn: false });
    return;
  }
  // The athlete signing out is always released: a request left by an earlier athlete is a
  // second release beside it, never a replacement, since the server holds this phone's token
  // under whoever registered it last.
  const releases = [
    ...new Set(
      [getNotificationPreferences().enabled ? request.athleteId : null, pendingFor].filter(
        (id): id is string => !!id
      )
    ),
  ];
  const failed: string[] = [];
  for (const id of releases) {
    const released = await (
      request.credentialRejected
        ? unregisterPushToken(id, { credential: false })
        : unregisterPushToken(id)
    ).catch(() => false);
    if (!released) failed.push(id);
  }
  if (failed.length === 0) {
    useNotificationPreferences.getState().clearPendingUnregister();
    return;
  }
  const releasing = failed.includes(request.athleteId)
    ? request.athleteId
    : (failed[0] ?? request.athleteId);
  const retryable =
    (!request.credentialEnds && !request.credentialRejected) ||
    (await readPushReleaseKey()) !== null;
  if (retryable) {
    useNotificationPreferences.getState().markPendingUnregister(releasing);
    return;
  }
  useNotificationPreferences.getState().clearPendingUnregister();
  void postPanelNotice({
    id: 'push-still-registered',
    title: i18n.t('notifications.stillRegisteredTitle', {
      defaultValue: 'Notifications may continue',
    }),
    body: i18n.t('notifications.stillRegisteredMessage', {
      defaultValue:
        'Veloq could not reach the notification server while signing out. This device may still receive notifications for your activities for up to 30 days.',
    }),
  });
}

/** The set-aside database copies and the share and snapshot files in the cache, in bytes. */
async function libraryCopiesSize({ cacheDir }: { cacheDir: string | null }): Promise<number> {
  const dbPath = getRouteDbPath();
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const copies =
    dbPath === null
      ? 0
      : sum(await setAsideCopies(dbPath).then((uris) => Promise.all(uris.map(getFileSize))));
  return (
    copies +
    (await cacheFilesSizeByPrefix(cacheDir, [SHARE_COPY_PREFIX, AUTOBACKUP_SNAPSHOT_PREFIX]))
  );
}

/** The settings feature's part of sign-out, sign-in, the library wipe and the storage figures. */
export function registerSettingsLifecycle(): void {
  const { session, wipe, size } = lifecycle;
  session.disablePush.register('settings-notification-switch', () =>
    useNotificationPreferences.getState().disableForApiKey()
  );
  session.releasePush.register('settings-push-token', releasePushToken);
  session.registerPush.register('settings-push-token', (athleteId) => {
    // The user previously opted into push notifications (restored a backup or
    // logged back in after a logout), so the worker needs the token again.
    // Fire and forget: sign-in must not block on push setup.
    if (getNotificationPreferences().enabled) registerPushToken(athleteId);
  });
  // Demo launches skip the held import, so it would wait through the demo
  // and restore into whichever athlete signs in after it.
  session.discardHeldImport.register('settings-held-import', () => discardHeldImport());
  session.disconnectGarmin.register('settings-garmin', () => disconnectGarmin());
  // The staged files are one athlete's, so a session end and a wipe both stop the read.
  session.holdOutgoing.register('settings-usb-watch', () => wipeUsbWatch());
  wipe.beforeEngine.register('settings-usb-watch', () => wipeUsbWatch());

  wipe.parallel.register('settings-local-state', ({ snapshotBeside }) =>
    settleAll(settingsWipeSteps(snapshotBeside))
  );
  wipe.afterwards.register('settings-notifications', () => dismissSettingsNotifications(), 30);
  // After the engine wipe, whose re-opened handle the backup carrier's settings go through.
  wipe.afterwards.register(
    'settings-after-engine',
    () => settleSequentially(settingsAfterEngineSteps()),
    50
  );

  size.athleteFiles.register('settings-library-copies', libraryCopiesSize);
}
