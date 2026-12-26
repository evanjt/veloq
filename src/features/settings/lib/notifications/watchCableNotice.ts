/**
 * The one entry the notification panel gets for a watch on the cable while watch import is off:
 * the phone's own device list holds a watch the matcher accepts. It reads that list and nothing
 * else, so no permission is requested and no byte goes to the watch. It is posted once for good,
 * so a dismissed entry never returns. While the feature is on the header icon is the only mark.
 */
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { i18n } from '@/i18n';
import { useAuthStore } from '@/shared/app/AuthStore';
import { usbWatchListed, useUsbWatchSession } from '@/shared/native/usbWatch';
import { getSetting, setSetting } from '@/shared/storage';

import { postPanelNotice } from './panelNotice';

const OFFERED_KEY = 'watch_cable_offered';
const WATCH_CABLE_OFFER_EVENT = 'WATCH_CABLE_OFFER';

/** Whether a notification's data is the watch offer's, which a tap turns on and opens the screen for. */
export function isWatchCableOfferData(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>).event_type === WATCH_CABLE_OFFER_EVENT
  );
}

/** Posts the offer when a listed watch is there, the feature is off and it was never offered. */
async function offerWatchImport(): Promise<boolean> {
  const { enabled } = useUsbWatchSession.getState();
  if (enabled || Platform.OS !== 'android' || useAuthStore.getState().isDemoMode) return false;
  if (!usbWatchListed()) return false;
  if ((await getSetting(OFFERED_KEY)) !== null) return false;
  // Marked before it is posted: a tap, a swipe and a crash all leave it offered for good.
  if ((await setSetting(OFFERED_KEY, '1')) === false) return false;
  await postPanelNotice({
    id: 'watch-cable-offer',
    title: i18n.t('watchImport.offer.title'),
    body: i18n.t('watchImport.offer.body'),
    data: { event_type: WATCH_CABLE_OFFER_EVENT },
  });
  return true;
}

/** Checks the device list when the app opens and each time it comes to front. */
export function useWatchCableNotice(): void {
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    void offerWatchImport();
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') void offerWatchImport();
    });
    return () => sub.remove();
  }, []);
}
