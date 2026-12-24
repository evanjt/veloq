/**
 * The places outside the app an athlete is sent for help, an update or a review,
 * and the crash log they can take with them. Settings, the feed's support card
 * and the engine banner all link here, so a moved forum thread or store id is
 * one edit.
 */

import { Platform } from 'react-native';
import Constants from 'expo-constants';
import type { TFunction } from 'i18next';

import { openExternal } from '@/shared/app/openExternal';
import { getCrashLog, formatCrashLog } from '@/shared/debug/crashLog';
import { shareFile, type ShareAnchor } from '@/shared/native/shareFile';
import { inform } from '@/shared/ui/dialog';
import { informShareFailed } from '@/shared/ui/shareFailure';

export const FORUM_URL =
  'https://forum.intervals.icu/t/veloq-route-and-section-matching-mapping-app/120283';
export const GITHUB_ISSUES_URL = 'https://github.com/evanjt/veloq/issues/new';
export const GITHUB_SPONSORS_URL = 'https://github.com/sponsors/evanjt';
/** What leaves the device and why, linked from sign-in, notifications and About. */
export const VELOQ_PRIVACY_URL = 'https://veloq.fit/privacy';
/** Terms of use and sale for the sign-in and notification service, linked from About. */
export const VELOQ_TERMS_URL = 'https://veloq.fit/terms';
/** How to open an exported backup on a computer: with Connect, or the command-line unsealer. */
export const VELOQ_OPEN_EXPORT_URL = 'https://veloq.fit/open-export';
/** The lost-phone page, under the docs base the site is built at, `/docs`. */
export const VELOQ_LOST_PHONE_URL =
  'https://veloq.fit/docs/backup-and-privacy/if-your-phone-is-lost/';
/** How to trust a home server's certificate on the phone, under the docs base `/docs`. */
export const VELOQ_HOME_SERVER_CERTIFICATE_URL =
  'https://veloq.fit/docs/backup-and-privacy/home-server-certificate/';
export const REPOSITORY_URL = 'https://github.com/evanjt/veloq';
export const LICENCE_URL = 'https://github.com/evanjt/veloq/blob/main/LICENSE';
export const TRACEMATCH_URL = 'https://github.com/evanjt/tracematch';

const PLAY_STORE_URL = 'market://details?id=com.veloq.app';
const APP_STORE_URL = 'itms-apps://apps.apple.com/app/id6757836732';
const PLAY_STORE_WEB_URL = 'https://play.google.com/store/apps/details?id=com.veloq.app';
const APP_STORE_WEB_URL = 'https://apps.apple.com/app/id6757836732';

/**
 * Opens the app's store listing, at its review form when `review` is set. The
 * Play listing carries both, so only the App Store takes the action. A device
 * with no store app gets the web listing the app config publishes. Resolves
 * whether either opened.
 */
export function openStorePage({ review = false }: { review?: boolean } = {}): Promise<boolean> {
  const config = Constants.expoConfig;
  if (Platform.OS === 'android') {
    return openExternal(PLAY_STORE_URL, config?.android?.playStoreUrl ?? PLAY_STORE_WEB_URL);
  }
  if (Platform.OS === 'ios') {
    const action = review ? '?action=write-review' : '';
    const listing = config?.ios?.appStoreUrl ?? APP_STORE_WEB_URL;
    return openExternal(`${APP_STORE_URL}${action}`, `${listing}${action}`);
  }
  return openExternal(REPOSITORY_URL);
}

/**
 * Where a tip goes when the store has none to sell, or null where the app may
 * offer no way to pay outside the store. On iOS the App Store is the only way,
 * so a surface with no store tips offers no tip control at all there.
 */
export function outsideTipUrl(): string | null {
  return Platform.OS === 'ios' ? null : GITHUB_SPONSORS_URL;
}

export function openForum(): Promise<boolean> {
  return openExternal(FORUM_URL);
}

/**
 * Shares the on-device crash log, or says there is none to share. Answers false
 * when the share failed, which it says unless `quiet`: a caller outside the
 * app's providers says it itself.
 */
export async function shareCrashLog(
  t: TFunction,
  { quiet = false, anchor }: { quiet?: boolean; anchor?: ShareAnchor | undefined } = {}
): Promise<boolean> {
  let entries: Awaited<ReturnType<typeof getCrashLog>>;
  try {
    entries = await getCrashLog();
  } catch (error) {
    if (!quiet) informShareFailed(error, t);
    return false;
  }
  if (!entries.length) {
    inform({ title: t('support.shareCrashLog'), message: t('support.noCrashLog') });
    return true;
  }
  try {
    await shareFile({
      content: formatCrashLog(entries),
      name: 'veloq-crash-log',
      kind: 'text',
      anchor,
    });
    return true;
  } catch (error) {
    if (!quiet) informShareFailed(error, t);
    return false;
  }
}

/** `shareCrashLog` from a control, pointing the iPad sheet at it. */
export async function offerCrashLog(t: TFunction, anchor?: ShareAnchor): Promise<void> {
  await shareCrashLog(t, { anchor });
}
