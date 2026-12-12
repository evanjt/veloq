import type { TFunction } from 'i18next';

import { SCHEME_LABEL_KEY, type AuthMethod } from '@/shared/app/source';

import type { GarminConnectorState } from './garmin/garminConnector';

interface AccountSubtitleInput {
  scheme: Exclude<AuthMethod, null>;
  /** Whether the app-wide demo banner is on screen, which already says Demo mode. */
  demoBannerShown: boolean;
  garminState: GarminConnectorState | null;
}

/**
 * The settings hub's account card subtitle: the sign-in, then Garmin when its key is kept or
 * needed. A demo session names itself only when the banner is hidden, since the banner says
 * Demo mode while it shows, so the hub names demo mode once either way.
 */
export function accountSubtitle(
  { scheme, demoBannerShown, garminState }: AccountSubtitleInput,
  t: TFunction
): string | null {
  const parts: string[] = [];
  if (scheme !== 'demo' || !demoBannerShown) parts.push(t(SCHEME_LABEL_KEY[scheme]));
  if (garminState === 'connected') parts.push(t('garmin.title'));
  else if (garminState === 'keyNeeded')
    parts.push(`${t('garmin.title')}: ${t('garmin.keyNeeded')}`);
  return parts.length > 0 ? parts.join(', ') : null;
}
