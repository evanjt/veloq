/**
 * The one line a lift with an open watch question leaves in the notification panel. The
 * identifier is fixed per lift, so a repeat replaces the entry, and a lift is posted once a
 * session. The entry goes when the question is answered.
 */
import * as Notifications from 'expo-notifications';

import { i18n } from '@/i18n';

import { postPanelNotice } from './panelNotice';

const posted = new Set<string>();

const noticeId = (activityId: string) => `watch-question-${activityId}`;

export async function postWatchQuestionNotice(activityId: string, name: string): Promise<void> {
  if (posted.has(activityId)) return;
  posted.add(activityId);
  await postPanelNotice({
    id: noticeId(activityId),
    title: i18n.t('strength.watchQuestion.panelTitle'),
    body: i18n.t('strength.watchQuestion.panelBody', { name }),
  });
}

export async function clearWatchQuestionNotice(activityId: string): Promise<void> {
  if (!posted.delete(activityId)) return;
  try {
    await Notifications.dismissNotificationAsync(noticeId(activityId));
  } catch {
    // An entry that is already gone needs no dismissing.
  }
}
