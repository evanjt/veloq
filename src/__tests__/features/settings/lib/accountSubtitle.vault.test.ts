/**
 * Scenario: the settings hub's account card names the sign-in beside the Garmin key's state.
 *
 * Expected behaviour: a demo session names itself only when the demo banner is hidden, since the
 * banner already says Demo mode while it shows; any other sign-in is named; Garmin is added when
 * its key is kept or needed.
 */
import type { TFunction } from 'i18next';

import { accountSubtitle } from '@/features/settings/lib/accountSubtitle';

const t = ((key: string) => key) as unknown as TFunction;

describe('accountSubtitle', () => {
  it.each([null, 'off'] as const)(
    'is absent for a demo session with the banner shown and Garmin %s',
    (garminState) => {
      expect(accountSubtitle({ scheme: 'demo', demoBannerShown: true, garminState }, t)).toBeNull();
    }
  );

  it.each([null, 'off'] as const)(
    'names the demo session once the banner is hidden, with Garmin %s',
    (garminState) => {
      expect(accountSubtitle({ scheme: 'demo', demoBannerShown: false, garminState }, t)).toBe(
        'settings.authDemo'
      );
    }
  );

  it.each([
    ['oauth', 'settings.authOAuth'],
    ['apiKey', 'settings.authApiKey'],
  ] as const)('names a %s sign-in', (scheme, label) => {
    expect(accountSubtitle({ scheme, demoBannerShown: true, garminState: null }, t)).toBe(label);
    expect(accountSubtitle({ scheme, demoBannerShown: true, garminState: 'off' }, t)).toBe(label);
  });

  it('adds Garmin after the sign-in when its key is kept', () => {
    expect(
      accountSubtitle({ scheme: 'oauth', demoBannerShown: true, garminState: 'connected' }, t)
    ).toBe('settings.authOAuth, garmin.title');
  });

  it('adds Garmin and the key-needed note after the sign-in when its key is needed', () => {
    expect(
      accountSubtitle({ scheme: 'oauth', demoBannerShown: true, garminState: 'keyNeeded' }, t)
    ).toBe('settings.authOAuth, garmin.title: garmin.keyNeeded');
  });

  it('names only Garmin for a demo session whose key is kept and whose banner shows', () => {
    expect(
      accountSubtitle({ scheme: 'demo', demoBannerShown: true, garminState: 'connected' }, t)
    ).toBe('garmin.title');
  });

  it('names the demo session and Garmin for a demo session with the banner hidden', () => {
    expect(
      accountSubtitle({ scheme: 'demo', demoBannerShown: false, garminState: 'connected' }, t)
    ).toBe('settings.authDemo, garmin.title');
  });
});
