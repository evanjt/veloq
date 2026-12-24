/**
 * The reminder that automatic backup is not running until the recovery key is
 * saved. One repeating local notification under one identifier, present while
 * the pause holds and notifications are already allowed, absent otherwise.
 */

import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';
import type { PermissionOutcome } from '@/shared/app/permissions';
import { readNotificationPermission } from '@/shared/app/permissions/notifications';
import { isEngineReady } from '@/shared/native/engine';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { nativeColours } from '@/theme';
import { BACKUP_KEY_REMINDER_EVENT } from '../notifications/backupKeyReminderEvent';
import { isBackupPausedForRecoveryKey, subscribeBackupPausedForKey } from './backupLedger';

const log = debug.create('Notification');

export const BACKUP_KEY_REMINDER_ID = 'backup-key-reminder';
export const BACKUP_KEY_REMINDER_SECONDS = 48 * 60 * 60;

/** Its own channel on Android, so it can be silenced without silencing ride notices. */
const CHANNEL_ID = 'veloq-backup-key';

/** Whether the reminder should be scheduled: paused, and notifications already granted. */
export function backupKeyReminderDue(state: {
  paused: boolean;
  permission: PermissionOutcome;
}): boolean {
  return state.paused && state.permission === 'granted';
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: i18n.t('backup.keyReminder.channelName'),
    description: i18n.t('backup.keyReminder.channelDescription'),
    importance: AndroidImportance.DEFAULT,
    lightColor: nativeColours.notificationAccent,
  });
}

async function apply(): Promise<void> {
  // A closed engine answers every setting with nothing, which reads as "not
  // paused" and would cancel a reminder the last run scheduled. Leave the
  // schedule alone until the library is open; opening reconciles again.
  if (!isEngineReady()) return;
  const due = backupKeyReminderDue({
    paused: isBackupPausedForRecoveryKey(),
    permission: await readNotificationPermission(),
  });
  if (!due) {
    await Notifications.cancelScheduledNotificationAsync(BACKUP_KEY_REMINDER_ID);
    await Notifications.dismissNotificationAsync(BACKUP_KEY_REMINDER_ID);
    return;
  }
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  // Scheduling again would push the first firing back at every launch.
  if (scheduled.some((request) => request.identifier === BACKUP_KEY_REMINDER_ID)) return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: BACKUP_KEY_REMINDER_ID,
    content: {
      title: i18n.t('backup.keyReminder.title'),
      body: i18n.t('backup.keyReminder.body'),
      data: { event_type: BACKUP_KEY_REMINDER_EVENT },
      priority: 'default',
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: BACKUP_KEY_REMINDER_SECONDS,
      repeats: true,
      ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
    },
  });
}

let pending: Promise<void> = Promise.resolve();

/** Bring the schedule in line with the pause. Calls run one after another. */
export function reconcileBackupKeyReminder(): Promise<void> {
  const run = pending.then(apply).catch((error: unknown) => {
    log.warn('Could not reconcile the recovery key reminder:', error);
  });
  pending = run;
  return run;
}

/**
 * Reconcile now and whenever the pause may have changed: when the engine opens,
 * when the app returns to the front (a permission granted in the system settings
 * arrives that way), and when the ledger says so. Returns the function that stops it.
 */
export function startBackupKeyReminder(): () => void {
  void reconcileBackupKeyReminder();
  const stopPause = subscribeBackupPausedForKey(() => void reconcileBackupKeyReminder());
  let lastNonce = useEngineStatus.getState().readyNonce;
  const stopEngine = useEngineStatus.subscribe((state) => {
    if (state.readyNonce === lastNonce) return;
    lastNonce = state.readyNonce;
    void reconcileBackupKeyReminder();
  });
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') void reconcileBackupKeyReminder();
  });
  return () => {
    stopPause();
    stopEngine();
    appState.remove();
  };
}
