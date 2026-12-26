/**
 * The entries the notification panel gets from the plan exchange with intervals.icu: more than
 * five events gone there in one pass (none applied, asked once), calendar writing gone, and a
 * pairing refused, so pairings stay in Veloq, and a deletion refused, so the event stays.
 * The engine holds each as a flag while its cause stands and deletes it when the cause goes, so
 * an entry is posted from the flag and dismissed when the flag is gone. Never a dialog.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { settings } from 'veloqrs';

import { i18n } from '@/i18n';

import { postPanelNotice } from './panelNotice';

const QUESTION_KEY = '__plan_exchange_question';
const PERMISSION_KEY = '__plan_exchange_permission';
const PAIRING_KEY = '__plan_pairing_permission';
const DELETE_REFUSED_KEY = '__plan_delete_refused';
const QUESTION_ID = 'plan-exchange-question';
const PERMISSION_ID = 'plan-exchange-permission';
const PAIRING_ID = 'plan-exchange-pairing';
const DELETE_REFUSED_ID = 'plan-exchange-delete-refused';
const PLAN_EXCHANGE_EVENT = 'PLAN_EXCHANGE_NOTICE';

/** Where a tap on either entry goes: the page that holds the switch and the permission. */
export const PLAN_SETTINGS_ROUTE = '/plan-settings';

/** Whether a notification's data is one of the exchange entries, which a tap opens the Training plan page for. */
export function isPlanExchangeNoticeData(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>).event_type === PLAN_EXCHANGE_EVENT
  );
}

const posted = new Map<string, string>();

async function settle(id: string, flag: string | null, post: () => Promise<void>): Promise<void> {
  if (flag === null) {
    posted.delete(id);
    try {
      await Notifications.dismissNotificationAsync(id);
    } catch {
      // An entry that is already gone needs no dismissing.
    }
    return;
  }
  // Asked once while the same cause stands: a new set of losses asks again.
  if (posted.get(id) === flag) return;
  posted.set(id, flag);
  await post();
}

function readFlag(key: string): string | null {
  try {
    return settings.getSetting(key) ?? null;
  } catch {
    return null;
  }
}

/** Posts or clears each entry from what the engine holds now. */
async function syncPlanExchangeNotices(): Promise<void> {
  await settle(QUESTION_ID, readFlag(QUESTION_KEY), () =>
    postPanelNotice({
      id: QUESTION_ID,
      title: i18n.t('planReminder.exchange.questionTitle'),
      body: i18n.t('planReminder.exchange.questionBody'),
      data: { event_type: PLAN_EXCHANGE_EVENT },
    })
  );
  await settle(PERMISSION_ID, readFlag(PERMISSION_KEY), () =>
    postPanelNotice({
      id: PERMISSION_ID,
      title: i18n.t('planReminder.exchange.permissionTitle'),
      body: i18n.t('planReminder.exchange.permissionBody'),
      data: { event_type: PLAN_EXCHANGE_EVENT },
    })
  );
  await settle(PAIRING_ID, readFlag(PAIRING_KEY), () =>
    postPanelNotice({
      id: PAIRING_ID,
      title: i18n.t('planReminder.exchange.pairingTitle'),
      body: i18n.t('planReminder.exchange.pairingBody'),
      data: { event_type: PLAN_EXCHANGE_EVENT },
    })
  );
  await settle(DELETE_REFUSED_ID, readFlag(DELETE_REFUSED_KEY), () =>
    postPanelNotice({
      id: DELETE_REFUSED_ID,
      title: i18n.t('planReminder.exchange.deleteRefusedTitle'),
      body: i18n.t('planReminder.exchange.deleteRefusedBody'),
      data: { event_type: PLAN_EXCHANGE_EVENT },
    })
  );
}

/** Checks the flags when the app opens and each time it comes to front, after a pass may have set one. */
export function usePlanExchangeNotices(): void {
  useEffect(() => {
    void syncPlanExchangeNotices();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void syncPlanExchangeNotices();
    });
    return () => sub.remove();
  }, []);
}
