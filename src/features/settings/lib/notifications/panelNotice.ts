/**
 * The one way a warning the athlete did not ask for reaches them: an entry in
 * the notification panel, never a dialog. It names what happened and the way
 * forward. The identifier is fixed per warning, so a repeat replaces the entry.
 * Without the notification permission the entry cannot be posted, and the
 * warning is only logged. The athlete is never asked for the permission from
 * here.
 */
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';
import { readNotificationPermission } from '@/shared/app/permissions/notifications';
import { nativeColours } from '@/theme';

const log = debug.create('Notification');

const NOTICE_CHANNEL_ID = 'veloq-notices';

interface PanelNotice {
  id: string;
  title: string;
  body: string;
  /** What a tap on the entry reads, for the entries that open something. */
  data?: Record<string, unknown>;
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(NOTICE_CHANNEL_ID, {
    name: i18n.t('notifications.settings.title'),
    importance: AndroidImportance.DEFAULT,
    lightColor: nativeColours.notificationAccent,
  });
}

export async function postPanelNotice(notice: PanelNotice): Promise<void> {
  log.warn(`${notice.title}: ${notice.body}`);
  try {
    if ((await readNotificationPermission()) !== 'granted') return;
    await ensureChannel();
    await Notifications.scheduleNotificationAsync({
      identifier: notice.id,
      content: {
        title: notice.title,
        body: notice.body,
        ...(notice.data ? { data: notice.data } : {}),
        priority: 'default',
      },
      trigger: Platform.OS === 'android' ? { channelId: NOTICE_CHANNEL_ID } : null,
    });
  } catch (error) {
    log.warn('Posting the notice failed:', error instanceof Error ? error.message : error);
  }
}
