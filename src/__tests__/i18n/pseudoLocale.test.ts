/**
 * The pseudo-locale shows text expansion and untranslated strings on screen
 * before any translation exists. It is only useful if every string it produces
 * still interpolates, and only safe if a release build cannot select it.
 */

import { SUPPORTED_LOCALES } from '@/i18n/types';
import { PSEUDO_LOCALE, registeredLocales } from '@/i18n/pseudoLocale';

describe('pseudo-locale registration', () => {
  it('is never a supported locale', () => {
    expect(SUPPORTED_LOCALES as readonly string[]).not.toContain(PSEUDO_LOCALE);
  });

  it('is absent from the release locale list', () => {
    expect(registeredLocales(false)).not.toContain(PSEUDO_LOCALE);
    expect(registeredLocales(false)).toEqual([...SUPPORTED_LOCALES]);
  });
});
